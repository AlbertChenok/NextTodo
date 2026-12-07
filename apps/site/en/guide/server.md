# Deploy a server

To sync several devices in real time, the web version in a browser included, or share folders with others, you need a server of your own; to use it in one browser only, no server is needed, see [Web](./install#web). The server and the web version come in one Docker image: deploy it once, and the web, Android, iOS, macOS, Windows and Linux apps can all connect.

If you'd rather not deploy a server, the apps can work on their own device, syncing between devices through a cloud drive; see [Use on this device](./local).

## What you need

- **A Linux server**: a cloud server (VPS), a NAS at home or a small PC, amd64 or arm64. NextTodo uses little, so it needn't be powerful.
- **Docker**: install Docker Engine as [Docker's docs](https://docs.docker.com/engine/install/) show; it comes with Docker Compose. On a NAS it's usually called Container Manager or "Containers".
- **A trusted HTTPS certificate**: HTTPS encrypts the passwords and data between the apps and the server, and is best had when reaching it over the internet. The certificate must be one phones and browsers trust by default, like those Let's Encrypt issues; phones don't accept self-signed certificates, and addresses using them can't be connected to. Certificates are usually issued for a domain:
  - For a server on the internet: add an A record at your domain registrar, pointing the domain (like `todo.example.com`) at the server's public IP. Serving websites by domain from a server in mainland China needs ICP filing first.
  - Without a domain, or while it can't be used yet (still being filed, say): use the server's public IP directly; Let's Encrypt issues certificates for public IPs too, see [IP address only](#ip).
  - Only on your home network: you can do without a certificate and [use plain HTTP](#http), skipping the reverse proxy and open ports below. For HTTPS there too, you need a domain and a trusted certificate as well, issued with DNS validation for example, then point the domain at this machine in your router or local DNS.
- **A reverse proxy**: it handles HTTPS and passes requests on to NextTodo. Caddy, Nginx, OpenResty, a website in 1Panel or BT Panel, or a NAS's own reverse proxy all work; if the server has one already, use it. What it needs is in [step 2](#proxy).
- **Open ports**: open the reverse proxy's port, usually 443, in the firewall (and the security group on cloud servers); getting certificates automatically with HTTP validation (Caddy's default) needs 80 open too.

The commands below all run in the server's terminal (sign in to it over SSH).

## 1. Start NextTodo {#start}

```sh
mkdir nexttodo && cd nexttodo
curl -fsSLO https://raw.githubusercontent.com/JunieXD/NextTodo/main/deploy/compose.yaml
mkdir data && sudo chown 65534:65534 data
docker compose up -d
```

These lines make a folder, download the config file, make the `data` folder for the data (NextTodo runs as user 65534 in the container, so the folder must be its), and start NextTodo. The database and the daily snapshots are all in `data`.

If pulling the image in the last step is very slow or times out, the server most likely can't reach GHCR (`ghcr.io`), where the image is; this is common in mainland China. You can pull from a GHCR mirror in China instead:

1. Press Ctrl+C to stop.
2. Open the `.env` file in the `nexttodo` folder (or make one, by running `nano .env` say), add the line below on a line of its own, and save:

   ```sh
   NEXTTODO_IMAGE=ghcr.nju.edu.cn/juniexd/nexttodo:latest
   ```

3. Run `docker compose up -d` again.

A few more points:

- If `.env` has `NEXTTODO_IMAGE` already (to pin a version, say), don't add another line: just change the domain in the image address to `ghcr.nju.edu.cn`, keeping the image name and the version after the colon.
- This is Nanjing University's mirror; when it can't pull, switch to `ghcr.1ms.run`, 1ms's mirror. Mirrors are run by third parties and may stop working.
- If the server can use a proxy, you can also [give Docker a proxy](https://docs.docker.com/engine/daemon/proxy/) and pull from `ghcr.io` directly. Then `.env` needs no such line; if it has one, change the domain back to `ghcr.io`.
- A mirror's `latest` may take a while to become the new version. If [upgrading with a command](#upgrade-with-a-command) still pulls the old version, change `latest` at the end of the line to the new version number. That pins this version, so every upgrade then means changing the number.
- The image is on Docker Hub too (`juniexd/nexttodo`), so what speeds up Docker Hub works for it:
  - With `registry-mirrors` set in Docker's settings, write `NEXTTODO_IMAGE=juniexd/nexttodo:latest` on that line. `registry-mirrors` does nothing for `ghcr.io` addresses.
  - With a Docker Hub mirror like `docker.1ms.run`, write `NEXTTODO_IMAGE=docker.1ms.run/juniexd/nexttodo:latest`.
  - Docker Hub only has the versions since the image started going there; if you pinned an earlier version, stay with GHCR or its mirror.

### Deploying in a NAS's Docker app {#nas-gui}

Searching a NAS's Docker app for `juniexd/nexttodo` finds NextTodo's image; searching for just `nexttodo` mostly finds other people's projects of the same name. Deploy with the NAS's Compose feature ("Project" in Synology's Container Manager, "Compose" on ZSpace, fnOS and others), whose configuration holds the port, the data folder and the other settings:

1. Make a folder on the NAS, `docker/nexttodo` say, and a `data` folder inside it.
2. Create a project in that folder and paste the whole of [compose.yaml](https://raw.githubusercontent.com/JunieXD/NextTodo/main/deploy/compose.yaml) as its content.

   If pulling is very slow, replace `ghcr.io/juniexd/nexttodo:latest` on both the `image:` and the `NEXTTODO_IMAGE:` lines with `juniexd/nexttodo:latest` (pulled from Docker Hub, sped up if the NAS has an accelerator set), or a mirror's address above, like `ghcr.nju.edu.cn/juniexd/nexttodo:latest`; upgrading in the settings then downloads from there too.
3. Used only on your home network without a reverse proxy, delete `127.0.0.1:` at the start of the `ports` line, then open it as in [Plain HTTP](#http).
4. If the container keeps restarting with `Permission denied` in its log, it can't write to the `data` folder: in the NAS's file manager give everyone (Everyone) read and write access to it, then restart the project.

Then find the setup code in the container's log, see [step 3](#account).

To check it's running:

```sh
curl http://127.0.0.1:8080/api/v1/me
```

A reply starting `{"code":"unauthenticated"` means NextTodo has started, just without anyone signed in.

By default NextTodo runs only inside this machine, on `127.0.0.1:8080`, out of reach from outside; a reverse proxy on the same machine passes requests on to it:

- **Another port**: when 8080 is taken, add `NEXTTODO_PORT=8790` on a line of its own in the `.env` file in the `nexttodo` folder (make one if there's none), and run `docker compose up -d`. Use the new port wherever 8080 appears below.
- **The reverse proxy can't reach `127.0.0.1`**: when the reverse proxy is on another machine, or runs in a Docker container itself (not on the host network), its `127.0.0.1` isn't this machine. Then change the `127.0.0.1` at the start of the `ports` line in `compose.yaml` to an address the reverse proxy can reach (like this machine's LAN IP), and run `docker compose up -d`. This port is unencrypted HTTP: don't open it to the internet.

## 2. Set up the reverse proxy and HTTPS {#proxy}

If you use it only on your local network without a certificate, skip this step and see [Plain HTTP](#http).

Whatever the reverse proxy, NextTodo needs only these:

| Requirement | Details |
|---|---|
| Served over HTTPS with a trusted certificate | Opening `https://your-domain` (or IP) in a browser shows no certificate warning in the address bar |
| The whole site forwarded to `http://127.0.0.1:8080` | It needs a domain, subdomain or IP of its own, not a path (like `example.com/todo`) |
| WebSocket support | Devices sync in real time through the WebSocket at `/api/v1/sync`. NextTodo sends a heartbeat every 30 seconds, so the reverse proxy's idle timeout can't be shorter than 30 seconds (Nginx's default 60 seconds is enough) |
| The original `Host` passed on | Or `X-Forwarded-Host` set. The web version's sync connection uses it to confirm it's the same site |
| Request bodies up to 30 MB | Attachments are up to 20 MB, about 27 MB when agents upload them as base64. Nginx accepts only 1 MB by default, so set `client_max_body_size` as below; Caddy has no limit by default |

Here are the usual setups; put in your own domain.

### Caddy

Caddy gets and renews certificates by itself, and meets the requirements above by default. Install it as [Caddy's docs](https://caddyserver.com/docs/install) show, then add this to `/etc/caddy/Caddyfile`:

```
todo.example.com {
	reverse_proxy 127.0.0.1:8080
}
```

Run `sudo systemctl reload caddy` for it to take effect.

### Nginx or OpenResty

OpenResty is based on Nginx and set up the same way. Get the certificate with a tool like certbot, or use one you have:

```nginx
server {
    listen 443 ssl;
    server_name todo.example.com;
    ssl_certificate     /path/to/fullchain.pem;
    ssl_certificate_key /path/to/privkey.pem;

    # Attachments are up to 20 MB; Nginx accepts only 1 MB request bodies by default
    client_max_body_size 30m;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
```

`client_max_body_size` lets attachments upload (up to 20 MB, while Nginx accepts only 1 MB by default), `proxy_set_header Host` passes on the original `Host`, and the last three lines turn on WebSocket. Then run `sudo nginx -s reload` (`sudo openresty -s reload` for OpenResty).

### Panels' and NAS's own reverse proxies

Panels like 1Panel, BT Panel and Synology usually have a "Reverse proxy" or "Website" feature. Make a new one and fill it in as the table above says:

- `http://127.0.0.1:8080` for the target (backend) address.
- WebSocket support on. Some panels have no WebSocket switch: add the same `Upgrade` and `Connection` lines as in the Nginx setup above to the custom config.
- The upload size limit raised above 30 MB (`client_max_body_size` in Nginx-based panels), or larger attachments won't upload.
- A certificate issued or uploaded.

Where to set these is in the panel's own docs.

### IP address only {#ip}

Without a domain to use, you can get a Let's Encrypt certificate for the server's public IP. These certificates last only about 6 days and need renewing automatically, which Caddy (2.11 or later) makes easiest. Write the Caddyfile as:

```
{
	default_sni 203.0.113.10
}

203.0.113.10 {
	tls {
		issuer acme {
			profile shortlived
		}
	}
	reverse_proxy 127.0.0.1:8080
}
```

- Change both `203.0.113.10` to the server's public IP. Only public IPs work; local addresses like `192.168.x.x` can't get one. If the public IP changes, change the config.
- `profile shortlived` asks for the short-lived certificates IP certificates need. Caddy renews them before they expire; just keep it running.
- `default_sni` can't be left out: reaching it by IP, apps and browsers don't tell the server which name they want, and on cloud servers the address Caddy sees as its own is often an internal IP. Without this line it doesn't know which certificate to use, and connections fail even though the certificate was issued.
- Let's Encrypt validates by connecting to the server's port 80 or 443 by IP from outside, so open both in the firewall and security group.
- In the app, write this IP as the server address, like `203.0.113.10`.

Other tools work too, as long as they support Let's Encrypt's `shortlived` profile, renew automatically every few days, and have the reverse proxy load the new certificate after renewing, like certbot's `--ip-address` from 5.3 on.

### Plain HTTP {#http}

Used only on your home network, or in a mesh network like Tailscale or ZeroTier, NextTodo can go without a certificate or reverse proxy, reached over plain HTTP:

1. Change the `127.0.0.1` at the start of the `ports` line in `compose.yaml` to this machine's LAN IP (its IP in the mesh network, for Tailscale and the like), like `- "192.168.1.10:${NEXTTODO_PORT:-8080}:8080"`, and run `docker compose up -d`.

   Then only devices on that network can connect; best give this machine a fixed IP in your router. Don't remove the IP altogether: it would then listen on every network interface, and if the machine has a public address, the internet could reach this unencrypted port too.
2. Open `http://` with this machine's LAN IP and port in a browser, like `http://192.168.1.10:8080`. In the app, `192.168.1.10:8080` is enough as the server address: local addresses without a scheme connect over `http://`.

::: warning HTTP isn't encrypted
People on the same network can see your password and tasks, and tamper with them. Use it only on networks you trust.

Over the internet, HTTPS is best. If it must be HTTP, write no IP at the start of the `ports` line in step 1 (`- "${NEXTTODO_PORT:-8080}:8080"`), open the port in the cloud server's security group too, and write `http://` in the app's server address (like `http://203.0.113.10:8080`).
:::

Opened over HTTP, the web version can't be reloaded while offline (pages already open work offline as usual), and can't copy images.

### Check

Open NextTodo's address in a browser: seeing its sign-in page means it worked.

- With a domain, open `https://todo.example.com`; with an IP only, `https://` with the IP. The address bar must show no certificate warning too.
- For [plain HTTP](#http), open `http://` with the IP and port.

Whether WebSocket works shows only after signing in, in the next step; see [Troubleshooting](#troubleshooting).

## 3. Create the admin and sign in {#account}

On the first start there are no accounts yet, and NextTodo writes an 8-character setup code in its log. Back in the `nexttodo` folder, look it up:

```sh
docker compose logs nexttodo | grep "setup code"
```

The last part is the setup code, like `K7MX3PQA`. Deployed with Portainer or a NAS's container screen, without a `nexttodo` folder, look for `setup code` in the container's "Logs". The server makes a new one each time it restarts: the latest is the one that counts.

Open NextTodo's address in a browser, and the sign-in page becomes "Create admin": fill in the setup code, a username (letters, digits and underscores), a display name and a password, and click "Create and sign in". The app works too: tap "Connect to a server", fill in the server address, username and password, tap "Sign in", and it switches to this page; then fill in the setup code and display name. Once the admin exists, the setup code no longer works.

<img src="../../../../docs/images/en/guide-setup.webp" width="270" alt="The sign-in page says the server has no accounts yet and to create the admin first; below are the server address, setup code, username, display name and password, then Create and sign in">

You can also create it on the server with a command; `admin` below is the username, then enter the password twice as asked:

```sh
docker compose exec nexttodo /nexttodo-server create-admin admin
```

Without a `nexttodo` folder, use `docker exec -it` with the container's name instead (see it with `docker ps`, like `nexttodo-nexttodo-1`). `-it` is a must: without it, the password can't be entered. The commands in [Manage accounts](#accounts) below run the same way.

```sh
docker exec -it nexttodo-nexttodo-1 /nexttodo-server create-admin admin
```

From then on, tap "Connect to a server" in the app, write the address you opened in the browser as the server address (like `todo.example.com`), and sign in with your username and password. With [plain HTTP](#http), local addresses can leave out `http://`; public ones must have it. Opening this address in a browser gives the web version.

When someone forgets their password (the admin included), see [Manage accounts](#accounts).

## 4. Invite others {#invite}

Each person has an account, with data of their own; to work on things together, [share folders](./share). The admin clicks "Create invite code" in the "Invites" group of "Settings → Server", and the invite link is copied: send it to them. They open the link, or choose "Register with invite code" on the sign-in page and enter the code, to register. Each invite code registers one account only.

## 5. Manage accounts {#accounts}

The admin sees every account in the "Users" group of "Settings → Server". Click "…" on the right of someone's row:

<img src="../../../../docs/images/en/guide-accounts.webp" width="270" alt="Settings → Server, with demo (me) and Alice in the Users group; the … on the right of Alice opens Reset password and Delete account">

- **Reset password**: when someone forgets their password, give them a new one and tell them. Their signed-in devices must all sign in again with it.
- **Delete account**: the account's tasks, folders and attachments are deleted, along with the folders it shared with others; this can't be undone. Tasks it added in folders others shared with it stay.

Your own password is changed in "Settings → Account".

You can also use commands in the `nexttodo` folder, with the person's username in place of `bob`:

```sh
# List every account
docker compose exec nexttodo /nexttodo-server users
# Reset the password, entering the new one twice as asked; also for the admin's own forgotten password
docker compose exec nexttodo /nexttodo-server reset-password bob
# Delete the account, entering the username once more to confirm
docker compose exec nexttodo /nexttodo-server delete-user bob
```

If these commands aren't recognized, the image is still the old one (upgraded in the settings): first pull the new image as in [Upgrade with a command](#upgrade-with-a-command).

## 6. Let the server run AI {#ai}

[AI](./ai) setups are kept only on each device by default, which must be online while AI works. For the server to run AI itself, letting devices go offline once they've sent requests, give the server an encryption key:

1. In the `nexttodo` folder, run the command below to make a key and write it into the `.env` file:

   ```sh
   printf '\nNEXTTODO_SECRET_KEY=%s\n' "$(openssl rand -base64 32)" >> .env
   ```

   Deployed with Docker Desktop on Windows, run this in PowerShell:

   ```powershell
   $b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); "`nNEXTTODO_SECRET_KEY=" + [Convert]::ToBase64String($b) | Add-Content .env
   ```

2. Run `docker compose up -d` for it to take effect.
3. In the app's "Settings → AI", choose "Sync to the server" for "Storage".

The server encrypts everyone's API keys with this key. Keep the `.env` file safe: if it's replaced or lost, the saved API keys can't be decrypted and must be filled in again.

### Models on the internal network {#lan-model}

By default the server only reaches model APIs over HTTPS on the internet, so no one can use it to reach your internal network. For it to use [a model like Ollama](./ai#ollama) on the same machine or local network:

1. Add a line `NEXTTODO_AI_PRIVATE_NETWORK: "true"` under `environment` in `compose.yaml`, lined up with `RUST_LOG`.
2. Run `docker compose up -d` for it to take effect.

Once on, every user on this server can have it reach internal addresses: turn it on only if you trust all of them.

NextTodo is in a container, where `127.0.0.1` is the container itself. For Ollama on the same machine:

- The API URL must use this machine's LAN IP, like `http://192.168.1.10:11434/v1`.
- Ollama must listen on it (set the environment variable `OLLAMA_HOST=192.168.1.10`). Ollama has no password: don't let it listen on a public address or on every address (`0.0.0.0`), or others can use it too.

## 7. Send email reminders {#mail}

With a sending mailbox set up, everyone can turn on [email reminders](./basics#email) in "Settings → Reminders": an email goes out too when a reminder is due, for people who use only the web version or don't get notifications. Without it, that option isn't there.

Mailboxes like QQ Mail and 163 Mail can send: turn on the SMTP service in the webmail's settings and note the authorization code it gives.

1. Add these lines in the `.env` file in the `nexttodo` folder (make one if there's none), with your own address and authorization code:

   ```sh
   NEXTTODO_SMTP_HOST=smtp.qq.com
   NEXTTODO_SMTP_USERNAME=12345678@qq.com
   NEXTTODO_SMTP_PASSWORD=authorization-code
   ```

   163 Mail's sending server is `smtp.163.com`. The port is 465 by default; to use 587, add a line `NEXTTODO_SMTP_PORT=587`; when the sender address differs from the account signed in with, add a line `NEXTTODO_MAIL_FROM=sender-address`.
2. Look in `compose.yaml`: if its `environment` section has no `NEXTTODO_SMTP_HOST`, it was downloaded before email reminders came: download it again with the `curl -fsSLO` line in [step 1](#start), replacing the old one; if you changed it yourself, add the lines starting with `NEXTTODO_SMTP_` and `NEXTTODO_MAIL_FROM` as in the new one.
3. Run `docker compose up -d`.

- If something is written wrong (like a port that isn't a number), NextTodo won't start, and `docker compose logs nexttodo` says which one.
- A wrong address or authorization code, or a sending server that can't be reached, fails only when sending a verification code or a reminder: users see that the code couldn't be sent, and the reason is in the log.

Once set up, verify an email address yourself in "Settings → Reminders" to try it.

## Upgrades {#升级}

When a new version is out, the admin sees "The server can be upgraded to 0.1.N" on the bar on opening NextTodo, and in "Settings → Server" too.

To know at once, click **Watch** → **Custom** at the top right of the [GitHub repository](https://github.com/JunieXD/NextTodo), tick **Releases** and click **Apply**: GitHub emails you on each new release.

There are two ways to upgrade, with the same result, and they can be mixed. The data upgrades by itself, with nothing else to do.

- The Android and computer apps need no manual upgrade: after the server upgrades, they get the new version themselves.
- The iOS app updates in SideStore, see [Download and install](./install#updates).
- When an app is newer than the server (the iOS app updated first, say), people who aren't the admin see "The server is older than the app, and some changes may not save; ask the admin to upgrade it".

### Upgrade in the settings

Click **Upgrade** on the "Server version" row of "Settings → Server" and confirm: the server downloads the new version and switches to it by itself, the row showing the download's progress. While it switches, devices disconnect for a few seconds and then reconnect by themselves, and web pages reload. If the new version can't start, the server goes back to the old one by itself, and the data isn't affected.

- Upgrading in the settings downloads from where `NEXTTODO_IMAGE` in `.env` points, a [mirror or Docker Hub](#start) included; without it, from GHCR (`ghcr.io`). If the server can't reach it, or the download makes no progress for a minute, upgrade with a command.
- An older `compose.yaml` lacks the line that passes `NEXTTODO_IMAGE` to the server, so upgrading in the settings still downloads from GHCR. Add the line `NEXTTODO_IMAGE: ${NEXTTODO_IMAGE:-ghcr.io/juniexd/nexttodo:latest}` under its `environment` (lined up with the lines around it; if you put another address after `image:` on a NAS, write that address on this line too), then upgrade once with the command below (on a NAS, edit the project's configuration, update the image and restart the project): older versions ignore this line.
- `registry-mirrors` in Docker's settings only work for Docker's own pulls. With `NEXTTODO_IMAGE` set to `juniexd/nexttodo`, upgrading in the settings connects to Docker Hub itself; if it can't, upgrade with a command.
- If the row has no **Upgrade** button, the server's version is too old: upgrade with a command once, and from then on you can upgrade in the settings.
- If `NEXTTODO_IMAGE` in `.env` pins a version, after upgrading in the settings the server runs the new version. To go back to the old one, see the [deployment docs](https://github.com/JunieXD/NextTodo/blob/main/docs/deploy.md#在设置里升级) (in Chinese).

### Upgrade with a command

In the `nexttodo` folder on the server, run:

```sh
docker compose pull && docker compose up -d
```

If `NEXTTODO_IMAGE` in `.env` pins a version, change its version number to the new one first.

## Backup

- Each day the server saves a database snapshot in `data/snapshots/`, keeping the latest 7.
- Attachments' files aren't in the snapshots: they're in `data/files/`.

Copying these snapshots and `data/files/` elsewhere regularly makes a backup. How to restore from a snapshot is in the [deployment docs](https://github.com/JunieXD/NextTodo/blob/main/docs/deploy.md#备份和恢复) (in Chinese).

Each user can also export their own data in the settings, to move it to a device or another server; see [Moving to a server and back](./local#move). It's no substitute for backing up the whole server.

## Troubleshooting {#troubleshooting}

First look at NextTodo's log: in the `nexttodo` folder, run `docker compose logs --tail 100`.

| What happens | Most likely | Check |
|---|---|---|
| Pulling the image is very slow or times out | GHCR (`ghcr.io`) can't be reached | Pull from a GHCR mirror instead, see [step 1](#start) |
| Pulling the image says `manifest unknown` | That address doesn't have the image: the image name or version is mistyped, or that registry or mirror doesn't have this version (Docker Hub has no earlier versions) | Check `NEXTTODO_IMAGE` in `.env`, see [step 1](#start) |
| The web page won't open | The domain, port or reverse proxy | Whether the domain points at this server, the port is open and the reverse proxy is running; its error log |
| 502 Bad Gateway | The reverse proxy can't reach NextTodo | Whether NextTodo is running (the `curl` in [step 1](#start)), and the address and port the reverse proxy forwards to; for a reverse proxy in a container, see the last item of step 1 |
| The browser says the certificate isn't safe; the app can't connect | The certificate isn't trusted or has expired | Switch to a trusted certificate, like Let's Encrypt; for IP only, see [IP address only](#ip) |
| IP only: the certificate was issued, but neither browsers nor apps can connect | `default_sni` isn't set | See [IP address only](#ip) |
| Signing in works, but it keeps showing "Offline", and other devices' changes appear only after reloading | WebSocket isn't getting through | Whether the reverse proxy has WebSocket on; for the web version, also whether it passes on the original `Host` |
| After signing in to the web version over plain HTTP, it goes straight back to the sign-in page | This address was signed in to over HTTPS before, and the browser keeps that HTTPS-only sign-in, which the HTTP page can't replace | Open it with `https://` first and sign out; if HTTPS is gone, delete this site's cookies in the browser's site settings |
| The app can't connect with the server address, though the browser can open it | The address is written wrong | Write only the domain (like `todo.example.com`) or IP, without a path; IPv6 addresses need brackets, like `[fd00::1]:8080`. Without a scheme, local addresses connect over `http://` and others over `https://`; for [plain HTTP](#http) over the internet, write `http://` |
| Signing in to the app says the server is too old, or the app shows only "The server is too old" | The server is too far behind the app, which can't read its data | Upgrade the server, see [Upgrades](#升级), then sign in again or tap "Retry" |
