//! The server's settings, for everyone on it, which its administrator sets in the app (docs/api.md), and
//! what its environment set before they could be, taken once.

use std::sync::atomic::Ordering;

use axum::extract::State;
use nexttodo_core::tr;
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::AppState;
use crate::auth::Auth;
use crate::error::{ApiError, Json};

/// The server's settings, for everyone on it.
#[derive(Serialize, TS)]
#[ts(export)]
pub struct ServerSettings {
    /// Whether photos are made smaller before they are uploaded (docs/design/attachments.md).
    pub compress_images: bool,
    /// Whether AI may reach the network the server runs in, a model there such as Ollama (docs/ai.md).
    pub private_network: bool,
    /// Whether the server sends email reminders: its mailbox is set (docs/design/email.md#发信邮箱).
    pub mail: bool,
}

/// Those of the server's settings given, to be changed.
#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct SetServerSettings {
    #[serde(default)]
    #[ts(optional)]
    compress_images: Option<bool>,
    #[serde(default)]
    #[ts(optional)]
    private_network: Option<bool>,
}

fn settings(c: &Connection, mail: bool) -> rusqlite::Result<ServerSettings> {
    c.query_row("SELECT compress_images, private_network FROM server_settings", [], |r| {
        Ok(ServerSettings { compress_images: r.get(0)?, private_network: r.get(1)?, mail })
    })
}

pub async fn get_settings(State(st): State<AppState>, _: Auth) -> Result<Json<ServerSettings>, ApiError> {
    let mail = st.mails();
    st.db.call(move |c| Ok(settings(c, mail)?)).await.map(Json)
}

/// Changes those given: the administrator, or in local mode the one user.
pub async fn put_settings(
    State(st): State<AppState>,
    auth: Auth,
    Json(s): Json<SetServerSettings>,
) -> Result<Json<ServerSettings>, ApiError> {
    auth.require_device()?;
    if !auth.is_admin && st.local.is_none() {
        return Err(ApiError::forbidden(tr!("仅管理员可以改服务器的设置")));
    }
    let (mail, public_only) = (st.mails(), st.public_only.clone());
    st.db
        .call(move |c| {
            let set = "UPDATE server_settings SET compress_images = coalesce(?1, compress_images), private_network = coalesce(?2, private_network)";
            c.execute(set, params![s.compress_images, s.private_network])?;
            let set = settings(c, mail)?;
            // In the database's turn, so that AI goes by what was saved last.
            public_only.store(!set.private_network, Ordering::Relaxed);
            Ok(set)
        })
        .await
        .map(Json)
}

/// Whether AI may reach the network the server runs in.
pub fn private_network(c: &Connection) -> rusqlite::Result<bool> {
    c.query_row("SELECT private_network FROM server_settings", [], |r| r.get(0))
}

/// What the environment `var` gives set these before the app could (docs/deploy.md): the mailbox and
/// whether AI may reach the network the server runs in. Taken the first time only: after that they are
/// the app's to change, and the environment's are told to be ignored.
pub fn import(c: &Connection, var: impl Fn(&str) -> Option<String>) -> anyhow::Result<()> {
    // Compose passes an empty one for what `.env` has not.
    let var = |name: &str| var(name).filter(|v| !v.is_empty());
    let imported: bool = c.query_row("SELECT env_imported FROM server_settings", [], |r| r.get(0))?;
    if imported {
        let set = ["NEXTTODO_SMTP_HOST", "NEXTTODO_AI_PRIVATE_NETWORK"].into_iter().filter(|n| var(n).is_some()).collect::<Vec<_>>();
        if !set.is_empty() {
            tracing::info!(?set, "these are set in the app now; the environment's are ignored");
        }
        return Ok(());
    }
    #[cfg(feature = "mail")]
    let smtp = crate::mail::Smtp::from_env(var)?.map(|s| serde_json::to_string(&s)).transpose()?;
    #[cfg(not(feature = "mail"))]
    let smtp: Option<String> = None;
    // As clap took it: anything but a word for no.
    let private =
        var("NEXTTODO_AI_PRIVATE_NETWORK").is_some_and(|v| !["n", "no", "f", "false", "off", "0"].contains(&v.to_lowercase().as_str()));
    c.execute("UPDATE server_settings SET smtp = ?1, private_network = ?2, env_imported = 1", params![smtp, private])?;
    if smtp.is_some() || private {
        tracing::info!(
            mailbox = smtp.is_some(),
            private_network = private,
            "taken from the environment, to be changed in the app from now on"
        );
    }
    Ok(())
}

#[cfg(all(test, feature = "mail"))]
mod tests {
    use super::*;
    use crate::db::Db;

    fn env(vars: &'static [(&'static str, &'static str)]) -> impl Fn(&str) -> Option<String> {
        move |name| vars.iter().find(|(n, _)| *n == name).map(|(_, v)| (*v).to_owned())
    }

    #[test]
    fn the_environment_is_taken_the_first_time_only() {
        Db::open_in_memory().unwrap().hold(|c| {
            // As compose passes what `.env` has not.
            let unset = env(&[("NEXTTODO_SMTP_HOST", ""), ("NEXTTODO_AI_PRIVATE_NETWORK", "false")]);
            let set = env(&[
                ("NEXTTODO_SMTP_HOST", "smtp.example.com"),
                ("NEXTTODO_SMTP_USERNAME", "nt@example.com"),
                ("NEXTTODO_SMTP_PASSWORD", "secret"),
                ("NEXTTODO_AI_PRIVATE_NETWORK", "true"),
            ]);
            let other = Db::open_in_memory().unwrap();
            other.hold(|c| {
                import(c, unset).unwrap();
                import(c, &set).unwrap();
                assert!(crate::mail::kept(c).unwrap().is_none() && !private_network(c).unwrap(), "set afterwards, for the app");
            });

            import(c, &set).unwrap();
            let smtp = crate::mail::kept(c).unwrap().unwrap();
            assert_eq!((smtp.host.as_str(), smtp.port, smtp.password.as_str()), ("smtp.example.com", 465, "secret"));
            assert!(private_network(c).unwrap());
            // Changed in the app, then started again as before.
            c.execute("UPDATE server_settings SET smtp = NULL, private_network = 0", []).unwrap();
            import(c, &set).unwrap();
            assert!(crate::mail::kept(c).unwrap().is_none() && !private_network(c).unwrap());
        });
    }
}
