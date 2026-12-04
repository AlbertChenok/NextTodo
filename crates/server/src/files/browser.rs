//! Attachments' files in the browser (docs/local/web.md#数据): rows of a database of their own, which
//! the page's VFS keeps in OPFS beside the data's. SQLite is the server's one way to OPFS there.

use std::collections::HashSet;
use std::convert::Infallible;
use std::io::{self, ErrorKind};
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use axum::body::{Body, Bytes};
use axum::extract::Request;
use axum::http::{Response, StatusCode};
use http_body_util::BodyExt;
use nexttodo_core::model::{AttachmentId, FileSize, MAX_FILE_SIZE};
use rusqlite::{Connection, OptionalExtension, params};
use tower::Service;

use super::{Origin, ReceiveError};
use crate::rt::{SystemTime, UNIX_EPOCH};

pub struct Files(Mutex<Connection>);

/// A file taken in full, and not yet anyone's.
pub struct Part {
    bytes: Vec<u8>,
    pub size: u32,
}

fn failed(e: rusqlite::Error) -> io::Error {
    io::Error::other(e)
}

/// Milliseconds since the epoch.
fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).expect("after 1970").as_millis() as i64
}

impl Files {
    /// The files in the database at `path`, made when missing.
    pub fn open(path: &Path) -> anyhow::Result<Files> {
        let c = Connection::open(path)?;
        c.execute("CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, bytes BLOB NOT NULL, written_at INTEGER NOT NULL) STRICT", [])?;
        Ok(Files(Mutex::new(c)))
    }

    fn db(&self) -> MutexGuard<'_, Connection> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Pages can't reach the drives (docs/local/web.md#不做): there is nowhere else.
    pub fn set_origin(&self, _: Option<Arc<dyn Origin>>) {}

    /// Takes in `body`, at most `MAX_FILE_SIZE` bytes.
    pub async fn receive(&self, mut body: Body) -> Result<Part, ReceiveError> {
        let mut bytes = Vec::new();
        while let Some(frame) = body.frame().await {
            let Ok(data) = frame.map_err(ReceiveError::Body)?.into_data() else { continue };
            if bytes.len() + data.len() > MAX_FILE_SIZE as usize {
                return Err(ReceiveError::TooLarge);
            }
            bytes.extend_from_slice(&data);
        }
        let size = u32::try_from(bytes.len()).expect("at most MAX_FILE_SIZE");
        Ok(Part { bytes, size })
    }

    /// Makes `part` `id`'s file, in place of any there.
    pub fn publish(&self, part: Part, id: AttachmentId) -> io::Result<()> {
        self.write(id, &part.bytes)
    }

    /// Writes `bytes` as `id`'s file.
    pub fn write(&self, id: AttachmentId, bytes: &[u8]) -> io::Result<()> {
        self.db()
            .execute("INSERT OR REPLACE INTO files (id, bytes, written_at) VALUES (?1, ?2, ?3)", params![id, bytes, now()])
            .map_err(failed)?;
        Ok(())
    }

    /// A copy of `from`'s file, of `size` bytes: to be published as another id's.
    pub fn copy(&self, from: AttachmentId, size: FileSize) -> io::Result<Part> {
        Ok(Part { bytes: self.read(from, size)?, size: size.get() })
    }

    /// The whole of `id`'s file.
    pub fn read(&self, id: AttachmentId, _: FileSize) -> io::Result<Vec<u8>> {
        self.here(id)?.ok_or_else(|| ErrorKind::NotFound.into())
    }

    /// `id`'s file, when there is one.
    pub fn here(&self, id: AttachmentId) -> io::Result<Option<Vec<u8>>> {
        self.db().query_row("SELECT bytes FROM files WHERE id = ?1", [id], |r| r.get(0)).optional().map_err(failed)
    }

    /// Every file is here: there is nowhere to fetch it from.
    pub fn fetch(&self, _: AttachmentId, _: FileSize) -> io::Result<()> {
        Ok(())
    }

    /// Serves `id`'s file, a 404 when there is none.
    pub fn serve(&self, id: AttachmentId) -> impl Service<Request, Response = Response<Body>, Error = Infallible, Future: Send> {
        let file = self.here(id).map(|file| file.map(Bytes::from)).inspect_err(|e| tracing::error!(%id, error = %e, "file unreadable"));
        tower::service_fn(move |_| {
            std::future::ready(Ok(match &file {
                Ok(Some(bytes)) => Response::new(Body::from(bytes.clone())),
                Ok(None) => status(StatusCode::NOT_FOUND),
                Err(_) => status(StatusCode::INTERNAL_SERVER_ERROR),
            }))
        })
    }

    /// Deletes `id`'s file; one already gone is fine.
    pub fn remove(&self, id: AttachmentId) -> io::Result<()> {
        self.db().execute("DELETE FROM files WHERE id = ?1", [id]).map_err(failed)?;
        Ok(())
    }

    /// Deletes the files `known` does not have, written more than `age` ago: published by a server
    /// that stopped before recording them. The caller holds the database, where files are recorded,
    /// so `known` stays true while this runs.
    pub fn sweep(&self, known: &HashSet<AttachmentId>, age: Duration) -> io::Result<usize> {
        let db = self.db();
        let before = now() - age.as_millis() as i64;
        let ids: Vec<AttachmentId> = db
            .prepare("SELECT id FROM files WHERE written_at < ?1")
            .and_then(|mut s| s.query_map([before], |r| r.get(0))?.collect())
            .map_err(failed)?;
        let mut swept = 0;
        for id in ids.iter().filter(|id| !known.contains(id)) {
            db.execute("DELETE FROM files WHERE id = ?1", [id]).map_err(failed)?;
            swept += 1;
        }
        Ok(swept)
    }
}

fn status(status: StatusCode) -> Response<Body> {
    let mut res = Response::new(Body::empty());
    *res.status_mut() = status;
    res
}
