//! Pairing another device with the desktop in local mode (docs/local/lan.md#配对): one code at a time,
//! made on the desktop and kept in memory, to sign in with once.

use std::sync::{Mutex, PoisonError};

use crate::auth;

/// How long a code lasts, and how many wrong ones it takes.
const VALID_MS: i64 = 10 * 60_000;
const TRIES: u32 = 5;

#[derive(Default)]
pub struct Pairing(Mutex<Option<Code>>);

struct Code {
    code: String,
    until: i64,
    wrong: u32,
}

impl Pairing {
    /// A new code as of `now`, in place of the one before.
    pub fn code(&self, now: i64) -> (String, i64) {
        let code = auth::setup_code();
        let until = now + VALID_MS;
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = Some(Code { code: code.clone(), until, wrong: 0 });
        (code, until)
    }

    /// Whether `given` is the code, still good at `now`, which it uses up; wrong too often, none is.
    pub(crate) fn redeem(&self, given: &str, now: i64) -> bool {
        let mut held = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let Some(code) = held.as_mut().filter(|c| now < c.until) else { return false };
        let given: String = given.chars().filter(|c| !c.is_whitespace() && *c != '-').collect::<String>().to_uppercase();
        if given == code.code {
            *held = None;
            return true;
        }
        code.wrong += 1;
        if code.wrong >= TRIES {
            *held = None;
        }
        false
    }
}
