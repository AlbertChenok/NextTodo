use std::fs::{File, OpenOptions, TryLockError};
use std::io::{IsTerminal, Write};
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use clap::{Parser, Subcommand};

use nexttodo_core::{i18n, tr};
use nexttodo_server::ai::{Ai, llm::Http, secret::SecretKey};
use nexttodo_server::files::{self, Files};
use nexttodo_server::mail::{self, Mail};
use nexttodo_server::upgrade::{self, Upgrade};
use nexttodo_server::{AppState, Clock, Db, accounts, app, auth, db, settings, start, with_web};
use tracing_subscriber::EnvFilter;

/// The release's version, as `deploy/build.sh` builds it; the crate's for a development build.
const VERSION: &str = match option_env!("NEXTTODO_VERSION") {
    Some(v) => v,
    None => env!("CARGO_PKG_VERSION"),
};

/// The arguments stay as they are: a version downloaded from the settings is run with the ones the
/// version before it was given (docs/deploy.md#在设置里升级).
#[derive(Parser)]
#[command(version = VERSION, about = "NextTodo server")]
struct Cli {
    /// Directory holding the database
    #[arg(long, env = "NEXTTODO_DATA", default_value = "data")]
    data: PathBuf,
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Serve the API, and the web app when given its files
    Serve {
        #[arg(long, env = "NEXTTODO_LISTEN", default_value = "127.0.0.1:8080")]
        listen: SocketAddr,
        /// Directory with the built web app (`apps/web/dist`)
        #[arg(long, env = "NEXTTODO_WEB")]
        web: Option<PathBuf>,
    },
    /// Replace the database with a snapshot, the server stopped; the data replaced is kept beside it
    Restore { snapshot: PathBuf },
    /// Create an administrator account; asks for the password, or reads it from stdin
    CreateAdmin {
        username: String,
        #[arg(long)]
        display_name: Option<String>,
    },
    /// Set the password of a user who has forgotten it, signing out their devices; asks for it, or
    /// reads it from stdin
    ResetPassword { username: String },
    /// List every account: username, display name, whether an administrator, when registered and last used
    Users,
    /// Delete an account with all that is theirs, once its username is entered again
    DeleteUser { username: String },
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")))
        // no colour codes in container logs
        .with_ansi(std::io::stdout().is_terminal())
        .init();
    i18n::speak(i18n::system());
    let cli = Cli::parse();
    std::fs::create_dir_all(&cli.data)?;
    // From the environment alone, not an argument, which anyone on the machine could read.
    // Compose passes an empty one when `.env` has none.
    let secret = std::env::var("NEXTTODO_SECRET_KEY").ok().filter(|s| !s.is_empty()).map(|s| SecretKey::from_base64(&s)).transpose()?;
    let db = cli.data.join("nexttodo.db");
    let own = upgrade::own();
    let installed = own.map(|v| upgrade::installed(&cli.data, v)).transpose()?.flatten();
    // The image's server, after an upgrade from the settings, hands over to the version downloaded,
    // whatever the command; first going back from a switch that did not start.
    #[cfg(unix)]
    if let Some(own) = own
        && installed.is_none()
    {
        if upgrade::interrupted(&cli.data)? {
            let _alone = lock(&cli.data, true)?;
            upgrade::recover(&cli.data, &db)?;
        }
        upgrade::hand_over(&cli.data, own, matches!(cli.command, Command::Serve { .. }))?;
    }
    match cli.command {
        Command::Serve { listen, web } => {
            let _lock = lock(&cli.data, false)?;
            // As the settings have it, read once the database is open.
            let public_only = Arc::new(AtomicBool::new(true));
            let ai = Ai::new(secret, Arc::new(Http { public_only: public_only.clone() }));
            let (started, ()) = start::start(&db, cli.data.join("snapshots"), listen, ai, None, |_| Ok(())).await?;
            let web = match (&installed, own) {
                // Listening: the switch to it is done.
                (Some(dir), Some(own)) => {
                    upgrade::confirm(&cli.data, own)?;
                    Some(dir.join("web"))
                }
                _ => web,
            };
            let upgrade = own
                .map(|own| Upgrade::new(cli.data.clone(), own, upgrade::Source::of(std::env::var("NEXTTODO_IMAGE").ok().as_deref())))
                .transpose()?
                .map(Arc::new);
            #[cfg(unix)]
            let database = started.state.db.clone();
            let state = match &upgrade {
                Some(u) => started.state.clone().with_upgrade(u.clone()),
                None => started.state.clone(),
            };
            // What the environment set before the app could, taken once (docs/deploy.md).
            state.db.call(|c| Ok(settings::import(c, |name| std::env::var(name).ok()))).await??;
            let (private, smtp) = state.db.call(|c| Ok((settings::private_network(c)?, mail::kept(c)?))).await?;
            public_only.store(!private, Ordering::Relaxed);
            let dir = std::env::var_os("NEXTTODO_MAIL_DIR").filter(|d| !d.is_empty()).map(PathBuf::from);
            let state = state.with_mail(Mail::new(smtp, dir)?).with_public_only(public_only);
            let state = if state.db.call(|c| Ok(auth::no_account(c)?)).await? {
                let code = auth::setup_code();
                tracing::info!("no account yet: create the administrator in the web app or the app with setup code {code}");
                state.with_setup(code)
            } else {
                state
            };
            let mails = state.mails();
            nexttodo_server::spawn(mail::run(state.clone()));
            let router = match &web {
                Some(dir) => with_web(app(state), dir),
                None => app(state),
            };
            tracing::info!(%listen, version = VERSION, mails, "listening");
            let stop = ready(upgrade.clone());
            let serving = started.serve(router).with_graceful_shutdown(async {
                tokio::select! {
                    () = shutdown() => {}
                    () = stop => {}
                }
            });
            tokio::select! {
                served = serving.into_future() => served?,
                () = async {
                    ready(upgrade.clone()).await;
                    tokio::time::sleep(upgrade::GRACE).await;
                } => {}
            }
            #[cfg(unix)]
            if let Some(to) = upgrade.as_ref().and_then(|u| u.downloaded()) {
                // Ends here, the connection held: a change waiting for it, committed after the copy,
                // would be undone by going back.
                database.hold(|c| {
                    tracing::error!("switching to {to} failed: {:#}", upgrade::switch(c, &cli.data, to));
                    std::process::exit(1)
                });
            }
            Ok(())
        }
        Command::Restore { snapshot } => {
            let _lock = lock(&cli.data, true)?;
            match db::restore(&db, &snapshot, Clock::system().now())? {
                Some(kept) => println!("{}", tr!("已恢复，被替换的数据在 {{path}}", path = kept.display())),
                None => println!("{}", tr!("已恢复")),
            }
            Ok(())
        }
        Command::CreateAdmin { username, display_name } => {
            let _lock = lock(&cli.data, false)?;
            let state = AppState::new(Db::open(&db)?, Clock::system(), Files::new(cli.data.join(files::DIR)));
            let password = read_password()?;
            let display_name = display_name.unwrap_or_else(|| username.clone());
            auth::create_admin(&state, username, display_name, password).await?;
            println!("{}", tr!("已创建管理员"));
            Ok(())
        }
        Command::ResetPassword { username } => {
            let _lock = lock(&cli.data, false)?;
            let state = AppState::new(Db::open(&db)?, Clock::system(), Files::new(cli.data.join(files::DIR)));
            // Asked for once the user is found, not after typing it twice for a misspelt name.
            let user = auth::user_named(&state, username).await?;
            auth::reset_password(&state, user, read_password()?).await?;
            println!("{}", tr!("已重设密码，这个账号已登录的设备要重新登录"));
            Ok(())
        }
        Command::Users => {
            let _lock = lock(&cli.data, false)?;
            let state = AppState::new(Db::open(&db)?, Clock::system(), Files::new(cli.data.join(files::DIR)));
            let now = state.clock.now();
            for a in state.db.call(|c| Ok(accounts::accounts(c)?)).await? {
                println!("{}", accounts::describe(&a, now));
            }
            Ok(())
        }
        Command::DeleteUser { username } => {
            let _lock = lock(&cli.data, false)?;
            let state = AppState::new(Db::open(&db)?, Clock::system(), Files::new(cli.data.join(files::DIR)));
            let user = auth::user_named(&state, username.clone()).await?;
            print!(
                "{}",
                tr!(
                    "将删除账号 {{username}}，连同事项、文件夹、附件和共享给别人的文件夹，不能撤销。确认请再输入一次用户名：",
                    username = username
                )
            );
            std::io::stdout().flush()?;
            let mut again = String::new();
            if std::io::stdin().read_line(&mut again)? == 0 {
                anyhow::bail!(tr!("未读到用户名：在终端里用 docker exec 运行时须加 -it"));
            }
            if again.trim() != username {
                anyhow::bail!(tr!("用户名不一致，没有删除"));
            }
            let now = state.clock.now();
            state.db.call(move |c| accounts::delete(c, &user, now).map(drop)).await?;
            println!("{}", tr!("已删除账号 {{username}}", username = username));
            Ok(())
        }
    }
}

/// The data directory's lock, held until the process ends: shared by the commands that use the
/// database, and taken `alone` by `restore`, which never replaces it under them.
fn lock(data: &Path, alone: bool) -> anyhow::Result<File> {
    let file = OpenOptions::new().create(true).truncate(false).write(true).open(data.join("lock"))?;
    match if alone { file.try_lock() } else { file.try_lock_shared() } {
        Ok(()) => Ok(file),
        Err(TryLockError::WouldBlock) if alone => anyhow::bail!(tr!("服务端还在运行，先停掉它")),
        Err(TryLockError::WouldBlock) => anyhow::bail!(tr!("正在恢复数据库")),
        Err(TryLockError::Error(e)) => Err(e.into()),
    }
}

/// Asks twice on a terminal; reads one line when the password is piped in (scripts, `docker exec -i`).
fn read_password() -> anyhow::Result<String> {
    if !std::io::stdin().is_terminal() {
        let mut line = String::new();
        if std::io::stdin().read_line(&mut line)? == 0 {
            anyhow::bail!(tr!("未读到密码：在终端里用 docker exec 运行时须加 -it"));
        }
        return Ok(line.trim_end_matches(['\r', '\n']).to_owned());
    }
    let password = rpassword::prompt_password(tr!("密码："))?;
    if rpassword::prompt_password(tr!("再输一次："))? != password {
        anyhow::bail!(tr!("两次输入的密码不一样"));
    }
    Ok(password)
}

/// Once `upgrade` has downloaded a version to switch to; never without one.
async fn ready(upgrade: Option<Arc<Upgrade>>) {
    match upgrade {
        Some(u) => {
            u.ready().await;
        }
        None => std::future::pending().await,
    }
}

/// Ctrl-C, or the SIGTERM a container gets when it stops; the server runs on Linux, and builds
/// elsewhere for the tests of local mode, which runs in the Windows app.
async fn shutdown() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        let mut term = signal(SignalKind::terminate()).expect("install SIGTERM handler");
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {}
            _ = term.recv() => {}
        }
    }
    #[cfg(not(unix))]
    tokio::signal::ctrl_c().await.expect("listen for Ctrl-C");
}
