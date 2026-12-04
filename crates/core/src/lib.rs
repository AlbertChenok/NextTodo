//! Domain types and rules shared by the server, the command line and the apps.
//!
//! Values are validated when they are deserialized, so code holding these types can trust them.

pub mod board;
pub mod calendar;
pub mod dag;
pub mod holidays;
pub mod i18n;
pub mod lunar;
pub mod model;
pub mod ops;
pub mod reminders;
pub mod repeat;
pub mod sort_key;
pub mod tags;
