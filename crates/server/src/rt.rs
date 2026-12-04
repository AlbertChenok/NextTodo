//! Tasks and time. In the browser there is no tokio runtime and one thread, JavaScript's: tasks run on
//! its event loop, time comes from its timers, and blocking work runs where it is asked for
//! (docs/local/web.md#做法).

use nexttodo_core::i18n;

#[cfg(not(target_family = "wasm"))]
pub use std::time::{SystemTime, UNIX_EPOCH};
#[cfg(not(target_family = "wasm"))]
pub use tokio::task::JoinHandle;
#[cfg(not(target_family = "wasm"))]
pub use tokio::time::{Instant, interval, sleep, sleep_until, timeout, timeout_at};
/// A task's result: an error only if the task panicked, as tokio's. Dropped, the task runs on.
#[cfg(target_family = "wasm")]
pub struct JoinHandle<T>(futures_channel::oneshot::Receiver<T>);
#[cfg(target_family = "wasm")]
pub use wasmtimer::{
    std::{Instant, SystemTime, UNIX_EPOCH},
    tokio::{interval, sleep, sleep_until, timeout, timeout_at},
};

/// `tokio::spawn`, in the language of the request being answered, if any; else in the process's,
/// whichever it is by then.
#[expect(clippy::disallowed_methods, reason = "this is the way round it")]
#[cfg(not(target_family = "wasm"))]
pub fn spawn<F: Future<Output: Send> + Send + 'static>(task: F) -> JoinHandle<F::Output> {
    tokio::spawn(speaking(task))
}

/// `tokio::spawn`, as on other platforms, on the one thread there is: the task needn't be `Send`.
#[cfg(target_family = "wasm")]
pub fn spawn<F: Future + 'static>(task: F) -> JoinHandle<F::Output> {
    let task = speaking(task);
    let (done, handle) = futures_channel::oneshot::channel();
    wasm_bindgen_futures::spawn_local(async move { _ = done.send(task.await) });
    JoinHandle(handle)
}

/// `task`, in the language of the request being answered now, if any.
fn speaking<F: Future>(task: F) -> impl Future<Output = F::Output> {
    let language = i18n::answered();
    async move {
        match language {
            Some(language) => i18n::answering(language, task).await,
            None => task.await,
        }
    }
}

/// `tokio::task::spawn_blocking`, as `spawn`; in the browser, run at once.
#[cfg_attr(not(target_family = "wasm"), expect(clippy::disallowed_methods, reason = "this is the way round it"))]
pub fn spawn_blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> JoinHandle<T> {
    let language = i18n::answered();
    let f = move || match language {
        Some(language) => i18n::answering_blocking(language, f),
        None => f(),
    };
    #[cfg(not(target_family = "wasm"))]
    return tokio::task::spawn_blocking(f);
    #[cfg(target_family = "wasm")]
    {
        let (done, handle) = futures_channel::oneshot::channel();
        _ = done.send(f());
        JoinHandle(handle)
    }
}

#[cfg(target_family = "wasm")]
impl<T> Future for JoinHandle<T> {
    type Output = Result<T, futures_channel::oneshot::Canceled>;

    fn poll(mut self: std::pin::Pin<&mut Self>, cx: &mut std::task::Context<'_>) -> std::task::Poll<Self::Output> {
        std::pin::Pin::new(&mut self.0).poll(cx)
    }
}
