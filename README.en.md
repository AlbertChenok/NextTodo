<div align="center">
  <img src="apps/web/public/icon.svg" width="88" alt="">
  <h1>NextTodo</h1>
  <p><strong>Know what comes first, focus on now</strong></p>
  <p>A to-do app built around what comes before what. Use it on one device, or run your own server and sync everywhere</p>
  <p><a href="https://juniexd.github.io/NextTodo/en/">Website</a> · <a href="https://juniexd.github.io/NextTodo/app/">Try online</a> · <a href="https://juniexd.github.io/NextTodo/en/guide/">Get started</a> · <a href="https://github.com/JunieXD/NextTodo/releases/latest">Download</a> · <a href="README.md">简体中文</a></p>
  <p>
    <a href="https://github.com/JunieXD/NextTodo/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/JunieXD/NextTodo?label=release&color=2E8E6C"></a>
    <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-2E8E6C"></a>
    <img alt="Web, Android, iOS, macOS, Windows, Linux" src="https://img.shields.io/badge/platforms-Web%20%C2%B7%20Android%20%C2%B7%20iOS%20%C2%B7%20macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-2E8E6C">
  </p>
</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/en/desktop-dark.webp">
  <img src="docs/images/en/desktop-light.webp" alt="Next and a task's details on a computer">
</picture>

<p align="center">
  <a href="https://www.bilibili.com/video/BV1adW76wEpD"><img src="docs/images/video-cover.webp" width="640" alt="Video: see only what you can do now"></a>
  <br>
  <a href="https://www.bilibili.com/video/BV1adW76wEpD">▶ Watch the introduction on Bilibili (2 minutes, in Chinese)</a>
</p>

## About

Tasks can depend on one another, forming a directed acyclic graph. From it NextTodo works out each task's state: one whose prerequisites have all ended (done or dropped) and whose start time has come can be started; the rest wait. The home page always lists what you can do now; finish one, and the follow-ups it unlocks appear right away.

The app can work on its own device, with no server or account, and sync between devices through a cloud drive. Or it can connect to a server you run yourself, syncing the web, Android, iOS, macOS, Windows and Linux in real time, and still working offline. Agents can manage all your tasks through the command line and MCP; every change is recorded and can be undone.

## Features

- **Next**: every task you can start, grouped by due date; a task holding up a follow-up due sooner (or without a due date of its own) is placed by the follow-up's date. Each shows how many tasks it unlocks. You can look at only some folders.
- **Dependencies**: give tasks prerequisites and follow-ups; a dependency that would make a cycle is refused. A task whose prerequisites haven't all ended is waiting, and stays out of Next. A folder's list is in order, with a rail on the left drawing the dependencies. A task you won't do can be dropped: it stays on record but no longer holds anything up.
- **Graph**: see a folder's order as a graph, and draw lines to add dependencies, with interactions made for computers and for phones.
- **Folders**: nest them as deep as you like to keep projects apart, with a color and an icon, or a color of your own; tasks can take their folder's color, so you can tell at a glance what each is about. Drag tasks and folders into other folders; complete, chain in order, move or delete tasks in bulk. Copy a whole folder to use a routine as a template again and again. In quick add, `@Renovation` adds straight to that folder.
- **Tags**: sort tasks across folders; in quick add, `#morning` adds one. "Next" and the calendar can be filtered by tags, with filters you use often saved to switch between; tags can have colors and be marked in the month view.
- **Shared folders**: share a folder with others on the same server to split up a project. Members can edit or only view. Assign a task to one or more people: everyone's Next lists only what's theirs, and the calendar shows what others are on. You're told when someone assigns you a task, or when a task done unlocks one of yours.
- **Start, due and reminders**: a task before its start time stays out of Next; due times can be to the minute, or within some days after the prerequisites are done. Repeat daily, every weekday, every official workday, weekly, monthly, yearly or your own way, monthly and yearly also by the lunar calendar, until a set day if you like; long habits can be checked off with a repeat. Set several reminders, from the due time, from the start, or at a set moment, also by the day for tasks with only a date; tick a task late and record the day it was done. Android, iOS and the desktop app show a notification on time, and a server with a mail account set up can send an email too; a daily digest can sum up what's due today and overdue. A finished task tells you how long it took from being added.
- **Calendar**: each day's due and done tasks by month or week, or a week laid out by the hour as a timeline; the month view can show titles in its cells. Days show lunar dates, festivals and solar terms, and the Chinese mainland's days off and made-up workdays; in the year view the days you got things done are shaded, darker the more you did. Due dates can go into calendar apps like iPhone, Google Calendar and Outlook through a subscription link.
- **History**: 90 days of changes, with who made each, on which device or with which agent, before and after for every part; undo them one by one, and find what was deleted by mistake.
- **Attachments**: tasks can carry images and files, referred to in the description; on a computer paste them or drag them in, and zoom into images.
- **Look**: the interface in Simplified Chinese or English; light, dark and 8 accent colors, or a color of your own; due dates can read "20 days left"; the Android and iOS app icons can change color too.
- **Privacy**: the web and desktop apps have a privacy lock that locks after you've been away a while and unlocks with a PIN, and can be locked or unlocked from your phone; the apps' notifications can leave out tasks' titles.
- **Works offline**: changes take effect at once on the device, and sync to every device when online; common settings like default reminders and the accent color follow the account.
- **AI**: hand a long note you jotted down to a model you set up (an OpenAI-compatible API; DeepSeek, Qwen and OpenAI preset, or any compatible address, including Ollama on your own computer), and it organizes it into tasks with dependencies in the background, losing nothing you wrote; a model that reads images takes the screenshots and photos you attach too. You can also tell the AI in your own words to organize a folder's tasks: reword, reorder, change due dates, complete, delete, move, add, and give folders colors and icons, confirming each change before applying it, or applying them all straight away. Keep several model setups to switch between, and see how many tokens each call used. In the calendar, what you hand to the AI without naming a day goes on the day picked. The setup can stay on the device, or be saved encrypted on the server; in local mode with cloud drive sync, it can sync to your devices through the drive.
- **Agents**: the command line, MCP and the HTTP API share one set of tools; an agent can send a whole plan at once, and add and read attachments. Tokens are read-only or read-write.
- **Local mode**: the Android, iOS, macOS, Windows and Linux apps can work without a server, keeping the data on the device, with backup and restore, and backup files to move data to and from a server. Several devices can sync through a WebDAV drive (like Nutstore) or S3-compatible object storage (like Qiniu, Aliyun OSS or MinIO); the app shows when it last synced, and syncs now with a tap. The desktop app can also let phones, computers and browsers on the same network (or a mesh like Tailscale) connect to it with a pairing code and sync in real time; the phone apps can scan a QR code to connect. Without installing anything, you can also use it in a browser: open the [app page](https://juniexd.github.io/NextTodo/app/); the data stays in that browser, and on a phone, added to the home screen, it opens like an app, offline too. It's also a way to try NextTodo first.
- **Accounts**: when the server first starts, create the admin in the web or app with the setup code from its log. The admin makes invitation codes for others to sign up with; everyone's data is their own, shared through folders when needed. The admin can reset others' passwords and delete accounts.
- **Android widgets and calendar**: five widgets. Next checks off tasks and adds new ones; Agenda lists overdue tasks and those due in 7 days; Week, Timeline and Month show them by day, by hour and by month. Their look can be adjusted, and their colors follow the accent and folder colors. Quick add opens from the app icon's menu, the quick settings, or another app's share sheet, without opening the app. Tasks with a due date can be written into the system calendar.
- **Menu bar mini window**: in the desktop app, click the menu bar or tray icon (or press a global shortcut) to pop up a mini window anytime, or set the icon to open the main window. The mini window shows what's next, the agenda or the month, where you can check off tasks and add new ones. Desktop widgets can sit on the desktop, each showing Next, the calendar or a folder, and can stay on top.
- **Updates**: the Android and desktop apps update from your server, following it as it upgrades; in local mode, from GitHub Releases. The iOS app tells you of a new version, to update in SideStore. The app page and the web version over HTTPS check for new versions themselves, reloading when idle once one is downloaded.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/en/graph-dark.webp">
  <img src="docs/images/en/graph-light.webp" alt="The graph">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/en/phones-dark.webp">
  <img src="docs/images/en/phones-light.webp" alt="Next, a folder and the graph on phones">
</picture>

## Get started

### 1. Install the app

| Platform | Download | Requires |
|---|---|---|
| Android | [NextTodo-android.apk](https://github.com/JunieXD/NextTodo/releases/latest/download/NextTodo-android.apk) | Android 8.0 or later |
| iOS | Add the source `https://github.com/JunieXD/NextTodo/releases/latest/download/sidestore.json` in SideStore, then install | iOS 16.4 or later |
| macOS | [NextTodo-macos-arm64.dmg](https://github.com/JunieXD/NextTodo/releases/latest/download/NextTodo-macos-arm64.dmg) | Apple silicon, macOS 14 or later |
| macOS | [NextTodo-macos-x64.dmg](https://github.com/JunieXD/NextTodo/releases/latest/download/NextTodo-macos-x64.dmg) | Intel, macOS 14 or later |
| Windows | [NextTodo-windows-x64-setup.exe](https://github.com/JunieXD/NextTodo/releases/latest/download/NextTodo-windows-x64-setup.exe) | Windows 10 or 11, x64 |
| Linux | [NextTodo-linux-x64.deb](https://github.com/JunieXD/NextTodo/releases/latest/download/NextTodo-linux-x64.deb) | Ubuntu 22.04, Debian 12 or later, x86_64 |
| Linux | [NextTodo-linux-x64.rpm](https://github.com/JunieXD/NextTodo/releases/latest/download/NextTodo-linux-x64.rpm) | Fedora 38, openSUSE Tumbleweed or later, x86_64 |
| Linux | [NextTodo-linux-x64.AppImage](https://github.com/JunieXD/NextTodo/releases/latest/download/NextTodo-linux-x64.AppImage) | Other distributions with glibc 2.39 or later, x86_64 |
| Web | Open the [app page](https://juniexd.github.io/NextTodo/app/): no server, the data stays in that browser; on a phone it can be added to the home screen | No sync with other devices |
| Web | Open the server's address in a browser; it can be installed as a PWA | A server set up first |

The iOS app isn't on the App Store: install it with [SideStore](https://sidestore.io) and your own Apple ID, at no cost, renewing it in SideStore every 7 days. The macOS and Windows installers aren't commercially signed. macOS blocks the first launch: click "Open Anyway" in System Settings → Privacy & Security. When Windows shows SmartScreen, click "More info → Run anyway"; a double-click installs for the current user, running as administrator installs for all users. On Linux, install the deb with `sudo apt install ./NextTodo-linux-x64.deb`, on Fedora the rpm with `sudo dnf install ./NextTodo-linux-x64.rpm`; make the AppImage executable and run it. See [Download and install](https://juniexd.github.io/NextTodo/en/guide/install) on the website.

### 2. Choose how to use it

The first time the app opens, pick one of two ways; their data is kept apart:

- **Use on this device**: no server or account; the data stays on the device, with backup and restore. Several devices can sync through a cloud drive, or phones can connect to the app on a computer.
- **Connect to a server**: sync between devices, and use the web version too. Set up the server with Docker first, as [Deploy a server](https://juniexd.github.io/NextTodo/en/guide/server) on the website shows; the details are in the [deployment docs](docs/deploy.md) (in Chinese).

<p>
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/en/modes-alone-dark.svg"><img src="docs/images/en/modes-alone-light.svg" width="49%" alt="One device: no account, the data stays on this phone or computer, backed up to a file"></picture>
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/en/modes-drive-dark.svg"><img src="docs/images/en/modes-drive-light.svg" width="49%" alt="Through a drive: a phone and a computer on the same cloud drive, changes arriving within tens of seconds"></picture>
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/en/modes-lan-dark.svg"><img src="docs/images/en/modes-lan-light.svg" width="49%" alt="Phone to computer: phones and browsers on the same network connect to the app on a computer, in real time"></picture>
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/en/modes-server-dark.svg"><img src="docs/images/en/modes-server-light.svg" width="49%" alt="Your own server: phones, computers and the web, other people and agents all on the server, in real time"></picture>
</p>

### 3. Connect agents

Make a token in the app's settings; the page gives you the Claude Code and Codex setup filled in. Install the command line from the desktop app's settings, or with the script:

```sh
curl -fsSL https://juniexd.github.io/NextTodo/install.sh | sh
```

See [Connect agents](https://juniexd.github.io/NextTodo/en/guide/agent) on the website; the tools and the plan format are in [agent docs](docs/agent.md) (in Chinese).

More in the [guide](https://juniexd.github.io/NextTodo/en/guide/).

## Plans

Planned, not started yet:

- **HarmonyOS**: an app for HarmonyOS NEXT.

## Development

| What | Command |
|---|---|
| Run every check (Rust, the server built for the browser, generated types, the web app, the desktop app's shell, Android native lint, doc links) | `pnpm install --frozen-lockfile && ./check.sh` |
| Turn on the commit checks (commit messages, changes to Android's native part) | `git config core.hooksPath .githooks` |
| Start a development server (`127.0.0.1:8080`) | `cargo run -p nexttodo-server -- --data .dev-data serve` |
| Make an admin | `cargo run -p nexttodo-server -- --data .dev-data create-admin <username>` |
| Web development (`127.0.0.1:5173`, proxied to the development server) | `cd apps/web && pnpm install && pnpm dev` |
| Check the web app | `cd apps/web && pnpm check` |
| App page development ([local mode in the browser](docs/local/web.md), `/NextTodo/app/`, its server in the page) | `apps/web/scripts/wasm.sh && cd apps/web && pnpm dev --mode app` |
| Install the command line `nexttodo` | `cargo install --path crates/cli` |
| Point the command line at the development server | `nexttodo login --url http://127.0.0.1:8080` |
| Package the iOS app (an unsigned IPA) | `cd apps/web && pnpm ios:build` |
| Build a release (the server image's contents and every installer) | `deploy/build.sh` |
| Preview the website | `cd apps/site && pnpm dev` |

Building the Android, iOS and desktop apps is covered in [Android](docs/android.md#构建和签名), [iOS](docs/ios.md#构建和发布) and [Desktop](docs/desktop.md#构建), releasing in [Deployment](docs/deploy.md#构建发布). Read [AGENTS.md](AGENTS.md) before contributing. The development docs are in Chinese.

## Docs

| Doc | About |
|---|---|
| [Design](docs/design.md) | Scope, concepts and rules, sync, tech stack, deployment and updates |
| [Interface](docs/ui.md) | Layout, interactions and visual rules |
| [Data model](docs/data-model.md) | The database's tables and rules |
| [API](docs/api.md) | The REST API and the sync protocol |
| [Agents](docs/agent.md) | The command line, MCP and the tools |
| [AI](docs/ai.md) | Organizing into tasks, organizing folders, model setups |
| [Local mode](docs/local.md) | Working without a server, backup and restore, cloud drive sync |
| [Web](docs/web.md) | The front end's structure, local data and sync |
| [Android](docs/android.md) | The Android app and widgets |
| [iOS](docs/ios.md) | The iOS app, reminders and installing with SideStore |
| [Desktop](docs/desktop.md) | The macOS, Windows and Linux apps |
| [Deployment](docs/deploy.md) | Running your own server, upgrades, backups, building releases and the website |

## Community

QQ group 1135479637: [join](https://qm.qq.com/q/yz6W1Q9NFS) or scan with QQ. Questions and ideas are also welcome in [GitHub Issues](https://github.com/JunieXD/NextTodo/issues).

<img src="docs/images/qq-group.png" width="200" alt="The QQ group's QR code">

## Sponsor

NextTodo will always be free and open source. If it helps you, you can buy the author a milk tea on the website's [Sponsor](https://juniexd.github.io/NextTodo/en/sponsor) page, where the thank-you list is too.

## License

[MIT](LICENSE)

## Friends

<a href="https://linux.do"><img src="https://ld.xh.do/ld-badge.svg" width="300" alt="LINUX DO"></a>

## Star History

<a href="https://www.star-history.com/#JunieXD/NextTodo&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=JunieXD/NextTodo&type=Date&theme=dark">
    <img src="https://api.star-history.com/svg?repos=JunieXD/NextTodo&type=Date" width="600" alt="NextTodo's stars over time">
  </picture>
</a>
