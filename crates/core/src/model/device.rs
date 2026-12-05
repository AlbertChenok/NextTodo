//! The user's devices with the privacy lock on, which their others lock and unlock
//! (docs/design.md#远程锁定和解锁).

use super::{DeviceId, line};
use crate::tr;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// How long a device unlocks when asked: not at all once it comes online later, with no one by.
pub const UNLOCK_WITHIN_MS: i64 = 2 * 60_000;

text_type!(
    /// How a device shows up among the user's, such as `Chrome · macOS`.
    DeviceName,
    |s| line(s, || tr!("设备名称"), 100)
);

/// A device with the privacy lock on, as the user's other devices see it. Nothing of it is in the
/// history, nor undone.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Device {
    pub id: DeviceId,
    pub name: DeviceName,
    /// The desktop app, not a browser.
    pub desktop: bool,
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
