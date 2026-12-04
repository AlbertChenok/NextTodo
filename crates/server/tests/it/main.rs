//! The server's integration tests, in one binary: linked once, the tests of every module run in
//! parallel.

mod common;

mod accounts;
mod ai;
mod api;
mod apply;
mod attachments;
mod ical;
mod language;
mod local;
#[cfg(feature = "mail")]
mod mail;
mod share;
mod snapshot;
mod sync;
mod tools;
mod transfer;
mod upgrade;
mod web;
