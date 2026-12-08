//! NextTodo server: the HTTP API over SQLite. See `docs/api.md`.

pub mod accounts;
#[cfg(feature = "agent-port")]
mod agent_port;
pub mod ai;
pub mod attachments;
pub mod auth;
pub mod backup;
pub mod db;
pub mod drive;
pub mod error;
pub mod files;
pub mod ical;
#[cfg(feature = "lan")]
pub mod lan;
pub mod local;
#[cfg(feature = "mail")]
pub mod mail;
#[cfg(not(target_family = "wasm"))]
pub mod mcp;
pub mod mutate;
pub mod pairing;
pub mod rt;
pub mod settings;
pub mod start;
pub mod store;
pub mod sync;
pub mod tools;
#[cfg(not(target_family = "wasm"))]
pub mod transfer;
#[cfg(not(target_family = "wasm"))]
pub mod upgrade;
pub mod ws;

#[cfg(not(target_family = "wasm"))]
use std::path::Path;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use axum::Router;
#[cfg(not(target_family = "wasm"))]
use axum::body::Body;
use axum::extract::DefaultBodyLimit;
use axum::extract::Request;
use axum::http::HeaderValue;
#[cfg(not(target_family = "wasm"))]
use axum::http::{StatusCode, Uri, header};
use axum::middleware::{self, Next};
#[cfg(not(target_family = "wasm"))]
use axum::response::IntoResponse;
use axum::response::Response;
use axum::routing::{delete, get, post};
use files::Files;
#[cfg(not(target_family = "wasm"))]
use tower::ServiceExt;
#[cfg(not(target_family = "wasm"))]
use tower_http::compression::CompressionLayer;
#[cfg(not(target_family = "wasm"))]
use tower_http::services::ServeDir;
#[cfg(not(target_family = "wasm"))]
use tower_http::trace::TraceLayer;

pub use db::Db;
use error::ApiError;
use nexttodo_core::i18n;
use nexttodo_core::model::Language;
use nexttodo_core::tr;
pub use rt::{spawn, spawn_blocking};

/// How long the mutation log is kept.
pub const MUTATION_RETENTION_MS: i64 = 90 * 24 * 3600 * 1000;

/// Milliseconds since the Unix epoch; replaceable so that tests control time.
#[derive(Clone)]
pub struct Clock(pub Arc<dyn Fn() -> i64 + Send + Sync>);

impl Clock {
    pub fn system() -> Self {
        Clock(Arc::new(|| {
            let ms = rt::SystemTime::now().duration_since(rt::UNIX_EPOCH).expect("system clock is after 1970").as_millis();
            i64::try_from(ms).expect("milliseconds fit in i64")
        }))
    }

    pub fn now(&self) -> i64 {
        (self.0)()
    }
}

#[derive(Clone)]
pub struct AppState {
    pub db: Db,
    pub clock: Clock,
    pub hub: Hub,
    pub ai: Arc<ai::Ai>,
    /// Only where the server can upgrade itself.
    #[cfg(not(target_family = "wasm"))]
    pub upgrade: Option<Arc<upgrade::Upgrade>>,
    pub files: Arc<Files>,
    /// In the app, for its one user, with its data directory (docs/local.md).
    pub local: Option<PathBuf>,
    /// Syncing through a drive, every change to the shared data goes through it (docs/local/drive.md).
    pub drive: Arc<drive::Syncing>,
    /// The code the first administrator is made with, where the server started with no account
    /// (docs/deploy.md#第一个管理员).
    pub setup: Option<Arc<str>>,
    /// In local mode, the code other devices sign in with (docs/local/lan.md#配对).
    pub pairing: Arc<pairing::Pairing>,
    /// Where email reminders come from, should the server send them (docs/design/email.md).
    #[cfg(feature = "mail")]
    pub mail: Option<Arc<mail::Mail>>,
    /// Whether AI reaches only public addresses over HTTPS, as the server's settings have it, shared with
    /// the HTTP client of its `ai` (docs/ai.md).
    pub public_only: Arc<AtomicBool>,
}

impl AppState {
    /// With API keys kept only on devices, and models called over HTTPS; in the browser, as the page
    /// would call them.
    pub fn new(db: Db, clock: Clock, files: Files) -> Self {
        let public_only = Arc::new(AtomicBool::new(true));
        AppState {
            db,
            clock,
            hub: Hub::default(),
            #[cfg(not(target_family = "wasm"))]
            ai: Arc::new(ai::Ai::new(None, Arc::new(ai::llm::Http { public_only: public_only.clone() }))),
            #[cfg(target_family = "wasm")]
            ai: Arc::new(ai::Ai::new(None, Arc::new(ai::llm::Http))),
            #[cfg(not(target_family = "wasm"))]
            upgrade: None,
            files: Arc::new(files),
            local: None,
            drive: Arc::default(),
            setup: None,
            pairing: Arc::default(),
            #[cfg(feature = "mail")]
            mail: None,
            public_only,
        }
    }

    pub fn with_ai(self, ai: ai::Ai) -> Self {
        AppState { ai: Arc::new(ai), ..self }
    }

    /// Changing `public_only`, which the HTTP client of its `ai` goes by, as the settings change.
    pub fn with_public_only(self, public_only: Arc<AtomicBool>) -> Self {
        AppState { public_only, ..self }
    }

    pub fn with_setup(self, code: String) -> Self {
        AppState { setup: Some(code.into()), ..self }
    }

    #[cfg(not(target_family = "wasm"))]
    pub fn with_upgrade(self, upgrade: Arc<upgrade::Upgrade>) -> Self {
        AppState { upgrade: Some(upgrade), ..self }
    }

    /// Whether the server sends email reminders.
    pub fn mails(&self) -> bool {
        #[cfg(feature = "mail")]
        let mails = self.mail.as_ref().is_some_and(|m| m.sends());
        #[cfg(not(feature = "mail"))]
        let mails = false;
        mails
    }
}

/// Tells open sync connections that a user has new changes. It carries only the user id: each
/// connection reads what it has not sent yet from the database, so nothing is missed or reordered.
/// Called from inside the database call that commits the change, so a connection reads after it.
#[derive(Clone)]
pub struct Hub(tokio::sync::broadcast::Sender<Arc<str>>);

impl Default for Hub {
    fn default() -> Self {
        Hub(tokio::sync::broadcast::channel(256).0)
    }
}

impl Hub {
    pub fn changed(&self, user: &str) {
        // An error only means no connection is listening.
        let _ = self.0.send(user.into());
    }

    /// Tells everyone a change went to.
    pub fn notify(&self, users: &[String]) {
        for user in users {
            self.changed(user);
        }
    }

    pub fn subscribe(&self) -> tokio::sync::broadcast::Receiver<Arc<str>> {
        self.0.subscribe()
    }
}

pub fn app(state: AppState) -> Router {
    let api = Router::new()
        .route("/auth/setup", get(auth::setup_needed).post(auth::setup))
        .route("/auth/register", post(auth::register))
        .route("/auth/login", post(auth::login))
        .route("/auth/pair", post(auth::pair))
        .route("/auth/logout", post(auth::logout))
        .route("/me", get(auth::me).patch(auth::update_me))
        .route("/auth/password", post(auth::change_password))
        .route("/auth/verify", post(auth::verify))
        .route("/tokens", get(auth::list_tokens).post(auth::create_token))
        .route("/tokens/calendar", post(auth::create_calendar_token))
        .route("/tokens/{id}", delete(auth::delete_token).patch(auth::rename_session))
        .route("/invites", get(auth::list_invites).post(auth::create_invite))
        .route("/admin/users", get(accounts::list))
        .route("/admin/users/{id}", delete(accounts::remove))
        .route("/admin/users/{id}/password", post(accounts::set_password))
        .route("/snapshot", get(sync::snapshot))
        .route("/changes", get(sync::changes))
        .route("/mutations", post(sync::mutate))
        .route("/tools", get(tools::list_tools))
        .route("/calendar/{file}", get(ical::feed))
        .route("/files/{id}", get(attachments::get_file).put(attachments::put_file).layer(page_cors()))
        .route("/settings", get(settings::get_settings).put(settings::put_settings))
        .route("/tools/{name}", post(tools::call_tool).layer(DefaultBodyLimit::max(tools::MAX_BODY)))
        .route("/ai/providers", get(ai::settings::providers))
        .route("/ai/settings", get(ai::settings::get_settings).put(ai::settings::put_settings).delete(ai::settings::delete_settings))
        .route("/ai/test", post(ai::settings::test))
        .route("/ai/models", post(ai::settings::models))
        .route("/ai/jobs/{id}/run", post(ai::run))
        .route("/ai/notes", get(ai::notes::get_notes).put(ai::notes::put_note))
        .route("/ai/usage", get(ai::usage::get_usage));
    // What the browser can't do or has no use for (docs/local/web.md#做法): its sync connection is
    // the page's messages, not a WebSocket.
    #[cfg(not(target_family = "wasm"))]
    let api = api
        .route("/admin/upgrade", get(upgrade::status).post(upgrade::start))
        .route("/sync", get(ws::sync))
        .route("/export", get(transfer::export).layer(page_cors()))
        .route("/import", post(transfer::import))
        .route("/local/sync", get(drive::setup::get).put(drive::setup::put).patch(drive::setup::patch).delete(drive::setup::delete))
        .route("/local/sync/now", post(drive::setup::sync_now));
    #[cfg(feature = "mail")]
    let api = api
        .route("/me/email", post(mail::send_code))
        .route("/me/email/verify", post(mail::verify))
        .route("/settings/mail", get(mail::get_mailbox).put(mail::put_mailbox).delete(mail::delete_mailbox))
        .route("/settings/mail/test", post(mail::test_mailbox));
    let api = api.fallback(|| async { ApiError::not_found(tr!("接口不存在")) });
    // Not the calendar's path, which is its secret (docs/design/ical.md).
    #[cfg(not(target_family = "wasm"))]
    let trace = TraceLayer::new_for_http().make_span_with(|req: &Request| {
        let path = req.uri().path();
        let path = if path.starts_with("/api/v1/calendar/") { "/api/v1/calendar/…" } else { path };
        tracing::debug_span!("request", method = %req.method(), path)
    });
    let router = Router::new().nest("/api/v1", api);
    #[cfg(not(target_family = "wasm"))]
    let router = router.merge(
        Router::new()
            .route_service("/mcp", mcp::service(state.clone()))
            .route_layer(middleware::from_fn_with_state(state.clone(), mcp::authenticate)),
    );
    let router = router.layer(middleware::from_fn(in_language));
    // Nowhere to log to in the browser, nor a clock for how long a request took.
    #[cfg(not(target_family = "wasm"))]
    let router = router.layer(CompressionLayer::new()).layer(trace);
    router.with_state(state)
}

/// Answers a request in the language it asks for, Chinese if none, until its account's is known. A
/// fallback added to a router later needs it too: a layer reaches only what is there already.
pub(crate) async fn in_language(req: Request, next: Next) -> Response {
    i18n::answering(auth::asked(req.headers()).unwrap_or(Language::Zh), next.run(req)).await
}

/// Lets the apps' pages, at `https://localhost` on Android and `capacitor://localhost` on iOS, call the
/// server: in local mode everything, otherwise the files and the export, which are too large for the
/// bridge to native HTTP, the export's name read too. They send the token in `Authorization`; no
/// cookie (docs/api.md#附件). Nested, as in local mode, the inner layer's headers take the outer's
/// place.
pub(crate) fn page_cors() -> tower_http::cors::CorsLayer {
    use axum::http::{Method, header};
    tower_http::cors::CorsLayer::new()
        .allow_origin([HeaderValue::from_static("https://localhost"), HeaderValue::from_static("capacitor://localhost")])
        .allow_methods([Method::GET, Method::POST, Method::PUT, Method::PATCH, Method::DELETE])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE])
        .expose_headers([header::CONTENT_DISPOSITION])
        .max_age(std::time::Duration::from_secs(3600))
}

#[cfg(not(target_family = "wasm"))]
/// Adds the web app's files from `dir`, using the compressed copies made at build time. Page
/// addresses (no file extension in the last segment) get `index.html`, so the app's own routes work
/// when opened directly; a missing file is a 404, and unknown `/api` and `/mcp` paths answer in JSON.
pub fn with_web(router: Router, dir: &Path) -> Router {
    let files = ServeDir::new(dir).precompressed_br().precompressed_gzip();
    router.fallback_service(Router::new().fallback(move |req: Request| web(files.clone(), req)).layer(middleware::from_fn(in_language)))
}

#[cfg(not(target_family = "wasm"))]
async fn web(files: ServeDir, mut req: Request) -> Response {
    let Some(file) = web_file(req.uri().path()) else { return ApiError::not_found(tr!("接口不存在")).into_response() };
    if file.page {
        *req.uri_mut() = Uri::from_static(INDEX);
    }
    let Ok(res) = files.oneshot(req).await;
    let mut res = res.map(Body::new);
    let cache = file.cache(res.status());
    res.headers_mut().insert(header::CACHE_CONTROL, cache);
    res
}

#[cfg(not(target_family = "wasm"))]
const INDEX: &str = "/index.html";

#[cfg(not(target_family = "wasm"))]
/// What of the web app a request gets.
pub(crate) struct WebFile {
    /// One of the app's own pages, which have no file extension in the last segment: `index.html`, so
    /// that they work when opened directly.
    page: bool,
    /// Built assets have the content hash in their name and never change; everything else is checked
    /// on every load so that a new version shows up.
    immutable: bool,
}

#[cfg(not(target_family = "wasm"))]
impl WebFile {
    /// The file's path, the request being for `path`.
    #[cfg(feature = "lan")]
    pub fn path<'a>(&self, path: &'a str) -> &'a str {
        if self.page { INDEX } else { path }
    }

    pub fn cache(&self, status: StatusCode) -> HeaderValue {
        HeaderValue::from_static(if self.immutable && status.is_success() { "public, max-age=31536000, immutable" } else { "no-cache" })
    }
}

#[cfg(not(target_family = "wasm"))]
/// None for an unknown `/api` or `/mcp` path, which answers in JSON.
pub(crate) fn web_file(path: &str) -> Option<WebFile> {
    if path == "/api" || path.starts_with("/api/") || path.starts_with("/mcp/") {
        return None;
    }
    Some(WebFile { page: !path.rsplit('/').next().is_some_and(|last| last.contains('.')), immutable: path.starts_with("/assets/") })
}

#[cfg(test)]
mod tests {
    use axum::http::{Request, header};
    use tower::ServiceExt;

    use super::*;

    /// In local mode in the apps the whole app has the layer, and the files routes have it again.
    #[tokio::test]
    async fn each_app_page_is_allowed_once_where_the_layers_nest() {
        let dir = std::env::temp_dir().join(format!("nexttodo-cors-{}", uuid::Uuid::now_v7()));
        let state = AppState::new(Db::open_in_memory().unwrap(), Clock::system(), Files::new(dir));
        let router = app(state).layer(page_cors());
        for origin in ["https://localhost", "capacitor://localhost"] {
            let req =
                Request::get(format!("/api/v1/files/{}", uuid::Uuid::now_v7())).header(header::ORIGIN, origin).body(Body::empty()).unwrap();
            let res = router.clone().oneshot(req).await.unwrap();
            assert_eq!(res.headers().get_all(header::ACCESS_CONTROL_ALLOW_ORIGIN).iter().collect::<Vec<_>>(), [origin]);
        }
    }
}
