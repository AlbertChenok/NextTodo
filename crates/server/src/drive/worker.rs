//! The sync task: it reads in other devices' commits, makes the changes asked for here on the latest
//! data and writes them as the next commit, and keeps the drive cleared (docs/local/drive.md#运行).

use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use nexttodo_core::board::Now;
use nexttodo_core::i18n;
use nexttodo_core::model::{AttachmentId, Language, MutationId};
use nexttodo_core::tr;
use rusqlite::{Connection, Transaction};
use tokio::sync::{Notify, mpsc, watch};
use uuid::Uuid;

use super::commit::{self, Cleared, Commit, Head, Item, Made, Note};
use super::remote::{Created, Failed, Remote, remove};
use super::{
    AHEAD, AWAY_MS, BACKOFF, BACKOFF_MAX, BATCH, DAY_MS, Looked, POLL, Request, SNAPSHOT_EVERY, SOON, Status, Syncing, Trouble, Work,
    replay, send, setup, snapshot,
};
use crate::error::ApiError;
use crate::files::Files;
use crate::mutate::{self, Actor};
use crate::tools::Output;
use crate::tools::write::{self, Attempt};
use crate::{Clock, Db, Hub, MUTATION_RETENTION_MS, ai, backup, db, store};

pub(super) struct Worker {
    pub(super) db: Db,
    pub(super) hub: Hub,
    pub(super) clock: Clock,
    pub(super) files: Arc<Files>,
    /// To turn itself off with, when it has to stop.
    pub(super) syncing: Arc<Syncing>,
    /// The data directory.
    pub(super) dir: PathBuf,
    pub(super) remote: watch::Receiver<Arc<dyn Remote>>,
    pub(super) user: String,
    pub(super) generation: String,
    /// The number of the last commit written here.
    pub(super) applied: i64,
    /// `nexttodo.json` was found to point to this generation since the task started.
    pub(super) checked: bool,
    /// Another device wrote the number this one tried: the next read is to find its commit.
    pub(super) contested: bool,
    /// How many commits the next read asks for at once.
    pub(super) ahead: usize,
    /// When the drive last answered: a day before, or not since the task started, it may be far behind.
    pub(super) answered: Option<i64>,
    pub(super) status: Arc<Mutex<Status>>,
    pub(super) asked: Arc<AtomicU64>,
    /// Told the last time it was asked to sync before it last read in all there was, or was held up.
    pub(super) looked: watch::Sender<Looked>,
    /// Set to stop: the task stops at the next request to the drive, or before the next thing it
    /// does, never as it writes here.
    pub(super) stop: watch::Receiver<bool>,
    /// Waiting to be made, in the order they came.
    pub(super) queue: VecDeque<Request>,
    /// A commit sent for the next number and not yet written here: in the drive there, or not.
    pub(super) sent: Option<Sent>,
}

pub(super) struct Sent {
    id: Uuid,
    body: Vec<u8>,
    requests: Vec<Request>,
}

/// A commit read in: its id, and the files it cleared.
struct ReadIn {
    id: Uuid,
    cleared: Vec<AttachmentId>,
}

impl Worker {
    pub(super) async fn run(mut self, mut requests: mpsc::UnboundedReceiver<Request>, wake: Arc<Notify>, enabling: bool) {
        if enabling {
            match self.enable().await {
                Ok(()) => self.report(|s| s.enabling = false),
                Err(Trouble::Stopped) => return self.end(requests),
                Err(trouble) => {
                    tracing::warn!(?trouble, "enabling sync failed");
                    return self.give_up(trouble, requests).await;
                }
            }
        }
        let mut backoff = BACKOFF;
        // The next wait's place in `SOON`; past it, `POLL`.
        let mut soon = SOON.len();
        // Something was read in or written since it last waited.
        let mut busy = false;
        loop {
            if *self.stop.borrow() {
                return self.end(requests);
            }
            // Those asked by now are answered by what follows, which has the changes they wait for.
            let asked = self.asked.load(Ordering::SeqCst);
            while let Ok(r) = requests.try_recv() {
                self.queue.push_back(r);
            }
            // Told they were not made.
            self.queue.retain(|r| !r.progress.given_up());
            let stepped = self.step().await;
            let now = self.clock.now();
            let (wait, problem) = match stepped {
                Ok(more) => {
                    self.answered = Some(now);
                    self.report(|s| s.problem = None);
                    backoff = BACKOFF;
                    if more {
                        busy = true;
                        continue;
                    }
                    self.report(|s| s.synced_at = Some(now));
                    soon = if std::mem::take(&mut busy) { 0 } else { (soon + 1).min(SOON.len()) };
                    (SOON.get(soon).copied().unwrap_or(POLL), None)
                }
                Err(Trouble::Stopped) => return self.end(requests),
                Err(trouble @ (Trouble::Replaced | Trouble::Taken)) => return self.give_up(trouble, requests).await,
                Err(trouble) => {
                    tracing::warn!(?trouble, "sync with the drive held up");
                    let problem = trouble.message();
                    self.report(|s| s.problem = Some(problem.clone()));
                    let wait = if matches!(trouble, Trouble::NewerVersion | Trouble::Unreadable(_)) { POLL } else { backoff };
                    backoff = (backoff * 2).min(BACKOFF_MAX);
                    (wait, Some(problem))
                }
            };
            self.looked.send_replace((asked, problem));
            tokio::select! {
                r = requests.recv() => match r {
                    Some(r) => self.queue.push_back(r),
                    None => return self.end(requests),
                },
                () = wake.notified() => {}
                () = self.stopping() => return self.end(requests),
                () = crate::rt::sleep(wait) => {}
            }
        }
    }

    fn report(&self, change: impl FnOnce(&mut Status)) {
        change(&mut self.status.lock().unwrap_or_else(PoisonError::into_inner));
    }

    /// Done once the task is to stop.
    fn stopping(&self) -> impl Future<Output = ()> + use<> {
        let mut stop = self.stop.clone();
        async move {
            // An error: the handle is gone, and so is the reason to go on.
            let _ = stop.wait_for(|stop| *stop).await;
        }
    }

    /// Waits for `wait`, unless the task is to stop first.
    async fn pause(&self, wait: Duration) -> Result<(), Trouble> {
        tokio::select! {
            () = crate::rt::sleep(wait) => Ok(()),
            () = self.stopping() => Err(Trouble::Stopped),
        }
    }

    /// Ends the task: whatever waits for it gets a server error, the page sends its changes again.
    /// `Drive::stop` waits for the requests to close.
    fn end(mut self, mut requests: mpsc::UnboundedReceiver<Request>) {
        requests.close();
        while let Ok(r) = requests.try_recv() {
            self.queue.push_back(r);
        }
        for mut r in self.queue.drain(..).chain(self.sent.take().into_iter().flat_map(|s| s.requests)) {
            r.fail(i18n::answering_blocking(r.language, ApiError::internal));
        }
    }

    /// Stops syncing for `trouble`: told in the settings until it is turned on again. What waits is
    /// answered once syncing is off, so that what is sent again is made directly.
    async fn give_up(self, trouble: Trouble, requests: mpsc::UnboundedReceiver<Request>) {
        let because = trouble.message();
        if matches!(trouble, Trouble::Taken) {
            // What it uploaded of its own generation; what is left is cleared with the generations
            // `nexttodo.json` does not point to.
            let generation = self.generation.clone();
            let _ = self.call(move |r| remove(r, &generation)).await;
        }
        if let Err(e) = setup::forget(&self.db, &self.dir).await {
            tracing::error!("forgetting the drive: {e}");
        }
        // Before syncing is off, after which it may be turned on again, with a drive of its own.
        self.files.set_origin(None);
        self.syncing.turn_off(Some(because)).await;
        self.end(requests);
    }

    /// Does the next thing: settles a commit sent without an answer, reads the next commit of
    /// another device, or writes what is waiting. Whether there is more to do at once.
    async fn step(&mut self) -> Result<bool, Trouble> {
        if let Some(sent) = self.sent.take() {
            return self.settle(sent).await;
        }
        let since = self.answered.map(|at| self.clock.now() - at);
        let away = |ms| since.is_none_or(|since| since > ms);
        if away(DAY_MS) {
            // Far behind, as after long offline, the latest snapshot is quicker to read than the
            // commits since, and is there when they were deleted.
            let dir = format!("{}/snapshots", self.generation);
            let newest = self.call(move |r| Ok(snapshots(&r.list(&dir)?).last().copied())).await?;
            if let Some(number) = newest.filter(|n| *n >= self.applied + SNAPSHOT_EVERY) {
                self.swap(number).await?;
                return Ok(true);
            }
        }
        let (generation, from, n) = (self.generation.clone(), self.applied + 1, self.ahead);
        let read = self.call(move |r| Ok(read_ahead(r, &generation, from, n))).await?;
        // Twice as many next while they are all there and read in; as many as can be, back from a while
        // away.
        let all = read.iter().all(|r| matches!(r, Ok(Some(_))));
        self.ahead = 1;
        let mut read = read.into_iter();
        if let Some(body) = read.next().expect("one at least")? {
            self.contested = false;
            // Up to the first not there or not read, which is read again next. The pages are told
            // once, of all read in.
            let mut written = Ok(());
            for body in std::iter::once(body).chain(read.map_while(|r| r.ok().flatten())) {
                written = self.write_in(&body, &[]).await.map(drop);
                if written.is_err() {
                    break;
                }
            }
            self.hub.changed(&self.user);
            written?;
            if all {
                self.ahead = if away(AWAY_MS) { AHEAD } else { (n * 2).min(AHEAD) };
            }
            return Ok(true);
        }
        if read.any(|r| matches!(r, Ok(Some(_)))) {
            // Asked for before another device wrote it, and one after it once that was: read alone next.
            return Ok(true);
        }
        if std::mem::take(&mut self.contested) {
            // Written by another device, and not there: a folder deleted, say. Held off for a while,
            // rather than asked again at once.
            return Err(Failed::Unknown(tr!("网盘的回答前后矛盾")).into());
        }
        // Nothing is written into a generation that is no longer the one: on an object store, writing
        // into a folder deleted goes through. A device that only reads finds out as it starts.
        if self.queue.is_empty() {
            if !self.checked {
                self.check().await?;
            }
            return Ok(false);
        }
        self.check().await?;
        self.write().await
    }

    /// Makes the first changes waiting on the latest data, and writes what they did as the next
    /// commit.
    async fn write(&mut self) -> Result<bool, Trouble> {
        let n = self.queue.len().min(BATCH);
        let requests: Vec<Request> = self.queue.drain(..n).collect();
        let (now, files) = (self.clock.now(), self.files.clone());
        let (requests, tried) = self
            .db
            .call(move |c| {
                let mut tx = c.transaction()?;
                let tried: Vec<_> =
                    requests.iter().map(|r| i18n::answering_blocking(r.language, || try_out(&mut tx, r, &files, now))).collect();
                // Rolled back: it is written here once it is in the drive.
                drop(tx);
                Ok((requests, tried))
            })
            .await?;
        let (mut items, mut kept) = (Vec::new(), Vec::new());
        // For each item, its request's place in `kept`.
        let mut makers = Vec::new();
        for (mut r, tried) in requests.into_iter().zip(tried) {
            match tried {
                Err(e) => r.fail(e),
                Ok(Tried::Preview(output)) => r.show(output),
                Ok(Tried::Moot) => r.moot(),
                Ok(Tried::Made(item)) => {
                    makers.push(kept.len());
                    items.push(item);
                    kept.push(r);
                }
                // Here already, or one earlier in this commit.
                Ok(Tried::Before) => kept.push(r),
            }
        }
        if items.is_empty() {
            self.answer(kept).await?;
            return Ok(true);
        }
        match self.upload(&items).await {
            Ok(None) => {}
            Ok(Some(item)) => {
                let mut r = kept.remove(makers[item]);
                r.fail(i18n::answering_blocking(r.language, || ApiError::conflict(tr!("网盘里已经有另一个文件用了这个附件 ID"))));
                // Made again without it: what they did may have rested on it.
                self.requeue(kept);
                return Ok(true);
            }
            Err(trouble) => {
                self.requeue(kept);
                return Err(trouble);
            }
        }
        // Each is sent from now on, unless the one waiting gave up meanwhile: then made again
        // without it.
        if !kept.iter().all(|r| r.progress.send()) {
            self.requeue(kept);
            return Ok(true);
        }
        let commit = Commit { id: Uuid::now_v7(), format: commit::FORMAT, items };
        let body = serde_json::to_vec(&commit).expect("commits serialize");
        let sent = Sent { id: commit.id, body, requests: kept };
        self.create(sent, false).await
    }

    /// Writes `sent` at the next number, unless another commit is there. Sent `again`, after one
    /// without an answer, it may be in already: nothing this write meets says otherwise, and it stays
    /// to settle.
    async fn create(&mut self, sent: Sent, again: bool) -> Result<bool, Trouble> {
        let path = commit::path(&self.generation, self.applied + 1);
        let body = sent.body.clone();
        match self.call(move |r| r.create(&path, &body)).await {
            Ok(Created::Written) => {
                let read = match self.apply(&sent.body, &sent.requests).await {
                    Ok(read) => read,
                    // It is in the drive: read from there again.
                    Err(trouble) => {
                        self.sent = Some(sent);
                        return Err(trouble);
                    }
                };
                self.wrote(sent.requests, read.cleared).await?;
                Ok(true)
            }
            // There now, when it was not as it was read just before: the first, or another device's.
            Ok(Created::Exists) if again => {
                self.sent = Some(sent);
                Err(Failed::Unknown(tr!("网盘的回答前后矛盾")).into())
            }
            // Another device was first: read its commit, then try again on what it did.
            Ok(Created::Exists) => {
                self.contested = true;
                self.requeue(sent.requests);
                Ok(true)
            }
            Err(unsent @ Trouble::Drive(Failed::Unsent(_))) if !again => {
                self.requeue(sent.requests);
                Err(unsent)
            }
            Err(trouble) => {
                self.sent = Some(sent);
                Err(trouble)
            }
        }
    }

    /// Finds out whether `sent` was written: whatever is at its number is read; when nothing is,
    /// the very same commit is sent again, so that the first one, should it still arrive, makes no
    /// difference. That too only into the generation that is the one.
    async fn settle(&mut self, sent: Sent) -> Result<bool, Trouble> {
        let path = commit::path(&self.generation, self.applied + 1);
        let found = match self.get(path).await {
            Ok(None) => self.check().await.map(|()| None),
            found => found,
        };
        let found = match found {
            Ok(found) => found,
            Err(trouble) => {
                self.sent = Some(sent);
                return Err(trouble);
            }
        };
        let Some(body) = found else { return self.create(sent, true).await };
        match self.apply(&body, &sent.requests).await {
            Ok(read) if read.id == sent.id => self.wrote(sent.requests, read.cleared).await?,
            Ok(_) => self.requeue(sent.requests),
            Err(trouble) => {
                self.sent = Some(sent);
                return Err(trouble);
            }
        }
        Ok(true)
    }

    /// What follows a commit of this device's going in, here and in the drive: the answers, deleting
    /// the files it cleared from the drive, and every so many commits a snapshot.
    async fn wrote(&self, requests: Vec<Request>, cleared: Vec<AttachmentId>) -> Result<(), Trouble> {
        self.answer(requests).await?;
        self.unstore(cleared).await;
        if self.applied % SNAPSHOT_EVERY == 0 {
            self.keep_snapshot().await;
        }
        Ok(())
    }

    /// Takes a snapshot of the data at this number, and has it put into the drive meanwhile, and what
    /// is no longer needed there cleared after (docs/local/drive.md#网盘里的文件). When that fails, joining
    /// devices and those far behind read an earlier one.
    async fn keep_snapshot(&self) {
        let (db, dir) = (self.db.clone(), self.dir.join("sync"));
        let taken = crate::spawn_blocking(move || snapshot::take(&db, &dir)).await.expect("taking a snapshot panicked");
        let bytes = match taken {
            Ok(bytes) => bytes,
            Err(e) => {
                tracing::error!("taking a snapshot: {e:#}");
                return;
            }
        };
        let (remote, generation, number, now) = (self.remote.borrow().clone(), self.generation.clone(), self.applied, self.clock.now());
        crate::spawn_blocking(move || {
            let kept = remote
                .create(&format!("{generation}/snapshots/{number}.db.gz"), &bytes)
                .and_then(|_| clear(remote.as_ref(), &generation, now));
            if let Err(f) = kept {
                tracing::warn!(error = f.message(), number, "keeping a snapshot in the drive");
            }
        });
    }

    /// Puts back requests that were not written, first in line; those given up on, told they may
    /// have been made, are not made after all.
    fn requeue(&mut self, requests: Vec<Request>) {
        for r in requests.into_iter().rev().filter(|r| r.progress.unsend()) {
            self.queue.push_front(r);
        }
    }

    /// Puts the files of the attachments `items` add into the drive, those here: one not here was
    /// attached before, and is there already. The item, if any, whose file another is there in place
    /// of.
    async fn upload(&self, items: &[Item]) -> Result<Option<usize>, Trouble> {
        for (i, item) in items.iter().enumerate() {
            for id in item.attached() {
                if !self.upload_file(id).await? {
                    return Ok(Some(i));
                }
            }
        }
        Ok(None)
    }

    /// Puts attachment `id`'s file into the drive, when it is here: whether what is there is it.
    async fn upload_file(&self, id: AttachmentId) -> Result<bool, Trouble> {
        let files = self.files.clone();
        let here = crate::spawn_blocking(move || files.here(id)).await.expect("reading a file panicked").map_err(ApiError::from)?;
        let Some(bytes) = here else { return Ok(true) };
        let path = commit::file_path(&self.generation, id);
        self.call(move |r| match r.create(&path, &bytes)? {
            Created::Written => Ok(true),
            // There from an earlier try, or another device's file under the same id.
            Created::Exists => Ok(r.get(&path)?.is_some_and(|there| there == bytes)),
        })
        .await
    }

    /// Reads snapshot `number` in place of the commits up to it (docs/local/drive.md#运行).
    async fn swap(&mut self, number: i64) -> Result<(), Trouble> {
        let path = format!("{}/snapshots/{number}.db.gz", self.generation);
        // Deleted since it was listed: two newer ones were kept meanwhile.
        let bytes = self.get(path).await?.ok_or_else(|| Trouble::Drive(Failed::Unknown(tr!("网盘里的快照刚被清理"))))?;
        let dir = self.dir.join("sync");
        let copy = dir.join(format!("swap-{}.db", Uuid::now_v7()));
        let to = copy.clone();
        let unpacked = crate::spawn_blocking(move || {
            std::fs::create_dir_all(&dir)?;
            snapshot::unpack(&bytes, &to)?;
            backup::convert(&to, None)
        })
        .await
        .expect("unpacking a snapshot panicked");
        let (user, hub, from) = (self.user.clone(), self.hub.clone(), copy.clone());
        let swapped = match unpacked {
            Ok(()) => self
                .db
                .call(move |c| {
                    snapshot::swap(c, &from, number)?;
                    hub.changed(&user);
                    Ok(())
                })
                .await
                .map_err(Trouble::from),
            Err(e) if e.is::<db::Newer>() => Err(Trouble::NewerVersion),
            Err(e) => Err(Trouble::Unreadable(format!("{e:#}"))),
        };
        // What failed is what to tell.
        let _ = std::fs::remove_file(&copy);
        swapped?;
        tracing::info!(from = self.applied, to = number, "read the latest snapshot in place of the commits");
        self.applied = number;
        Ok(())
    }

    /// Whether `nexttodo.json` points to this generation.
    async fn check(&mut self) -> Result<(), Trouble> {
        match self.get(setup::POINTER.into()).await?.map(|b| setup::Pointer::read(&b)).transpose()? {
            Some(p) if p.id == self.generation => {
                self.checked = true;
                Ok(())
            }
            _ => Err(Trouble::Replaced),
        }
    }

    /// Makes the first generation from the data here, as the changes coming meanwhile wait: its
    /// folders, the files of the attachments, snapshot 0, and last `nexttodo.json`, which makes it the
    /// one (docs/local/drive.md#开启). Then it is this device's place in the drive's history.
    async fn enable(&mut self) -> Result<(), Trouble> {
        let g = self.generation.clone();
        for dir in [String::new(), "tmp".into(), g.clone(), format!("{g}/log"), format!("{g}/files"), format!("{g}/snapshots")] {
            self.call(move |r| r.mkdir(&dir)).await?;
        }
        // Organized from here on, they would be in no round the drive keeps track of (docs/local/drive.md#运行).
        let (hub, now) = (self.hub.clone(), self.clock.now());
        self.db.call(move |c| ai::fail_running(c, &hub, || tr!("开启同步，整理中断"), now)).await?;
        let (db, dir) = (self.db.clone(), self.dir.join("sync"));
        let taken = crate::spawn_blocking(move || snapshot::take(&db, &dir)).await.expect("taking a snapshot panicked");
        let snapshot = taken.map_err(|e| {
            tracing::error!("taking a snapshot: {e:#}");
            Trouble::Here(ApiError::internal())
        })?;
        // What the snapshot has: nothing changes the shared data meanwhile.
        let ids: Vec<AttachmentId> = self
            .db
            .call(|c| {
                Ok(c.prepare("SELECT id FROM files WHERE NOT staged AND NOT purged")?
                    .query_map([], |r| r.get(0))?
                    .collect::<Result<_, _>>()?)
            })
            .await?;
        for id in ids {
            // A generation's first: whatever is there was put there by this device.
            self.upload_file(id).await?;
        }
        let path = format!("{g}/snapshots/0.db.gz");
        self.call(move |r| r.create(&path, &snapshot)).await?;
        // Before `nexttodo.json` may point to it: cut short after, the next start syncs on with it, or
        // finds it is not the one and stops.
        let g = self.generation.clone();
        self.db.call(move |c| Ok(c.execute("INSERT INTO sync_state (id, generation, applied) VALUES (1, ?1, 0)", [g])?)).await?;
        let pointer = setup::pointer(&self.generation);
        loop {
            let body = pointer.clone();
            match self.call(move |r| r.create(setup::POINTER, &body)).await {
                Ok(Created::Written) => break,
                // Whose it is, if it is there, says whether this one was written.
                Ok(Created::Exists) | Err(Trouble::Drive(Failed::Unknown(_))) => match self.get(setup::POINTER.into()).await {
                    Ok(Some(found)) if found == pointer => break,
                    Ok(Some(_)) => return Err(Trouble::Taken),
                    Ok(None) => {}
                    Err(Trouble::Stopped) => return Err(Trouble::Stopped),
                    Err(_) => self.pause(BACKOFF_MAX).await?,
                },
                Err(trouble) => return Err(trouble),
            }
        }
        self.checked = true;
        Ok(())
    }

    /// Deletes the files a commit of this device's cleared from the drive, after every device reading
    /// it deleted their own. One that can't be deleted now stays there, unused.
    async fn unstore(&self, cleared: Vec<AttachmentId>) {
        for id in cleared {
            let path = commit::file_path(&self.generation, id);
            if let Err(trouble) = self.call(move |r| r.delete(&path)).await {
                tracing::warn!(?trouble, "deleting a cleared file from the drive");
                return;
            }
        }
    }

    /// Writes commit `body`, the next one, here, and tells the pages.
    async fn apply(&mut self, body: &[u8], mine: &[Request]) -> Result<ReadIn, Trouble> {
        let read = self.write_in(body, mine).await?;
        self.hub.changed(&self.user);
        Ok(read)
    }

    /// Writes commit `body`, the next one, here. `mine` are the requests it may hold: their changes
    /// are logged with their tokens, and a tool's answer is kept with its change, as when made without
    /// a drive.
    async fn write_in(&mut self, body: &[u8], mine: &[Request]) -> Result<ReadIn, Trouble> {
        let commit = parse(body)?;
        let tokens: HashMap<MutationId, String> = mine.iter().filter_map(|r| Some((r.id()?, r.maker.token_id.clone()))).collect();
        // From the last: the first request with an id made its change, a retry in the same commit
        // gets its answer.
        let tools: HashMap<MutationId, (Option<Now>, Language)> = mine
            .iter()
            .rev()
            .filter_map(|r| match &r.work {
                Work::Tool { id, local, .. } => Some((*id, (local.clone(), r.language))),
                Work::Mutation { .. } | Work::Step { .. } | Work::Note { .. } | Work::AiSettings { .. } | Work::Purge { .. } => None,
            })
            .collect();
        let (user, number, files, id) = (self.user.clone(), self.applied + 1, self.files.clone(), commit.id);
        let cleared = self
            .db
            .call(move |c| {
                let cleared = read_in(c, &user, commit, number, &tokens, &tools)?;
                for id in &cleared {
                    // One that can't be deleted now is left to the sweep.
                    let _ = files.remove(*id);
                }
                Ok(cleared)
            })
            .await?;
        self.applied = number;
        Ok(ReadIn { id, cleared })
    }

    /// Answers requests whose changes are here, as made.
    async fn answer(&self, requests: Vec<Request>) -> Result<(), Trouble> {
        const HERE: &str = "a change just written is here";
        self.db
            .call(move |c| {
                for mut r in requests {
                    i18n::answering_blocking(r.language, || {
                        let actor = r.maker.actor();
                        match &mut r.work {
                            Work::Mutation { mutation, answer } => send(answer, Ok(mutate::earlier(c, &actor, mutation.id)?.expect(HERE))),
                            Work::Tool { id, answer, .. } => send(answer, Ok(write::earlier(c, &actor, *id)?.expect(HERE))),
                            Work::Step { answer, .. } => send(answer, Ok(true)),
                            Work::Note { answer, .. } | Work::AiSettings { answer, .. } | Work::Purge { answer, .. } => {
                                send(answer, Ok(()))
                            }
                        }
                        Ok::<_, ApiError>(())
                    })?;
                }
                Ok(())
            })
            .await?;
        Ok(())
    }

    async fn get(&self, path: String) -> Result<Option<Vec<u8>>, Trouble> {
        self.call(move |r| r.get(&path)).await
    }

    /// Makes request `f` to the drive, unless the task is to stop first.
    async fn call<T: Send + 'static>(&self, f: impl FnOnce(&dyn Remote) -> Result<T, Failed> + Send + 'static) -> Result<T, Trouble> {
        let remote = self.remote.borrow().clone();
        let asked = remote.clone();
        let request = crate::spawn_blocking(move || f(asked.as_ref()));
        tokio::select! {
            done = request => {
                let done = done.expect("drive request panicked");
                // Reached another way meanwhile (docs/local/drive.md#修改账号): what the old way answered
                // may be stale, a folder no longer there say, and is asked again.
                if !Arc::ptr_eq(&remote, &self.remote.borrow()) {
                    return Err(Failed::Unknown(tr!("网盘的设置刚改过")).into());
                }
                Ok(done?)
            }
            // Not waited for: should it write a commit, the other devices read it in, and here the
            // page sends the change again.
            () = self.stopping() => Err(Trouble::Stopped),
        }
    }
}

/// `n` commits of `generation` from number `from` on, read at once.
fn read_ahead(r: &dyn Remote, generation: &str, from: i64, n: usize) -> Vec<Result<Option<Vec<u8>>, Failed>> {
    std::thread::scope(|s| {
        let reads: Vec<_> = (from..).take(n).map(|number| s.spawn(move || r.get(&commit::path(generation, number)))).collect();
        reads.into_iter().map(|read| read.join().expect("drive request panicked")).collect()
    })
}

/// The numbers of the snapshots among `names`, a generation's `snapshots/`, in order.
pub(super) fn snapshots(names: &[String]) -> Vec<i64> {
    let mut numbers: Vec<i64> = names.iter().filter_map(|n| n.strip_suffix(".db.gz")?.parse().ok()).collect();
    numbers.sort_unstable();
    numbers
}

/// Whether `name` is that of a generation's folder, or of anything NextTodo names by a UUIDv7.
pub(super) fn generation(name: &str) -> bool {
    named_at(name).is_some()
}

/// When what NextTodo named `name` was made: its name is a UUIDv7.
fn named_at(name: &str) -> Option<i64> {
    Uuid::parse_str(name).ok().and_then(made_at)
}

/// When UUIDv7 `id` was made, in milliseconds. Other versions have times too, which no id of
/// NextTodo's is: a folder named so is someone else's.
fn made_at(id: Uuid) -> Option<i64> {
    if id.get_version_num() != 7 {
        return None;
    }
    let (secs, nanos) = id.get_timestamp()?.to_unix();
    Some(i64::try_from(secs).ok()? * 1000 + i64::from(nanos / 1_000_000))
}

/// Clears what generation `generation` of the drive no longer needs, at `now` (docs/local/drive.md#网盘里的文件).
pub(super) fn clear(r: &dyn Remote, generation: &str, now: i64) -> Result<(), Failed> {
    let numbers = snapshots(&r.list(&format!("{generation}/snapshots"))?);
    // The latest two stay; one before them goes with the commits before it, once old enough.
    for &number in &numbers[..numbers.len().saturating_sub(2)] {
        let head = r.get(&commit::path(generation, number))?;
        if head
            .as_deref()
            .and_then(|b| serde_json::from_slice::<Head>(b).ok())
            .and_then(|h| made_at(h.id))
            .is_some_and(|at| now - at < MUTATION_RETENTION_MS)
        {
            break;
        }
        // The commits it stands for, `SNAPSHOT_EVERY` at a time back to those cleared already. Each
        // lot's last goes last, so one there has its lot still to clear: cut short, or of a snapshot
        // that was never kept.
        let (mut last, mut there) = (number, head.is_some());
        while there {
            for n in last - SNAPSHOT_EVERY + 1..=last {
                r.delete(&commit::path(generation, n))?;
            }
            last -= SNAPSHOT_EVERY;
            there = last > 0 && r.get(&commit::path(generation, last))?.is_some();
        }
        r.delete(&format!("{generation}/snapshots/{number}.db.gz"))?;
    }
    // Left by writes and by enabling cut short, or lost to another device.
    let stale = |name: &str| named_at(name).is_some_and(|at| now - at > DAY_MS);
    for name in r.list("tmp")? {
        if stale(&name) {
            r.delete(&format!("tmp/{name}"))?;
        }
    }
    // Only while this generation is the one: another may be newer than this device knows.
    let pointer = r.get(setup::POINTER)?.and_then(|b| setup::Pointer::read(&b).ok());
    if pointer.is_some_and(|p| p.id == generation) {
        for name in r.list("")? {
            if name != generation && stale(&name) {
                remove(r, &name)?;
            }
        }
    }
    Ok(())
}

/// A commit as read from the drive: one of a newer format, or one that does not parse, is not read.
pub(super) fn parse(body: &[u8]) -> Result<Commit, Trouble> {
    let head: Head = serde_json::from_slice(body).map_err(|e| Trouble::Unreadable(e.to_string()))?;
    if head.format > commit::FORMAT {
        return Err(Trouble::NewerVersion);
    }
    serde_json::from_slice(body).map_err(|e| Trouble::Unreadable(e.to_string()))
}

/// Writes `commit`, number `number`, here in one transaction, as docs/local/drive.md#读入 has it, for `user`:
/// `tokens` and `tools` are what this device knows of the changes in it it made, their tokens and,
/// for a tool, the day it was made on and the language it was asked in, to answer with. Returns the
/// files it cleared.
pub(super) fn read_in(
    c: &mut Connection,
    user: &str,
    commit: Commit,
    number: i64,
    tokens: &HashMap<MutationId, String>,
    tools: &HashMap<MutationId, (Option<Now>, Language)>,
) -> Result<Vec<AttachmentId>, ApiError> {
    let tx = c.transaction()?;
    let mut cleared = Vec::new();
    for item in commit.items {
        match item {
            Item::Mutation(m) => {
                let actor = Actor { user, token_id: tokens.get(&m.id).map_or("", String::as_str), via: m.via.as_deref() };
                let reply = tools.get(&m.id).map(|(local, language)| (local.clone(), *language, m.effects.clone()));
                let seq = replay::mutation(&tx, &actor, m.id, m.at, &m.ops, m.effects)?.seq;
                if let Some((local, language, effects)) = reply {
                    i18n::answering_blocking(language, || write::reported(&tx, user, m.at, local, seq, &effects))?;
                }
            }
            Item::Note(n) => store::set_ai_note(&tx, user, n.folder_id, &n.text, n.at)?,
            Item::AiSettings(s) => ai::settings::keep_synced(&tx, user, s.as_ref())?,
            Item::Purge(gone) => {
                replay::purge(&tx, user, &gone)?;
                cleared.extend(gone.iter().map(|f| f.id));
            }
        }
    }
    tx.execute("UPDATE sync_state SET applied = ?1", [number])?;
    tx.commit()?;
    Ok(cleared)
}

/// What trying out a request came to.
enum Tried {
    /// What it did, kept in the transaction for the next ones to see.
    Made(Item),
    /// Its change was made before.
    Before,
    /// A tool that only shows what it would do.
    Preview(Output),
    /// A step that no longer applies.
    Moot,
}

fn try_out(tx: &mut Transaction, r: &Request, files: &Files, now: i64) -> Result<Tried, ApiError> {
    let actor = r.maker.actor();
    let point = tx.savepoint()?;
    let id = match &r.work {
        Work::Note { folder_id, text, .. } => {
            ai::notes::set_note(&point, actor.user, *folder_id, text, now)?;
            point.commit()?;
            return Ok(Tried::Made(Item::Note(Note { folder_id: *folder_id, text: text.clone(), at: now })));
        }
        Work::AiSettings { settings, .. } => {
            let kept = ai::settings::put_synced(&point, actor.user, settings.as_ref())?;
            point.commit()?;
            return Ok(Tried::Made(Item::AiSettings(kept)));
        }
        Work::Purge { before, .. } => {
            let cleared = purgeable(&point, *before)?;
            if cleared.is_empty() {
                return Ok(Tried::Moot);
            }
            replay::purge(&point, actor.user, &cleared)?;
            point.commit()?;
            return Ok(Tried::Made(Item::Purge(cleared)));
        }
        Work::Mutation { mutation, .. } => mutation.id,
        Work::Tool { id, .. } | Work::Step { id, .. } => *id,
    };
    if mutate::earlier(&point, &actor, id)?.is_some() {
        return Ok(Tried::Before);
    }
    let (ops, done) = match &r.work {
        Work::Mutation { mutation, .. } => {
            (mutation.ops.clone(), mutate::run(&point, &actor, &mutation.ops, now, &mutate::local(mutation, now))?)
        }
        Work::Tool { build, local, .. } => match write::attempt(&point, &actor, files, now, local.clone(), build)? {
            Attempt::Preview(output) => return Ok(Tried::Preview(output)),
            Attempt::Made { ops, done } => (ops, done),
        },
        Work::Step { make, .. } => match make(&point, &actor, now)? {
            Some(made) => made,
            None => return Ok(Tried::Moot),
        },
        Work::Note { .. } | Work::AiSettings { .. } | Work::Purge { .. } => unreachable!("made above"),
    };
    mutate::record(&point, &actor, id, &ops, &done, now)?;
    point.commit()?;
    Ok(Tried::Made(Item::Mutation(Made { id, at: now, via: r.maker.via.clone(), ops, effects: done.effects() })))
}

/// The files no attachment has used since before `before`, and those uploaded then and never
/// attached.
fn purgeable(c: &Connection, before: i64) -> rusqlite::Result<Vec<Cleared>> {
    c.prepare("SELECT id, type, size, created_at, unused_at FROM files WHERE unused_at < ?1 AND NOT purged ORDER BY id")?
        .query_map([before], |r| {
            Ok(Cleared { id: r.get(0)?, media_type: r.get(1)?, size: r.get(2)?, created_at: r.get(3)?, unused_at: r.get(4)? })
        })?
        .collect()
}
