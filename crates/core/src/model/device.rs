//! The user's web and desktop apps, which their others lock and unlock
//! (docs/design.md#远程锁定和解锁).

use super::{DeviceId, line};
use crate::tr;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// What a device that does not say had, as all on the list did before those without the lock were.
pub fn with_pin() -> bool {
    true
}

/// How long a device unlocks when asked: not at all once it comes online later, with no one by.
pub const UNLOCK_WITHIN_MS: i64 = 2 * 60_000;

text_type!(
    /// How a device shows up among the user's, such as `Chrome · macOS`.
    DeviceName,
    |s| line(s, || tr!("设备名称"), 100)
);

/// A web or desktop app, as the user's other devices see it, to lock and unlock it: one without the
/// privacy lock on is unlocked with the account's password. Nothing of it is in the history, nor undone.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Device {
    pub id: DeviceId,
    pub name: DeviceName,
    /// The desktop app, not a browser.
    pub desktop: bool,
    /// With the privacy lock on, a PIN of its own; as all were before others were on the list, and
    /// are on an older server, which leaves it out.
    #[serde(default = "with_pin")]
    #[ts(as = "Option<bool>", optional)]
    pub pin: bool,
    /// The name the user gave it among the devices signed in, shown in place of `name`, which is the
    /// device's own; apart, for a device that says its own again not to find itself renamed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub alias: Option<DeviceName>,
    pub locked: bool,
    /// Asked of it from another device, until it has done that or let it go.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub request: Option<LockRequest>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LockRequest {
    /// To lock it, or else to unlock it.
    pub lock: bool,
    /// The device it was asked from.
    pub by: DeviceName,
    /// When, in milliseconds: an unlock is only done within `UNLOCK_WITHIN_MS`.
    pub at: i64,
}
