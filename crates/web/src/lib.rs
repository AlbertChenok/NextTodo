//! Local mode's server in the browser (docs/local/web.md#做法), in the page's worker: the data in
//! OPFS, and the page's requests and sync connection as messages instead of HTTP and a WebSocket. What
//! fails throws what to tell the user.
#![cfg(target_family = "wasm")]

use std::error::Error;
use std::io;

use axum::Router;
use axum::body::Body;
use axum::http::Request;
use http_body_util::BodyExt;
use nexttodo_core::{i18n, tr};
use nexttodo_server::app;
use nexttodo_server::error::for_user;
use nexttodo_server::local::browser::{self, Browser};
use nexttodo_server::ws::{self, Page};
use rsqlite_vfs::VfsFilesManager;
use sqlite_wasm_vfs::sahpool::{self, OpfsSAHPoolCfgBuilder, OpfsSAHPoolUtil};
use tokio::sync::mpsc;
use tower::ServiceExt;
use tracing_subscriber::filter::LevelFilter;
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::JsFuture;

/// Where in OPFS the data is, beside whatever else the website keeps there.
const DIR: &str = "nexttodo";
/// Files the pool has room for, journals included: the data's two databases and the one saying which
/// they are, and a restore's two beside them (docs/local/web.md#数据).
const CAPACITY: usize = 16;

fn failed(what: &str, e: &(dyn Error + 'static)) -> JsError {
    JsError::new(&for_user(what, e))
}

/// The server's log, in the console, as the page's errors are (docs/web.md#出错).
struct Console;

impl io::Write for Console {
    fn write(&mut self, line: &[u8]) -> io::Result<usize> {
        web_sys::console::log_1(&String::from_utf8_lossy(line).trim_end().into());
        Ok(line.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[wasm_bindgen(start)]
fn loaded() {
    console_error_panic_hook::set_once();
    // Without the time, which the console has.
    tracing_subscriber::fmt().with_writer(|| Console).without_time().with_max_level(LevelFilter::INFO).init();
}

/// Speaks `language`, the page's, from now on (docs/design/languages.md#实现).
#[wasm_bindgen]
pub fn speak(language: &str) {
    i18n::speak(i18n::language(language).expect("a language the page has words in"));
}

/// The data in OPFS, which this worker alone has while it runs.
#[wasm_bindgen]
pub struct Storage {
    pool: OpfsSAHPoolUtil,
}

#[wasm_bindgen]
impl Storage {
    pub async fn open() -> Result<Storage, JsError> {
        let scope: web_sys::WorkerGlobalScope = js_sys::global().unchecked_into();
        // None where the browser keeps nothing for pages: in a private window, say.
        if JsFuture::from(scope.navigator().storage().get_directory()).await.is_err() {
            let why = tr!("这个浏览器不能在本机保存数据，请关闭无痕模式后重试");
            return Err(JsError::new(&tr!("{{what}}失败：{{why}}", what = tr!("启动本机模式"), why = why)));
        }
        let config = OpfsSAHPoolCfgBuilder::new().directory(DIR).initial_capacity(CAPACITY).build();
        let pool = sahpool::install::<sqlite_wasm_rs::WasmOsCallback>(&config, true).await.map_err(|e| failed(&tr!("启动本机模式"), &e))?;
        Ok(Storage { pool })
    }

    /// Starts the server on the data, once what was left beside it is deleted.
    pub async fn start(&self) -> Result<Server, JsError> {
        self.sweep(&tr!("启动本机模式"))?;
        let name = browser::current_name().map_err(|e| failed(&tr!("启动本机模式"), e.as_ref()))?;
        let browser = Browser::start(&name).await.map_err(|e| JsError::new(&e.for_user()))?;
        let token = browser.session().await.map_err(|e| failed(&tr!("登录本机模式"), &e))?;
        Ok(Server { router: app(browser.state.clone()), browser, token })
    }

    /// Prepares `backup` to replace the data, in place of any prepared before: the name of what was
    /// prepared, for `commit_restore`.
    pub fn prepare_restore(&self, backup: Vec<u8>) -> Result<String, JsError> {
        self.sweep(&tr!("读取备份"))?;
        browser::prepare_restore(&backup).map_err(|e| failed(&tr!("读取备份"), e.as_ref()))
    }

    /// Puts what was prepared as `name` in place of the data, from the next start on.
    pub fn commit_restore(&self, name: String) -> Result<(), JsError> {
        browser::commit_restore(&name).map_err(|e| failed(&tr!("恢复"), e.as_ref()))
    }

    /// Deletes what is beside the data: what a restore prepared and left, failed or not committed, and
    /// the data a restore replaced. They would fill the pool, which has room for one restore.
    fn sweep(&self, what: &str) -> Result<(), JsError> {
        let name = browser::current_name().map_err(|e| failed(what, e.as_ref()))?;
        for left in self.pool.names().map_err(|e| failed(what, &e))?.iter().filter(|path| !browser::keeps(&name, path)) {
            self.pool.remove(left).map_err(|e| failed(what, &e))?;
        }
        Ok(())
    }
}

#[wasm_bindgen]
pub struct Server {
    browser: Browser,
    router: Router,
    token: String,
}

#[wasm_bindgen]
impl Server {
    #[wasm_bindgen(getter)]
    pub fn user(&self) -> String {
        self.browser.user.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn epoch(&self) -> String {
        self.browser.epoch.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn token(&self) -> String {
        self.token.clone()
    }

    /// The answer to a request for `path` (with its query), its `headers` names and values in turn.
    pub async fn request(&self, method: String, path: String, headers: Vec<String>, body: Option<Vec<u8>>) -> Result<Answer, JsError> {
        let mut req = Request::builder().method(method.as_str()).uri(path);
        for [name, value] in headers.as_chunks().0 {
            req = req.header(name, value);
        }
        let req = req.body(body.map_or_else(Body::empty, Body::from)).map_err(|e| JsError::new(&e.to_string()))?;
        let Ok(res) = self.router.clone().oneshot(req).await;
        let (parts, body) = res.into_parts();
        let body = body.collect().await.map_err(|e| JsError::new(&e.to_string()))?.to_bytes().to_vec();
        let headers = parts
            .headers
            .iter()
            .flat_map(|(name, value)| [name.as_str().to_owned(), value.to_str().unwrap_or_default().to_owned()])
            .collect();
        Ok(Answer { status: parts.status.as_u16(), headers, body })
    }

    /// Opens a sync connection: what the server says goes to `say`, and `ended` is called once it
    /// ends, after the page closed it or the server did.
    pub fn connect(&self, say: js_sys::Function, ended: js_sys::Function) -> Connection {
        let (heard, hears) = mpsc::unbounded_channel();
        let page = Page::new(hears, move |text: String| {
            // The page's handler throws nothing it could do something about here.
            _ = say.call1(&JsValue::NULL, &text.into());
        });
        let (st, secret) = (self.browser.state.clone(), self.token.clone());
        wasm_bindgen_futures::spawn_local(async move {
            ws::serve_page(st, page, secret).await;
            _ = ended.call0(&JsValue::NULL);
        });
        Connection { heard }
    }

    /// A backup of the data, as the apps write it (docs/local/backup.md#备份).
    pub async fn backup(&self) -> Result<Vec<u8>, JsError> {
        self.browser.backup().await.map_err(|e| failed(&tr!("备份"), e.as_ref()))
    }
}

/// The server's answer to a request: its headers' names and values in turn.
#[wasm_bindgen(getter_with_clone)]
pub struct Answer {
    pub status: u16,
    pub headers: Vec<String>,
    pub body: Vec<u8>,
}

/// The page's side of a sync connection.
#[wasm_bindgen]
pub struct Connection {
    heard: mpsc::UnboundedSender<String>,
}

#[wasm_bindgen]
impl Connection {
    pub fn send(&self, text: String) {
        // Once the server ended the connection, the page hears of it through `ended`.
        _ = self.heard.send(text);
    }

    /// Ends the connection; dropped by the page, it ends too.
    pub fn close(self) {}
}
