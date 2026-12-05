//! Letting other devices connect to local mode's server (docs/local/lan.md): the switch and the port,
//! kept in the data directory, the addresses to type in, and codes to pair with, as a QR code too.

use std::sync::Arc;

use nexttodo_core::tr;
use nexttodo_server::error::for_user;
use nexttodo_server::lan::{self, Lan};
use qrcode::{Color, QrCode};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use crate::local::{Running, Server, dir};

const SETTINGS: &str = "lan.json";

#[derive(Clone, Copy, Serialize, Deserialize)]
struct Settings {
    on: bool,
    port: u16,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { on: false, port: 7878 }
    }
}

fn settings(app: &AppHandle) -> Result<Settings, String> {
    match std::fs::read(dir(app)?.join(SETTINGS)) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| for_user(&tr!("读取连接的设置"), &e)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Settings::default()),
        Err(e) => Err(for_user(&tr!("读取连接的设置"), &e)),
    }
}

/// The port open; or why it isn't, when it should be.
#[derive(Default)]
pub struct Open {
    lan: Option<Lan>,
    problem: Option<String>,
}

/// Opens the port, or closes it, as the settings say, the server running; whether another program has
/// the port.
pub async fn apply(app: &AppHandle, running: &mut Running) -> bool {
    // First let go of the port, which may be the same one.
    if let Some(lan) = running.lan.lan.take() {
        lan.close().await;
    }
    let Some(local) = &running.local else { return false };
    let settings = match settings(app) {
        Ok(settings) if settings.on => settings,
        Ok(_) => {
            running.lan.problem = None;
            return false;
        }
        Err(e) => {
            running.lan.problem = Some(e);
            return false;
        }
    };
    let resolver = app.asset_resolver();
    // For a file it doesn't have, the resolver gives index.html. Not told by the media type: it says
    // text/html for those it doesn't know, the web app's manifest say.
    let index = resolver.get("/index.html".into()).map(|a| a.bytes);
    let files = Arc::new(move |path: &str| {
        resolver.get(path.to_owned()).filter(|a| path == "/index.html" || Some(&a.bytes) != index.as_ref()).map(|a| (a.bytes, a.mime_type))
    });
    let opened = local.open_lan(settings.port, files).await;
    let taken = opened.as_ref().is_err_and(|e| e.kind() == std::io::ErrorKind::AddrInUse);
    running.lan.problem = match opened {
        Ok(lan) => {
            running.lan.lan = Some(lan);
            None
        }
        Err(_) if taken => Some(tr!("端口 {{port}} 已被占用，请换一个", port = settings.port)),
        Err(e) => Some(for_user(&tr!("打开端口"), &e)),
    };
    taken
}

/// The addresses other devices reach this computer at, through `port`: on the networks with a router,
/// the one the system goes out by first, then on overlay networks. Not on virtual machines' networks
/// and the like, which have no router and no other device.
fn addresses(port: u16) -> Vec<String> {
    let mut ips: Vec<_> = netdev::get_interfaces()
        .into_iter()
        .filter(|i| i.is_up())
        .flat_map(|i| {
            let (routed, default) = (i.gateway.is_some(), i.default);
            i.ipv4.into_iter().map(move |net| (net.addr(), routed, default))
        })
        .filter(|&(ip, routed, _)| lan::reachable(ip) && (routed || lan::overlay(ip)))
        .collect();
    ips.sort_by_key(|&(ip, routed, default)| (!default, !routed, ip));
    ips.into_iter().map(|(ip, ..)| format!("http://{ip}:{port}")).collect()
}

#[derive(Serialize)]
pub struct LanState {
    on: bool,
    port: u16,
    /// Where it is open; none while it isn't.
    addresses: Vec<String>,
    problem: Option<String>,
}

fn state(app: &AppHandle, running: &Running) -> Result<LanState, String> {
    let settings = settings(app)?;
    let addresses = running.lan.lan.as_ref().map(|lan| addresses(lan.port())).unwrap_or_default();
    Ok(LanState { on: settings.on, port: settings.port, addresses, problem: running.lan.problem.clone() })
}

#[tauri::command]
pub async fn lan(app: AppHandle, server: State<'_, Server>) -> Result<LanState, String> {
    state(&app, &*server.0.lock().await)
}

fn save(app: &AppHandle, settings: Settings) -> Result<(), String> {
    let bytes = serde_json::to_vec(&settings).expect("settings serialize");
    std::fs::write(dir(app)?.join(SETTINGS), bytes).map_err(|e| for_user(&tr!("保存连接的设置"), &e))
}

/// How many ports after the one set are tried, it taken as the switch is turned on.
const TRIED: u16 = 20;

/// Turns it on or off at the port set: the page's may be older, from before the port was moved.
#[tauri::command]
pub async fn switch_lan(app: AppHandle, server: State<'_, Server>, on: bool) -> Result<LanState, String> {
    let mut running = server.0.lock().await;
    let Settings { on: was, port } = settings(&app)?;
    if on != was {
        // Turned on, the port another program's: the next free one, kept, which the page tells. Not as
        // the app starts, which would leave behind the devices paired at it, nor for one typed in.
        let last = if on { port.saturating_add(TRIED) } else { port };
        for port in port..=last {
            save(&app, Settings { on, port })?;
            if !apply(&app, &mut running).await {
                break;
            }
        }
    }
    state(&app, &running)
}

#[tauri::command]
pub async fn set_lan_port(app: AppHandle, server: State<'_, Server>, port: u16) -> Result<LanState, String> {
    if port == 0 {
        return Err(tr!("端口须在 1–65535 之间"));
    }
    let mut running = server.0.lock().await;
    let on = settings(&app)?.on;
    save(&app, Settings { on, port })?;
    apply(&app, &mut running).await;
    state(&app, &running)
}

/// A code to pair a device with, until when it lasts, and the link to it with this computer's
/// addresses as a QR code: rows of its modules, `1` dark; and those addresses, to type in.
#[derive(Serialize)]
pub struct Pairing {
    code: String,
    until: i64,
    qr: Vec<String>,
    addresses: Vec<String>,
}

/// At most so many addresses go in the QR code, which stays easy to scan.
const IN_QR: usize = 4;

#[tauri::command]
pub async fn pairing_code(server: State<'_, Server>) -> Result<Pairing, String> {
    let running = server.0.lock().await;
    let (Some(local), Some(lan)) = (&running.local, &running.lan.lan) else {
        return Err(tr!("请先打开“让其他设备连接”"));
    };
    let addresses = addresses(lan.port());
    if addresses.is_empty() {
        return Err(tr!("生成配对码失败：未连接网络"));
    }
    let (code, until) = local.pairing_code();
    let servers: String = addresses.iter().take(IN_QR).map(|a| format!("&server={a}")).collect();
    let qr = QrCode::new(format!("nexttodo://connect?code={code}{servers}")).expect("a short link fits a QR code");
    let modules = qr.to_colors();
    let qr = modules.chunks(qr.width()).map(|row| row.iter().map(|c| if *c == Color::Dark { '1' } else { '0' }).collect()).collect();
    Ok(Pairing { code, until, qr, addresses })
}
