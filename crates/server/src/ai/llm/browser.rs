//! The providers' APIs from the browser (docs/local/web.md#ai-整理): with its `fetch`, which a provider
//! has to let pages use. A call runs as a task of its own on the page's thread, where fetching stays:
//! what is waited on is only its outcome, which the server's tasks can take anywhere.

use std::time::Duration;

use js_sys::Uint8Array;
use nexttodo_core::tr;
use serde_json::Value;
use wasm_bindgen::{JsCast, JsValue};
use wasm_bindgen_futures::JsFuture;
use web_sys::{
    AbortController, AbortSignal, Headers, ReadableStreamDefaultReader, ReadableStreamReadResult, RequestInit, RequestRedirect, Response,
    ResponseType, WorkerGlobalScope,
};

use super::{
    Api, Calling, Config, Endpoint, Failure, Format, LIST_TIMEOUT, MAX_ERROR, MAX_STREAM, Prompt, Reply, Stream, body, kept, listed,
    read_whole, redirected, refused,
};
use crate::rt::{self, Instant};

/// The API at the address the user gives, as the page would reach it.
pub struct Http;

impl Api for Http {
    fn chat(&self, c: Config, prompt: Prompt, json: bool, timeout: Duration) -> Calling<'_, Reply> {
        call(timeout, move |signal| async move { answer(&c, &prompt, json, &signal).await.map_err(|f| f.without(&c.api_key)) })
    }

    fn models(&self, base_url: String, api_key: String) -> Calling<'_, Vec<String>> {
        call(LIST_TIMEOUT, move |signal| async move {
            list(Endpoint { base_url: &base_url, api_key: &api_key }, &signal).await.map_err(|f| f.without(&api_key))
        })
    }
}

/// Starts `call` as a task of its own, with what aborts its requests: given up on after `timeout`.
fn call<T: Send + 'static, F: Future<Output = Result<T, Failure>> + 'static>(
    timeout: Duration,
    call: impl FnOnce(AbortSignal) -> F + 'static,
) -> Calling<'static, T> {
    let task = rt::spawn(async move {
        let abort = AbortController::new().expect("an AbortController");
        let called = rt::timeout(timeout, call(abort.signal())).await;
        // Ended, as read, left early or given up on: what the provider still sends goes unread.
        abort.abort();
        called.unwrap_or_else(|_| Err(Failure::new(tr!("接口超时，请稍后重试"))))
    });
    Box::pin(async move { task.await.expect("call task panicked") })
}

async fn answer(c: &Config, prompt: &Prompt, json: bool, signal: &AbortSignal) -> Result<Reply, Failure> {
    let p = c.check().map_err(Failure::new)?;
    let began = Instant::now();
    let res = send(c.endpoint(), c.format.path(), Some(&body(c, p, prompt, json)), signal).await?;
    let streamed = res.headers().get("content-type").ok().flatten().is_some_and(|t| t.split(';').next() == Some("text/event-stream"));
    kept(if streamed { events(&res, c.format, began).await? } else { read_whole(text(&res, MAX_STREAM).await?.as_bytes())? })
}

async fn list(e: Endpoint<'_>, signal: &AbortSignal) -> Result<Vec<String>, Failure> {
    let res = send(e, "/models", None, signal).await?;
    listed(&text(&res, MAX_ERROR * 16).await?)
}

/// Sends `body` to `e`'s `path`, a GET without one: the answer, once accepted.
async fn send(e: Endpoint<'_>, path: &str, body: Option<&Value>, signal: &AbortSignal) -> Result<Response, Failure> {
    let init = RequestInit::new();
    init.set_signal(Some(signal));
    // Not followed, as on a server.
    init.set_redirect(RequestRedirect::Manual);
    let headers = Headers::new().map_err(unsent)?;
    headers.set("Authorization", &format!("Bearer {}", e.api_key)).map_err(unsent)?;
    if let Some(body) = body {
        init.set_method("POST");
        headers.set("Content-Type", "application/json").map_err(unsent)?;
        init.set_body(&body.to_string().into());
    }
    init.set_headers(&headers);
    let scope: WorkerGlobalScope = js_sys::global().unchecked_into();
    // Refused for the page by the provider and the network failing look the same.
    let res = JsFuture::from(scope.fetch_with_str_and_init(&e.url(path), &init))
        .await
        .map_err(|_| Failure::new(tr!("无法连接 {{url}}：网络不通，或这个服务不允许网页直接调用", url = e.base_url)))?;
    let res: Response = res.unchecked_into();
    if res.type_() == ResponseType::Opaqueredirect {
        return Err(Failure::new(redirected()));
    }
    let status = res.status();
    if (200..300).contains(&status) {
        return Ok(res);
    }
    Err(refused(status, &text(&res, MAX_ERROR).await.unwrap_or_default()))
}

/// A request the browser would not send, with a key it can't put in a header, say.
fn unsent(e: JsValue) -> Failure {
    tracing::warn!("can't send to the model's API: {e:?}");
    Failure::new(tr!("无法连接接口，请检查接口地址和网络"))
}

/// What a stream of server-sent events adds up to, begun at `began`, as its lines come.
async fn events(res: &Response, format: Format, began: Instant) -> Result<Reply, Failure> {
    let mut stream = Stream::new(format, began);
    let ended = lines(res, &mut stream).await;
    stream.reply(ended)
}

/// Hands `stream` the lines of `res`'s body as they come: how it ended.
async fn lines(res: &Response, stream: &mut Stream) -> Result<(), Failure> {
    let mut body = Body::of(res, MAX_STREAM);
    let mut pending = Vec::new();
    while let Some(piece) = body.next().await? {
        pending.extend(piece);
        while let Some(end) = pending.iter().position(|&b| b == b'\n') {
            let line: Vec<u8> = pending.drain(..=end).collect();
            if let Some(ended) = stream.read(String::from_utf8_lossy(&line).trim_end_matches(['\n', '\r'])) {
                return ended;
            }
        }
    }
    // The last line, should nothing end it.
    stream.read(&String::from_utf8_lossy(&pending)).unwrap_or_else(|| stream.ended())
}

/// All of `res`'s body, at most `limit` bytes of it.
async fn text(res: &Response, limit: u64) -> Result<String, Failure> {
    let mut body = Body::of(res, limit);
    let mut bytes = Vec::new();
    while let Some(piece) = body.next().await? {
        bytes.extend(piece);
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// A response's body, read as it comes, up to so many bytes.
struct Body {
    reader: Option<ReadableStreamDefaultReader>,
    left: u64,
}

impl Body {
    fn of(res: &Response, limit: u64) -> Body {
        // None for an empty one.
        Body { reader: res.body().map(|b| b.get_reader().unchecked_into()), left: limit }
    }

    /// The next piece; none at the end.
    async fn next(&mut self) -> Result<Option<Vec<u8>>, Failure> {
        let Some(reader) = &self.reader else { return Ok(None) };
        let read: ReadableStreamReadResult = JsFuture::from(reader.read()).await.map_err(unreadable)?.unchecked_into();
        if read.get_done() == Some(true) {
            return Ok(None);
        }
        let piece = Uint8Array::new(&read.get_value()).to_vec();
        self.left = self.left.checked_sub(piece.len() as u64).ok_or_else(|| Failure::new(tr!("接口的回复过长")))?;
        Ok(Some(piece))
    }
}

fn unreadable(e: JsValue) -> Failure {
    let error = e.dyn_ref::<js_sys::Error>().map_or_else(|| format!("{e:?}"), |e| String::from(e.message()));
    Failure::new(tr!("读取接口回复时出错：{{error}}", error = error))
}
