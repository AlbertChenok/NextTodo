# Use on this device

No server needed: the Android, iOS, macOS, Windows and Linux apps can work on their own device, with no account, keeping the data on the device. Devices can [sync through a cloud drive](#drive), or phones can [connect to the app on a computer](#lan). Without installing anything, you can also open the [app page](./install#web) in a browser.

## How it differs from a server

- **Sync**: none by default; each device's data is its own. [Syncing through a cloud drive](#drive), changes reach other devices within tens of seconds, not in real time; when a computer [lets other devices connect](#lan), they sync in real time, but the computer must be on.
- **Web version**: to share the app's data, open the address a computer gives when it [lets other devices connect](#lan), or connect to a server; to use it only in a browser, open the [app page](./install#web), whose data stays in that browser, apart from the app's.
- **No shared folders or other accounts**: it's just you.
- **Agents**: only on a computer; see [Connect agents](./agent#on-this-device). Not on phones.
- **AI**: its setup is kept on this device only.
- **Updates**: the app gets new versions from GitHub.

Everything else is the same.

## Start

Choose "Use on this device" the first time the app opens. If you're signed in to a server, sign out at the bottom of "Settings → Account" first, then choose "Use on this device" on the sign-in page.

## Sync through a cloud drive {#drive}

When phones and computers all work on their own, a cloud drive can sync them, without a server. WebDAV drives (like Nutstore, or OpenList 4.2.8 or newer) and S3-compatible object storage (like Qiniu, Aliyun OSS and MinIO) work. Turning it on first checks the drive can be used for syncing, and says why if not.

<img class="light-only" src="../../../../docs/images/en/steps-drive-light.svg" width="400" alt="Three steps: get the drive ready; on the first device, fill it in under Settings → Local mode → Sync through a cloud drive and tap Turn on sync; on other devices, fill in the same drive and folder, and they take the data on it">
<img class="dark-only" src="../../../../docs/images/en/steps-drive-dark.svg" width="400" alt="Three steps: get the drive ready; on the first device, fill it in under Settings → Local mode → Sync through a cloud drive and tap Turn on sync; on other devices, fill in the same drive and folder, and they take the data on it">

### The first device

1. Open "Settings", tap "Local mode" at the top, then "Sync through a cloud drive".
2. Pick the drive and fill in:
   - **WebDAV**: the address, username and password. Nutstore's address is filled in already; its password must be an app password, not your sign-in password, see below. For a WebDAV server on your own computer without a password, leave the username and password empty.
   - **S3**: the API URL, region, bucket, Access Key ID and Secret Access Key. "Address style" can usually stay as it is; for self-hosted ones like MinIO, pick "Path". An Alibaba Cloud OSS bucket can't have versioning on, or syncing won't work. For Qiniu, see below.
   - **Folder**: the folder on the drive the data goes in, `NextTodo` by default, made if it doesn't exist. Use an empty one.
3. Tap "Turn on sync". This device's data goes up to the drive.

<img src="../../../../docs/images/en/guide-drive-sync.webp" width="560" alt="Settings → Local mode → Sync through a cloud drive, with a Nutstore username and app password filled in">

### Other devices

On the other devices, follow the same steps with the same drive and folder. Turning it on asks "Replace all data on this device with the data on the drive?"; confirm, and the app restarts with the drive's data. The device's own data isn't merged in, so turn it on first on the device with the most complete data. If an agent was connected on a computer, create a new token after taking the drive's data.

### Nutstore's app password

1. Sign in to [Nutstore on the web](https://www.jianguoyun.com) in a browser, click your account name at the top right, and go to the account info.
2. Open the security options, click "Add app password" under third-party apps, give it any name (like NextTodo), and click to generate the password.
3. For the username, write the email you sign in to Nutstore with; for the password, the app password just generated.

Nutstore's free plan limits the number of requests and the traffic each month. Each device usually checks every 30 seconds, which stays within the free plan even with several devices; attachments use the most traffic.

### Qiniu

For Qiniu's object storage, pick S3 and fill in:

- **API URL**: `https://s3.<region>.qiniucs.com`, e.g. `https://s3.cn-east-1.qiniucs.com` for East China (Zhejiang); other regions are in Qiniu's docs under [S3 endpoints](https://developer.qiniu.com/kodo/4088/s3-access-domainname). A domain of your own won't work.
- **Region**: leave it empty.
- **Bucket**: the bucket's name. Qiniu's console also shows an "S3 bucket name" in the bucket overview, which must be the same; when they differ (as happens when someone else has a bucket with the same name), syncing won't work: make another bucket with a less common name, adding a few letters, say.
- **Access Key ID** and **Secret Access Key**: the AccessKey and SecretKey in the console's key management.
- **Address style**: leave it as it is.

Set the bucket's access to private, or anyone who knows a file's address can download it.

### While syncing

- Changes take effect on the device at once, and reach other devices within tens of seconds; the app syncs right away when it comes back to the foreground. Offline it works as usual, catching up when online.
- Attachments added on other devices download from the drive the first time they're opened.
- Under the large title of Next on phones, and under the name at the bottom left of the left column on computers, it says how long ago it last synced; to see what another device just did, tap that line on phones, or the sync button at its right end on computers (the menu bar mini window has one at the top too), to sync now. When syncing is held up, the reason is there, like "Sync blocked: can't connect to the drive".
- The local mode card in "Settings" shows which drive it syncs to and when it last did, and the reason when something's wrong.
- The AI setup can sync to every device through the drive, see [AI](./ai); [settings that follow the account](./basics#prefs), like default reminders and the accent color, sync through it too.
- The data on the drive isn't encrypted: the drive's provider can see it.
- When the drive's password, key or address changes (say a new Nutstore app password), tap "Edit" in "Sync through a cloud drive"; syncing goes on. To use another drive, stop syncing first, then turn it on with the new drive.

### Stop syncing

Tap "Stop syncing" in "Sync through a cloud drive". The device keeps its data; later changes stay on it, and the drive is left alone. Before stopping, it downloads the attachments not yet on this device; if it can't, it says so and stops anyway, and those attachments won't open afterwards, so it's best to stop while online. Turning it on again replaces the device's data with the drive's.

## Let other devices connect {#lan}

The computer apps (macOS, Windows, Linux) on their own device can let phones, another computer and browsers on the same local network connect: no server or drive, and changes sync in real time. With a mesh network like Tailscale or ZeroTier, they can connect from outside the Wi-Fi too. The computer is their server: while it's off or offline, the others keep working offline, catching up when they reach it.

<img class="light-only" src="../../../../docs/images/en/steps-lan-light.svg" width="400" alt="Three steps: on the computer, turn on Let other devices connect in Settings → Local mode; click Add a device for a QR code and a pairing code; on the phone's sign-in page, tap Connect by QR code and scan it">
<img class="dark-only" src="../../../../docs/images/en/steps-lan-dark.svg" width="400" alt="Three steps: on the computer, turn on Let other devices connect in Settings → Local mode; click Add a device for a QR code and a pairing code; on the phone's sign-in page, tap Connect by QR code and scan it">

### On the computer

1. Open "Settings → Local mode" and turn on "Let other devices connect". When the system asks whether NextTodo may accept incoming connections, choose "Allow", or other devices can't connect.
2. Below is the computer's address, like `http://192.168.1.5:7878`. If another program uses the port as it turns on, a free one is picked; to keep a port of your choice, change it on the "Port" row.
3. Click "Add a device" for a pairing code, the address and a QR code. The pairing code works for 10 minutes, once; clicking "Add a device" again gives a new one.

<img src="../../../../docs/images/en/guide-lan-pair.webp" width="438" alt="The Add a device dialog: a note and the pairing QR code above, the address http://192.168.5.2:7878 and the pairing code below, each with a copy button, and Done at the bottom">

### On a phone

Tap "Connect by QR code" on the sign-in page and scan the code on the computer, and it's connected. If you can't scan, tap "Pairing code", fill in the computer's address and the pairing code, and tap "Connect".

<img src="../../../../docs/images/en/guide-lan-login.webp" width="270" alt="The sign-in page with Pairing code picked, the computer's address and an 8-character pairing code filled in, and Connect and Connect by QR code below">

If the phone is already used on its own, first tap "Use a server instead" in "Settings → Local mode" to get back to the sign-in page. The phone's own data stays on the phone, not merged into the computer's.

A browser on the same network can open the computer's address and use the web version with a pairing code.

### Once connected

- As with a server: changes sync in real time, offline changes catch up when online, and AI uses each device's own setup.
- It's just you, without shared folders; backup and restore are done on the computer.
- Connected devices are listed under "Connected devices"; "Sign out" disconnects one, which must pair again to come back. Turning off "Let other devices connect" disconnects them all; turned on again, they need no new pairing.
- Turn it on only on networks you trust: the connection isn't encrypted, so anyone on the network who can see its traffic can see the data. Connections from the internet are refused.

## Backup {#backup}

Without cloud drive sync, the data is only on the device: if the device is lost or broken, so is the data. Back up regularly, and keep the backup elsewhere, like a cloud drive or another computer.

1. Open "Settings", tap "Local mode" at the top, then "Backup".
2. Choose where to save it. The backup is named `NextTodo-Backup-<date>.tar`; `.db` files that earlier versions backed up can be restored too.

A backup has all tasks, folders, attachments, history and tokens, but not the AI setup or API keys.

## Restore

Replaces all of the device's data with a backup:

1. Open "Settings → Local mode", tap "Restore", and pick the backup file.
2. Confirm. The app restarts with the data as it was backed up.

The data from before isn't deleted: it stays in the app's data folder. Restoring isn't possible while syncing through a cloud drive: stop syncing first.

On a new device, choose "Use on this device" and restore the old device's backup to carry on.

When the app can't start, its page has a "Restore backup" button too.

## Use a server instead

Tap "Use a server instead" in "Settings → Local mode", and the app restarts on the sign-in page. The device keeps its data, to carry on with if you choose "Use on this device" again, but it doesn't move to the server by itself; to move it, see the next section. Cloud drive sync pauses while you use a server, and carries on when you're back on the device.

## Moving to a server and back {#move}

Backup files carry data between the device and a server:

- **Device → server**: first tap "Backup" in "Settings → Local mode"; after switching to the server and signing in, tap your account (avatar and name) at the top of the settings, then "Import backup", and pick the file. The data is added to the account as a new copy, leaving what's there alone, so importing one file twice makes two copies; an import can be undone.
- **Server → device**: tap "Export backup" in the same place; in local mode, tap "Restore" in "Settings → Local mode" and pick the file. It replaces the device's data.

An export has your own folders and tasks, with their attachments and done records; folders you share go along too, but without their members and assignees. Folders shared with you, history and tokens stay behind, so it isn't a backup of the whole server. An export can also be imported into another server or account.
