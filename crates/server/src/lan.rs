//! Local mode's port for other devices, on the desktop (docs/local/lan.md): plain HTTP on every
//! IPv4 interface, open to this computer, the local network and overlay networks alone.

use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

use axum::extract::Request;
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::IntoResponse;
use axum::{Extension, Router};
use hyper_util::rt::{TokioExecutor, TokioIo};
use hyper_util::server::conn::auto;
use hyper_util::service::TowerToHyperService;
use nexttodo_core::tr;
use tokio::net::TcpListener;
use tokio::sync::watch;
use tokio::task::{JoinHandle, JoinSet};
use tower_http::compression::CompressionLayer;

use crate::error::ApiError;
use crate::web_file;
use crate::ws::Closing;

/// Listening, until closed.
pub struct Lan {
    task: JoinHandle<()>,
    port: u16,
}

impl Lan {
    pub fn port(&self) -> u16 {
        self.port
    }

    /// Stops listening, the connections it took closing too; once done, the port is free again.
    pub async fn close(self) {
        self.task.abort();
        // Cancelled, which is what was asked.
        let _ = self.task.await;
    }
}

/// The web app's file at a path, `/index.html` say, and its media type.
pub type WebFiles = Arc<dyn Fn(&str) -> Option<(Vec<u8>, String)> + Send + Sync>;

/// Serves `router` at `port`, 0 for one the system picks, and to browsers the web app from `files`, compressed, as `with_web`
/// does from a directory.
pub async fn listen(port: u16, router: Router, files: WebFiles) -> std::io::Result<Lan> {
    let web = Router::new().fallback(move |req: Request| {
        let files = files.clone();
        async move {
            let path = req.uri().path();
            let Some(file) = web_file(path) else { return ApiError::not_found(tr!("接口不存在")).into_response() };
            match files(file.path(path)) {
                Some((bytes, media_type)) => {
                    let media_type = HeaderValue::try_from(media_type).expect("a media type is ASCII");
                    ([(header::CONTENT_TYPE, media_type), (header::CACHE_CONTROL, file.cache(StatusCode::OK))], bytes).into_response()
                }
                None => StatusCode::NOT_FOUND.into_response(),
            }
        }
    });
    // Sync connections are handed off as they upgrade, out of `connections`: they end as `open` goes.
    let (open, closing) = watch::channel(());
    let web = web.layer(axum::middleware::from_fn(crate::in_language)).layer(CompressionLayer::new());
    let router = router.fallback_service(web).layer(Extension(Closing(closing)));
    let listener = TcpListener::bind((Ipv4Addr::UNSPECIFIED, port)).await?;
    let port = listener.local_addr()?.port();
    let task = crate::spawn(async move {
        let _open = open;
        // Aborted with this task.
        let mut connections = JoinSet::new();
        loop {
            let tcp = match listener.accept().await {
                Ok((tcp, from)) if private(from) => tcp,
                Ok(_) => continue,
                // Out of file descriptors say: wait for some to be let go of.
                Err(e) => {
                    tracing::error!("lan port: accepting failed: {e}");
                    tokio::time::sleep(Duration::from_secs(1)).await;
                    continue;
                }
            };
            let router = router.clone();
            connections.spawn(async move {
                // A device that goes away is no error of ours.
                let _ = auto::Builder::new(TokioExecutor::new())
                    .serve_connection_with_upgrades(TokioIo::new(tcp), TowerToHyperService::new(router))
                    .await;
            });
            // Those done, let go of.
            while connections.try_join_next().is_some() {}
        }
    });
    Ok(Lan { task, port })
}

/// Whether a connection is from this computer, the local network or an overlay network such as
/// Tailscale's (100.64.0.0/10).
fn private(from: SocketAddr) -> bool {
    match from {
        SocketAddr::V4(a) => a.ip().is_loopback() || reachable(*a.ip()),
        SocketAddr::V6(_) => false,
    }
}

/// Whether another device may connect from `ip`: on the local network or an overlay network.
pub fn reachable(ip: Ipv4Addr) -> bool {
    ip.is_private() || ip.is_link_local() || overlay(ip)
}

/// Whether `ip` is in the range overlay networks such as Tailscale's take theirs from, 100.64.0.0/10.
pub fn overlay(ip: Ipv4Addr) -> bool {
    ip.octets()[0] == 100 && ip.octets()[1] & 0xc0 == 64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_this_computer_the_local_network_and_overlay_networks_connect() {
        let from = |ip: &str| private(SocketAddr::new(ip.parse().unwrap(), 50000));
        for ip in ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.5", "169.254.3.4", "100.64.0.1", "100.127.255.255"] {
            assert!(from(ip), "{ip}");
        }
        for ip in ["8.8.8.8", "172.32.0.1", "100.63.255.255", "100.128.0.1", "192.169.0.1", "203.0.113.9"] {
            assert!(!from(ip), "{ip}");
        }
    }
}
