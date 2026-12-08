//! Snapshots of the shared data (docs/local/drive.md#网盘里的文件): the database without what is this
//! device's alone, gzipped. A drive's first generation starts from one, and a device joining reads
//! the latest.

use std::fs::File;
use std::io::{Read, Write};
use std::path::Path;

use flate2::Compression;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use rusqlite::Connection;
use uuid::Uuid;

use crate::{Db, db};

/// The shared data in `db` now, gzipped. The copy is made in `dir` in one step, holding the
/// database only for that, and deleted after.
pub(crate) fn take(db: &Db, dir: &Path) -> anyhow::Result<Vec<u8>> {
    std::fs::create_dir_all(dir)?;
    let path = dir.join(format!("snapshot-{}.db", Uuid::now_v7()));
    let taken = db.hold(|c| db::copy(c, &path)).and_then(|()| {
        clear(&Connection::open(&path)?)?;
        let mut gz = GzEncoder::new(Vec::new(), Compression::default());
        std::io::copy(&mut File::open(&path)?, &mut gz)?;
        Ok(gz.finish()?)
    });
    // What failed is what to tell.
    let _ = std::fs::remove_file(&path);
    taken
}

/// What a snapshot keeps of each table (docs/local/drive.md#共享的和本机的). Every table is named, and every
/// column of those partly this device's own: a test fails on one that is not, so that whoever adds it
/// says which it is. The columns of an entity's table are all shared: they go in the drive's commits.
/// The shared tables are swapped in this order, each after those it refers to, which a test checks.
const TABLES: &[(&str, Kept)] = &[
    (
        "users",
        Kept::Partly(&[
            ("id", None),
            ("username", None),
            ("display_name", None),
            ("password_hash", Some("''")),
            ("is_admin", None),
            ("next_task_number", None),
            ("pruned_seq", Some("0")),
            ("created_at", None),
            ("prefs", None),
            ("email", Some("NULL")),
            ("email_reminders", Some("0")),
        ]),
    ),
    ("folders", Kept::Shared),
    ("tasks", Kept::Shared),
    ("completions", Kept::Shared),
    ("dependencies", Kept::Shared),
    ("members", Kept::Shared),
    ("assignees", Kept::Shared),
    ("ai_jobs", Kept::Shared),
    // Without those uploaded here and not attached in a commit yet (`clear`).
    ("files", Kept::Shared),
    ("attachments", Kept::Shared),
    ("ai_notes", Kept::Shared),
    // Which session registered it is this computer's, whose sessions are its own.
    (
        "devices",
        Kept::Partly(&[
            ("id", None),
            ("owner_id", None),
            ("name", None),
            ("desktop", None),
            ("locked", None),
            ("request", None),
            ("pin", None),
            ("alias", None),
            ("session_id", Some("NULL")),
        ]),
    ),
    (
        "mutations",
        Kept::Partly(&[
            ("seq", None),
            ("id", None),
            ("owner_id", None),
            ("token_id", Some("''")),
            ("actor", None),
            ("ops", None),
            ("effects", None),
            ("reply", Some("NULL")),
            ("created_at", None),
        ]),
    ),
    // A new one is given by whoever reads the snapshot.
    ("epoch", Kept::Partly(&[("id", None), ("value", Some("''"))])),
    // The mailbox, with its password, is the server's, not shared through a drive.
    (
        "server_settings",
        Kept::Partly(&[
            ("id", None),
            ("compress_images", Some("1")),
            ("smtp", Some("NULL")),
            ("private_network", Some("0")),
            ("env_imported", Some("0")),
        ]),
    ),
    ("ai_configs", Kept::Shared),
    ("ai_usage", Kept::Own),
    ("deliveries", Kept::Own),
    ("email_sent", Kept::Own),
    ("invites", Kept::Own),
    ("sync_runs", Kept::Own),
    ("sync_state", Kept::Own),
    ("tokens", Kept::Own),
];

/// The tables of the shared entities, in the order of `TABLES`.
fn shared() -> impl DoubleEndedIterator<Item = &'static str> {
    TABLES.iter().filter(|(_, kept)| matches!(kept, Kept::Shared)).map(|(table, _)| *table)
}

enum Kept {
    /// Shared: as it is.
    Shared,
    /// Shared but for the columns given a value, which are this device's own and are set to it.
    Partly(&'static [(&'static str, Option<&'static str>)]),
    /// This device's own: left empty.
    Own,
}

/// Clears what is a device's own from a copy of the database, and compacts it, so that nothing of
/// that is left in the file.
fn clear(c: &Connection) -> rusqlite::Result<()> {
    for (table, kept) in TABLES {
        match kept {
            Kept::Shared => {}
            Kept::Own => _ = c.execute(&format!("DELETE FROM {table}"), [])?,
            Kept::Partly(columns) => {
                let set: Vec<String> = columns.iter().filter_map(|(column, value)| Some(format!("{column} = {}", (*value)?))).collect();
                c.execute(&format!("UPDATE {table} SET {}", set.join(", ")), [])?;
            }
        }
    }
    c.execute_batch("DELETE FROM files WHERE staged; VACUUM;")
}

/// Replaces the shared data in `c` with that of the snapshot database at `path`, read up to commit
/// `number`, in one transaction; what is this device's own stays (docs/local/drive.md#运行).
pub(crate) fn swap(c: &mut Connection, path: &Path, number: i64) -> rusqlite::Result<()> {
    c.execute("ATTACH DATABASE ?1 AS s", [path.to_str().expect("data directory path is UTF-8")])?;
    let swapped = replace(c, number);
    c.execute("DETACH DATABASE s", [])?;
    swapped
}

fn replace(c: &mut Connection, number: i64) -> rusqlite::Result<()> {
    let tx = c.transaction()?;
    for table in shared().rev() {
        // Those uploaded here and not attached yet stay this device's own, unless the snapshot has them.
        let which = if table == "files" { " WHERE NOT staged OR id IN (SELECT id FROM s.files)" } else { "" };
        tx.execute(&format!("DELETE FROM main.{table}{which}"), [])?;
    }
    for table in shared() {
        tx.execute(&format!("INSERT INTO main.{table} SELECT * FROM s.{table}"), [])?;
    }
    tx.execute_batch(
        "UPDATE main.users SET next_task_number = (SELECT next_task_number FROM s.users), prefs = (SELECT prefs FROM s.users);
         DELETE FROM main.devices WHERE id NOT IN (SELECT id FROM s.devices);
         INSERT INTO main.devices (id, owner_id, name, desktop, locked, request, pin, alias)
           SELECT id, owner_id, name, desktop, locked, request, pin, alias FROM s.devices WHERE true
           ON CONFLICT (id) DO UPDATE SET owner_id = excluded.owner_id, name = excluded.name, desktop = excluded.desktop,
             locked = excluded.locked, request = excluded.request, pin = excluded.pin, alias = excluded.alias;
         DELETE FROM main.mutations WHERE id NOT IN (SELECT id FROM s.mutations);
         -- Those here keep their numbers, which the replies of tools name; the others are numbered on.
         INSERT INTO main.mutations (id, owner_id, token_id, actor, ops, effects, reply, created_at)
           SELECT id, owner_id, token_id, actor, ops, effects, reply, created_at FROM s.mutations
           WHERE id NOT IN (SELECT id FROM main.mutations) ORDER BY seq;
         DELETE FROM main.deliveries;
         INSERT INTO main.deliveries (user_id, seq, effects) SELECT owner_id, seq, NULL FROM main.mutations WHERE effects IS NOT NULL;
         -- The pages here download everything again.
         UPDATE main.users SET pruned_seq = (SELECT coalesce(max(seq), 0) FROM main.mutations);",
    )?;
    tx.execute("UPDATE sync_state SET applied = ?1", [number])?;
    tx.commit()
}

/// Writes the database in `snapshot`, gzipped, to `path`.
pub(crate) fn unpack(snapshot: &[u8], path: &Path) -> anyhow::Result<()> {
    let mut bytes = Vec::new();
    GzDecoder::new(snapshot).read_to_end(&mut bytes)?;
    let mut file = File::create(path)?;
    file.write_all(&bytes)?;
    file.sync_all()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;
    use std::io::Read;

    use flate2::read::GzDecoder;
    use rusqlite::Connection;

    use super::{Kept, TABLES, shared};
    use crate::Db;

    #[test]
    fn every_table_and_every_column_of_those_partly_this_devices_own_is_said_to_be_shared_or_not() {
        let db = Db::open_in_memory().unwrap();
        let schema: BTreeMap<String, Vec<String>> = db.hold(|c| {
            let tables: Vec<String> = c
                .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
                .unwrap()
                .query_map([], |r| r.get(0))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap();
            tables.into_iter().map(|t| (t.clone(), columns(c, &t))).collect()
        });
        let said: BTreeMap<String, Vec<String>> = TABLES
            .iter()
            .map(|(table, kept)| {
                let named = match kept {
                    Kept::Partly(columns) => columns.iter().map(|(c, _)| (*c).to_owned()).collect(),
                    Kept::Shared | Kept::Own => schema.get(*table).cloned().unwrap_or_default(),
                };
                ((*table).to_owned(), named)
            })
            .collect();
        assert_eq!(said, schema);
    }

    #[test]
    fn each_shared_table_comes_after_those_it_refers_to() {
        let db = Db::open_in_memory().unwrap();
        let order: Vec<&str> = shared().collect();
        for (i, table) in order.iter().enumerate() {
            let refers: Vec<String> = db.hold(|c| {
                c.prepare(&format!("SELECT \"table\" FROM pragma_foreign_key_list('{table}')"))
                    .unwrap()
                    .query_map([], |r| r.get(0))
                    .unwrap()
                    .collect::<Result<_, _>>()
                    .unwrap()
            });
            // One referring to its own rows, such as a folder to its parent, goes in in one statement.
            for to in refers.iter().filter(|to| order.contains(&to.as_str())) {
                assert!(order[..=i].contains(&to.as_str()), "{table} refers to {to}, which comes after it");
            }
        }
    }

    fn columns(c: &Connection, table: &str) -> Vec<String> {
        c.prepare(&format!("SELECT name FROM pragma_table_info('{table}')"))
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    }

    #[test]
    fn snapshots_with_dated_suggestions_use_a_new_database_version_and_old_backups_still_open() {
        let dir = std::env::temp_dir().join(format!("nexttodo-snapshot-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir(&dir).unwrap();
        let old_path = dir.join("old.db");
        let old = Connection::open(&old_path).unwrap();
        for sql in &crate::db::MIGRATIONS[..29] {
            old.execute_batch(sql).unwrap();
        }
        old.pragma_update(None, "user_version", 29).unwrap();
        let user = crate::auth::create_user(&old, "local", "本机", "", false, 1).unwrap();
        let id = nexttodo_core::model::AiJobId(uuid::Uuid::now_v7());
        let task = uuid::Uuid::now_v7();
        let suggestions = |done: serde_json::Value| {
            serde_json::json!([{"task":task,"after":[],"done":done,"reason":"","was":{"title":"组会","description":"","due":null}}])
                .to_string()
        };
        old.execute(
            "INSERT INTO ai_jobs (id, owner_id, kind, text, local_time, state, suggestions, created_at, updated_at)
             VALUES (?1, ?2, 'tidy', '组会已开完', '2026-11-26 10:00 星期四', 'ready', ?3, 1, 1)",
            rusqlite::params![id, user, suggestions(serde_json::json!(true))],
        )
        .unwrap();
        drop(old);

        crate::backup::convert(&old_path, None).unwrap();
        let db = Db::open(&old_path).unwrap();
        let mark = |c: &Connection| {
            let j = crate::store::load_job(c, &user, id).unwrap().unwrap();
            assert_eq!((j.day, j.time), (None, None));
            serde_json::to_value(j.suggestions).unwrap()[0]["done"].clone()
        };
        assert_eq!(db.hold(|c| mark(c)), true);
        db.hold(|c| {
            c.execute(
                "UPDATE ai_jobs SET suggestions = ?1 WHERE id = ?2",
                rusqlite::params![suggestions(serde_json::json!("2026-11-25")), id],
            )
        })
        .unwrap();

        let snapshot = dir.join("snapshot.db");
        super::unpack(&super::take(&db, &dir).unwrap(), &snapshot).unwrap();
        let c = Connection::open(&snapshot).unwrap();
        let version: i64 = c.pragma_query_value(None, "user_version", |r| r.get(0)).unwrap();
        assert_eq!(version, i64::try_from(crate::db::MIGRATIONS.len()).unwrap());
        c.pragma_update(None, "user_version", version + 1).unwrap();
        assert!(crate::backup::convert(&snapshot, None).unwrap_err().is::<crate::db::Newer>());
        c.pragma_update(None, "user_version", version).unwrap();
        crate::backup::convert(&snapshot, None).unwrap();
        assert_eq!(mark(&c), "2026-11-25");
        drop((c, db));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_snapshot_read_in_keeps_which_session_here_registered_each_device() {
        let (db, dir) = (Db::open_in_memory().unwrap(), std::env::temp_dir().join(format!("nexttodo-snapshot-{}", uuid::Uuid::now_v7())));
        let device = |name: &str| (Some("s".to_owned()), name.to_owned());
        db.hold(|c| {
            let user = crate::local::local_user(c, 1).unwrap();
            c.execute_batch(&format!(
                "INSERT INTO tokens (id, user_id, kind, name, scope, secret_hash, created_at) VALUES ('s', '{user}', 'session', 'Chrome', 'write', x'00', 1);
                 INSERT INTO devices (id, owner_id, name, desktop, locked, session_id) VALUES ('019a4b2c-0000-7000-8000-000000000002', '{user}', 'Chrome', 0, 0, 's');"
            ))
            .unwrap();
        });
        let snapshot = super::take(&db, &dir).unwrap();
        // Read in as another device wrote it, with the device named since.
        let path = dir.join("read.db");
        super::unpack(&snapshot, &path).unwrap();
        Connection::open(&path).unwrap().execute("UPDATE devices SET name = 'Edge'", []).unwrap();
        db.hold(|c| super::swap(c, &path, 1)).unwrap();
        let row = db.hold(|c| c.query_row("SELECT session_id, name FROM devices", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap());
        assert_eq!(row, device("Edge"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_snapshot_has_nothing_of_what_is_this_devices_own() {
        let (db, dir) = (Db::open_in_memory().unwrap(), std::env::temp_dir().join(format!("nexttodo-snapshot-{}", uuid::Uuid::now_v7())));
        db.hold(|c| {
            let user = crate::local::local_user(c, 1).unwrap();
            c.execute_batch(&format!(
                "UPDATE users SET password_hash = 'PASSWORD-SECRET';
                 INSERT INTO tokens (id, user_id, kind, name, scope, secret_hash, created_at) VALUES ('t', '{user}', 'api', 'agent', 'write', CAST('TOKEN-SECRET' AS BLOB), 1);
                 INSERT INTO tasks (id, owner_id, number, title, sort_key, created_at, updated_at) VALUES ('019a4b2c-0000-7000-8000-000000000001', '{user}', 1, 'SHARED-TITLE', 'a', 1, 1);
                 INSERT INTO mutations (id, owner_id, token_id, actor, ops, effects, reply, created_at) VALUES ('m', '{user}', 't', 'agent', '[]', '[]', 'REPLY-SECRET', 1);"
            ))
            .unwrap();
        });
        let mut bytes = Vec::new();
        GzDecoder::new(super::take(&db, &dir).unwrap().as_slice()).read_to_end(&mut bytes).unwrap();
        let has = |s: &str| bytes.windows(s.len()).any(|w| w == s.as_bytes());
        assert!(has("SHARED-TITLE"));
        for secret in ["PASSWORD-SECRET", "TOKEN-SECRET", "REPLY-SECRET"] {
            assert!(!has(secret), "{secret}");
        }
        std::fs::remove_dir_all(dir).unwrap();
    }
}
