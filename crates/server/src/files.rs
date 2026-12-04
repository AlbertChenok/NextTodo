//! Attachments' files (docs/design/attachments.md), each kept by its attachment's id: on disk
//! (disk.rs), and in the browser in a database of their own (browser.rs). Nothing else reads, writes or
//! deletes them: keeping them elsewhere, such as in S3, changes only this module. Syncing through a
//! drive, a file not here yet is fetched from it as it is read (docs/local/drive.md#附件).

use std::io;

use nexttodo_core::model::AttachmentId;

#[cfg(target_family = "wasm")]
mod browser;
#[cfg(not(target_family = "wasm"))]
mod disk;

#[cfg(target_family = "wasm")]
pub use browser::{Files, Part};
#[cfg(not(target_family = "wasm"))]
pub use disk::{Files, Part};

/// Where the files are, beside the database.
pub const DIR: &str = "files";

/// Where files not here yet are kept.
pub trait Origin: Send + Sync {
    /// `id`'s file, none when there is none.
    fn fetch(&self, id: AttachmentId) -> io::Result<Option<Vec<u8>>>;
}

/// Why a file was not received.
#[derive(Debug)]
pub enum ReceiveError {
    /// More than `MAX_FILE_SIZE` bytes.
    TooLarge,
    /// The body broke off: the client went away, say.
    Body(axum::Error),
    Io(io::Error),
}

impl From<io::Error> for ReceiveError {
    fn from(e: io::Error) -> Self {
        ReceiveError::Io(e)
    }
}
