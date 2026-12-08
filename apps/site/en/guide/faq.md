# FAQ

The questions asked most in the QQ group. Each answer comes first; follow the links for the steps.

## Download and install

### There are many files on the release page. Which do I download? {#which-file}

| Device | Download |
|---|---|
| Android phone | `NextTodo-android.apk` |
| Windows computer | `NextTodo-windows-x64-setup.exe` |
| Linux computer (Ubuntu, Debian and the like) | `NextTodo-linux-x64.deb` |
| Linux computer (Fedora, openSUSE) | `NextTodo-linux-x64.rpm` |
| Linux computer (other distributions) | `NextTodo-linux-x64.AppImage` |
| Mac (Apple silicon) | `NextTodo-macos-arm64.dmg` |
| Mac (Intel) | `NextTodo-macos-x64.dmg` |
| iPhone | Not downloaded directly: install it with SideStore, see [iOS](./install#ios) |

The ones starting with a lowercase `nexttodo-` are the [command line](./agent#cli) for agents, not the app; the `.tar.gz` and `.json` files are for the apps' automatic updates. Most people need neither.

### Edge says the installer "isn't commonly downloaded" and blocks it {#edge-download}

The Windows installer isn't signed, which costs money, and few people download it, so Edge blocks it. In the downloads list, hover over it, click "…" on its right and choose "Keep"; when asked, click "Show more", then "Keep anyway". Windows asks once more as it runs, see [Windows](./install#windows).

### The app says it's up to date, but GitHub has a newer version? {#app-update}

When connected to a server, the Android, macOS and Windows apps get their updates from that server, so they go no further than the server's version: upgrade the server first. An administrator taps "Upgrade" in "Settings → Server"; without an "Upgrade" button, or when that fails, upgrade with the commands in [Upgrades](./server#升级). Once the server is upgraded, the apps fetch the new version by themselves; to check right away, tap "App version" in "Settings → About".

The apps on iPhone and Linux, and local mode, don't go through a server and get their updates from GitHub.

### Does it work on iPhone? {#iphone}

Yes, though it isn't on the App Store: install it with SideStore, signed with your own Apple ID, at no cost and without jailbreaking. Apps signed with a free Apple ID expire after 7 days, so they need refreshing every few days. See [iOS](./install#ios) for the steps. Apps with similar names on the App Store aren't it.

### Does it work on Huawei's HarmonyOS? {#harmonyos}

Huawei phones on HarmonyOS 4 and earlier can install the Android installer: follow the [Android](./install#android) steps. HarmonyOS 5 and 6 don't take Android installers directly. A user installed it in Zhuoyitong: the app works, but its home screen widgets don't. You can also use the [web version](./install#web) in Huawei's browser, with no server. There's no HarmonyOS version.

### The Android app opens blank, or says “The system WebView needs updating”? {#webview}

NextTodo's pages are shown by the phone's Android System WebView, which must be version 99 or later; phones without Google's services often keep the version they shipped with. Search for “Android System WebView” in the app store and update it (if it isn't there, update the phone's system), then open NextTodo again.

### Does it work on Linux? {#linux}

Yes. For x86_64 computers there are deb, rpm and AppImage installers, see [Linux](./install#linux). ARM Linux computers have no desktop app; they can use the [web version](./install#web) in a browser. `nexttodo-linux-x64` and `nexttodo-linux-arm64` on the release page are the command line, not the app.

## The two ways to use it, and syncing

### With just a phone and a computer, do I need a server? {#need-server}

No. There are two ways:

- Choose "Use on this device" on both, and sync them through a cloud drive like Nutstore: changes reach the other within tens of seconds.
- Turn on "[Let other devices connect](./local#lan)" on the computer, and scan its code with the phone to connect, syncing in real time. The phone and the computer must be on the same network (or a mesh network like Tailscale), and the computer must be on.

You need a server only to sync in real time across networks, or to share folders with others. For how the two ways differ, see [Choose how to use it](./#modes).

### Nutstore says "Drive authentication failed (HTTP 401)" {#jianguoyun-401}

Most likely the password is wrong: it must be Nutstore's **app password**, not the one you sign in to Nutstore with. App passwords are made on Nutstore's website, see [Nutstore's app password](./local#nutstore-s-app-password).

<img src="../../../../docs/images/en/guide-drive-sync.webp" width="560" alt="Settings → Local mode → Sync through a cloud drive, with a Nutstore username and app password filled in">

An app password can read and write your files on Nutstore: don't post screenshots of it in the group. If you already have, delete it in Nutstore's third-party app management and make a new one.

### Signing in with Nutstore's address says "Server error (501)" {#jianguoyun-501}

Syncing through a cloud drive needs no signing in. Tap "Use on this device" at the bottom of the sign-in page, then fill in Nutstore in "Settings → Local mode → Sync through a cloud drive" in the app, see [Sync through a cloud drive](./local#drive). "Connect to a server" is for people who deployed a NextTodo server of their own, and Nutstore isn't one.

### Turning on cloud drive sync says writes at the same time overwrite each other {#drive-overwrite}

This drive overwrites files that are already there. When several devices sync at once, the later write replaces the earlier one and the devices' data drift apart, so it can't be used to sync.

- OpenList: 4.2.7 and earlier overwrite; upgrade to 4.2.8 or newer.
- An Alibaba Cloud OSS bucket with versioning enabled or suspended does the same.
- Otherwise, switch to a drive that has been tested: Nutstore, Qiniu or MinIO, see [Sync through a cloud drive](./local#drive). You can also [let other devices connect](./local#lan) to this computer, or deploy a [server](./server).

### What happens to a second device's data when it turns on cloud drive sync? {#second-device}

When the drive already has data, the device turning it on later asks first, then replaces all its data with the drive's; the two aren't merged. So turn it on first on the device with the most data, then have the others join.

### Does cloud drive sync happen by itself? {#auto-sync}

Yes. Changes reach other devices within tens of seconds, and the app syncs once right away when it comes back to the foreground. To sync now: on phones, tap the line with the sync time under the large title of Next; on computers, the sync button at the right end of that line at the bottom left of the left column.

### Is Nutstore's free plan enough? {#free-plan}

For tasks alone, yes. The free plan limits requests and monthly traffic, and several devices together stay within it; attachments and images use the most traffic.

### Can I use Baidu Netdisk or OneDrive? {#other-drives}

No. A drive must support WebDAV or S3 to sync through, like Nutstore (WebDAV), object storage like Qiniu (S3), or WebDAV on a NAS. See [Sync through a cloud drive](./local#drive) for what to fill in.

### Can I sync the data file directly with a tool like Syncthing? {#syncthing}

No. When both devices have changed things, syncing the data file keeps only one side's, losing the other's changes. Cloud drive sync keeps batches of changes on the drive, which each device merges into its own data in order, never replacing one device's data with another's whole. When two devices change the same thing in the same task (like its title), the one synced later wins, and the earlier text can be found in [History](./basics#log).

To sync a phone and a computer only on your home network, "[Let other devices connect](./local#lan)" on the computer is simpler than syncing files.

### Can I share folders with others while syncing through a cloud drive? {#share-with-drive}

No. Shared folders need a [server](./server), with everyone using accounts on the same one; see [Shared folders](./share).

### The computer shows several addresses: which one does the phone use? {#lan-address}

Under "Let other devices connect" are the computer's addresses: the one the system goes online with first, then those of mesh networks like Tailscale and ZeroTier (Tailscale's start with `100.`).

- With the phone and the computer on the same Wi-Fi, use the first.
- Apart, with the mesh network on both, use its address.
- Scanning the QR code needs no choice: the phone tries each address and uses the one that answers.

See [Let other devices connect](./local#lan).

### Turning on "Let other devices connect", another program is using the port {#lan-port}

The port is 7878 by default. When another program is using it as you turn this on, the app finds a free one after it and says "Port 7878 is in use; using 7879 instead". Devices connected before keep the old address and need to connect again with the new one. For a port of your choice, change it on the "Port" row.

### On Android, with NextTodo's network access turned off, local mode won't open {#local-network}

Local mode needs network access too. The app runs a server of its own on the phone, and its page reaches it at the phone's own address, `127.0.0.1`; some phones, with an app's network access off, block even that, and the page can't open. The data is still kept on the phone (and on the drive too, with cloud drive sync on). Cloud drive sync, AI and checking for updates need the network anyway.

### Do the phone and the computer need upgrading together? {#versions}

Best together.

- Cloud drive sync: once one is upgraded, what it writes to the drive may be in a newer format; one not upgraded stops as it reads it, saying "Sync blocked: The drive holds data from a newer NextTodo; update the app first", and goes on syncing once upgraded, losing nothing.
- With a server: with an app newer than the server, accounts that aren't admins see "The server is older than the app, and some changes may not save; ask the admin to upgrade it"; a server too old for the app to read says which version the app needs.
- A phone connected to local mode on a computer ([Let other devices connect](./local#lan)) and the computer don't check each other's version, so upgrade them together all the more.

## Next and start times

### A task I added isn't in Next {#missing}

Most likely it has a start time. Tasks whose start time hasn't come aren't in Next: in their folder they're gray, marked with a time like "starts Tomorrow 07:30", and they appear when it comes. Tasks still waiting for prerequisites are the same, marked "Waits for 2", appearing once those are all done or dropped. When AI adds a task whose start time hasn't come, the bar says so, like "AI is done: added “Order the cake”, starts Tomorrow 07:30".

<img src="../../../../docs/images/en/guide-start-time.webp" width="560" alt="In a folder, tasks whose start time hasn't come and tasks waiting for prerequisites are gray; the start time setting says that before it, the task isn't shown in Next or widgets">

To note only when something must be done by, a due time is enough. A start time means "can't be done before this", like a contest whose sign-up hasn't opened, or a coupon you can claim only on the 1st of each month; see [Start time](./basics#start-time).

### Birthdays and other repeating tasks are always in Next {#repeating}

A repeating task stays in Next with its next due date. To keep it out until it's close, tap "Start" in its details, choose "Before due", set "Days before" to 7 and tap "Save": it enters Next 7 days before it's due, staying gray in its folder until then, and each time it moves on, the start moves with it; see [Start time](./basics#start-time).

To focus on the next few days, you can also tap the title of the "Later" group to fold that group. Which groups are folded is remembered on this device.

### I want to see what's coming up in the next few days {#upcoming}

Next lists only what you can do now. For the next few days, see the [calendar](./basics#calendar): tasks sit on the days they're due, including those whose start time hasn't come and those waiting for prerequisites, in gray.

## Reminders

### On Android, notifications come on time but silently, without popping up at the top of the screen {#silent}

Many Android phones make a newly installed app's notifications silent, or without banners, by default:

1. Open the app's "Settings → Reminders" and tap "Open settings" on the "Sound and vibration" row.
2. Turn on sound, vibration and banners (called floating notifications on some phones) in the system settings.

When these notifications are turned down or silenced, the row says "“Reminders” notifications are turned down or silenced; they may not sound or pop up on time". On Xiaomi, Redmi and other phones running HyperOS, also allow autostart and set the battery saver to "No restrictions", see [Reminders on Android](./install#android-reminders).

<img src="../../../../docs/images/en/guide-reminders.webp" width="270" alt="Settings → Reminders, with Open settings on the right of the Sound and vibration row">

### In Android's notification settings, how do "Reminders" and "Reminders (with the card)" differ? {#two-channels}

Both are NextTodo's reminders. With "Pop-up reminders" on, a card pops up at the bottom of the screen on time, and the notification then goes through "Reminders (with the card)": it sounds and vibrates as usual, but no banner pops up at the top, so the same reminder doesn't show twice. The two can have different sounds.

### On Android, reminders stop soon after the app goes to the background {#background}

On time, the system wakes the app to send a reminder. When the system freezes the app or won't let it start by itself, reminders are held back until the app is opened again:

1. In the app's "Settings → System", tap "Open settings" on the "Autostart and battery" row.
2. Allow autostart, and set the battery saver to "No restrictions". On Xiaomi, Redmi and other HyperOS phones, autostart alone, or adding the app to the battery optimization whitelist alone, isn't enough.

When the server you're connected to can send email, you can also turn on [email reminders](./basics#email) in "Settings → Reminders", to see them in your inbox even if the phone stayed quiet.

### No reminders on the computer {#desktop-reminders}

The computer app must be running. Closing its window is fine: it's still in the menu bar or tray; after "Quit" in the icon's right-click menu, it no longer reminds you. To have it run when you log in, turn on "Launch at login" in "Settings → System". The web version doesn't pop up reminders; [email reminders](./basics#email) can stand in.

## AI

### Do I have to host the AI myself? {#ai-setup}

No. It uses an API key you get from a provider like DeepSeek: fill it in the app's settings, and the provider charges by usage. How to get one and fill it in: see [AI](./ai).

<img src="../../../../docs/images/en/guide-ai-config.webp" width="270" alt="Settings → AI → Add setup, with DeepSeek as the provider">

### How do AI and "Agents" differ? {#ai-vs-agent}

AI is a feature in the app: write a passage, and the model you set up turns it into tasks. Agents are AI coding assistants on your computer like Claude Code and Codex, managing your tasks through the command line or MCP; see [Connect agents](./agent). If you don't use such tools, you can ignore "Agents" in the settings.

### It says "The model didn't return valid JSON" {#not-json}

The model didn't answer in the format asked, which happens with models that are too small, or with relay services that change the model's answers. Some relays add a passage after the JSON code block, which is now read correctly; if it still says so, switch to another model or provider, and try it first with "Test" in the setup.

### A model on my local network or computer can't be reached {#local-model}

Used on the device, the app reaches the model itself; connected to a server, the server does, and the admin must allow internal network addresses first. See [Models on your own computer](./ai#ollama) for the address to write.

## Moving in and adding

### How do I bring over tasks from TickTick or a calendar app? {#import}

They can't be imported directly. Copy the lists as text, or take screenshots, and hand them to [AI](./ai) a batch at a time: it fills in due times, repeats and dependencies. For screenshots, the model must read images ("Read images" on in the setup).

From Outlook, Google Calendar and others that export .ics files, open the exported file in a text editor and copy its contents to AI a part at a time: up to 10,000 characters each time, in several goes for many events. Where nothing can be exported (like a phone's own calendar), take screenshots of the event list and hand them over.

### Can I add tasks straight from WeChat? {#wechat}

Long-press a message to copy it, and paste it into the add box. When a passage holds several things to do, tap ✦ in the add box to switch to AI add, and let it split them up. On Android, sharing text, images or files from another app to "NextTodo" adds them too.

### Can I make a process a template to reuse? {#template}

Yes. Put the process's tasks and dependencies in a folder; to use it, tap "…" at the top of the folder page and choose "Copy…" to copy it with its subfolders, attachments and dependencies, then rename the copy; see [Folders](./basics#folders).

### Can I make subtasks? {#subtasks}

There are no separate subtasks; pick what fits:

- A few small steps, ticked off as they're done: write them in the description as a checklist. Lines starting with `- [ ] ` can be ticked right there.
- Steps that each need their own due date, reminders or assignee: make them tasks and link them in order, and Next shows only the step you can do now, see [Set dependencies](./basics#set-dependencies). Many steps can go in a folder of their own.

## Servers

### Can a NAS at home be the server? Do I need a domain? {#nas}

Yes. Any NAS that runs Docker, like Synology, will do: follow [Deploy a server](./server), or [this section](./server#nas-gui) when deploying in the NAS's Docker app. Used only on your home network, or in a mesh network like Tailscale or ZeroTier, it needs no domain: write the NAS's IP and port in the app, see [Plain HTTP](./server#http). To reach it directly from the internet, better give it a domain and an HTTPS certificate.

### create-admin didn't ask for a password and failed {#create-admin}

The command lacks `-it`. Deployed with Portainer or a NAS's container screen, run it with `docker exec -it` and the container's name, see step 3 of [Deploy a server](./server#account). You can also do without the command: on the first start, the container's log has a setup code; open NextTodo in a browser to create the admin, see the same step.

### How do I delete users or reset someone's password? {#accounts}

The admin goes to the "Users" group in "Settings → Server", clicks "…" on the right of the person, and chooses "Reset password" or "Delete account". On the server there are commands too; when the admin forgets their own password, use `reset-password`, see [Manage accounts](./server#accounts).

### Is the data on the server encrypted? {#encryption}

No. Tasks, attachments and the history are in the server's database and files, where whoever runs the server can see them; HTTPS protects them only on the way. Keep your data on a server run by someone you trust, host your own, or use [local mode](./local), with the data on your own devices only. With cloud drive sync, the data on the drive isn't encrypted either. The exception is AI's API keys: encrypted on a server with `NEXTTODO_SECRET_KEY` set.

### The server is on my local network. How do I add many tasks from the command line? {#lan-cli}

Create a token in "Settings → Agents" and set two environment variables, and the command line works without signing in. `NEXTTODO_URL` is the server address you sign in to the app with:

```sh
export NEXTTODO_URL=http://192.168.1.10:8080
export NEXTTODO_TOKEN=<token>
nexttodo add "Pay rent" --folder /Home --due 2026-12-20
```

For many tasks, loop over `nexttodo add` in a script, or hand the list to an agent like Claude Code or Codex to add with the command line. A NextTodo backup exported elsewhere goes in with `nexttodo import <file>`. To install the command line, see [Agents](./agent#cli).

## Other

### Can widgets be made transparent or resized? {#widgets}

Yes. On Android, long-press a widget and drag its edges to resize it; whether it can be dragged, and how far, is up to the home screen, and some offer only a few fixed sizes. Its background color, opacity and text size are set in the app's "Settings → Widgets". On computers, drag a widget's edges or corners to resize it and its top row to move it; tick "Always on top" in its view menu to keep it above other windows.

### Can a widget be 2×2? {#widget-size}

Next and Agenda can shrink to 1 cell. A widget is placed at its default size: once it's on the home screen, long-press it and drag its edges to shrink it. Week, Timeline and Month lay out 7 days, so they're at least 4 cells wide and 3 tall.

### On a vivo phone, NextTodo isn't among the "atomic widgets" {#vivo-widgets}

NextTodo's widgets are ordinary Android widgets, not vivo's atomic widgets, so searching those won't find them. Long-press an empty spot on the home screen and look for NextTodo in the list of widgets to add.

### Can desktop widgets tuck in at the screen's edges? {#widget-dock}

On macOS and Windows, yes. Drag a widget to the screen's left, right or top edge and it sticks there; when the pointer leaves, it slides into the edge, leaving a strip, and slides out when the pointer is on that strip. On a Mac it sticks beside the Dock and under the menu bar too. If you don't want it, turn off "Tuck in at screen edges" in "Settings → Widgets".

### I forgot the privacy lock's PIN {#forgot-pin}

Tap "Forgot the PIN?" on the lock screen and enter the recovery code you noted when setting up the lock; if the account has a password, you can also tap "Unlock with the account password" (in local mode, and on devices paired to a computer, there is none: only the recovery code works). Then set a new PIN. See [Privacy lock](./basics#lock).

### Can I see my tasks in the iPhone's calendar or Google Calendar? {#calendar-apps}

Yes. Make a subscription link in "Settings → System → Calendar subscription" and add it to the calendar app, and due dates show there; see [Subscribe in other calendar apps](./basics#ical). They can only be looked at there, not changed. On Android you can also write tasks with due times into the system calendar from "Settings → System".

### Can I count on local mode's backups? {#backup}

A backup is a `.tar` file with all tasks, folders, attachments and history, which the app's "Restore" puts back whole; see [Backup](./local#backup). It isn't text for people to read, and it doesn't include the AI setup.
