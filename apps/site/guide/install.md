# 下载和安装

NextTodo 有 Android、iOS、macOS、Windows 和 Linux App，也可以不装 App，在浏览器里使用[网页版](#网页版)。下面的下载链接总是最新版。

## Android

要求 Android 8.0 及以上。

1. 用手机浏览器打开 [NextTodo-android.apk](https://github.com/JunieXD/NextTodo/releases/latest/download/NextTodo-android.apk)，下载安装包。
2. 下载完成后点开它。第一次安装从浏览器下载的应用时，系统会提示不允许安装未知来源的应用：点击“设置”，打开“允许来自此来源的应用”，返回后继续安装。各品牌手机的叫法略有不同。
3. 打开 NextTodo，[选择用法](./#modes)。

### 提醒 {#android-reminders}

要按时收到提醒：

1. 打开 App 的“设置 → 提醒”，按提示允许“通知”和“准时提醒”。
2. 小米、红米等使用澎湃 OS 的手机，还要在“设置 → 系统”里点“自启动和省电”一行的“打开设置”，允许自启动，并把省电策略设为“无限制”。

还可以按需要调：

- **铃声和振动**：点“设置 → 提醒”里“铃声和振动”一行的“打开设置”。
- **在屏幕顶部弹出**：澎湃 OS 上进“通知管理”，在“提醒”里打开“悬浮通知”。
- **弹窗提醒**：在“设置 → 提醒”里打开后，到点在屏幕底部弹出卡片；需要允许“显示在其他应用上层”（澎湃 OS 叫“悬浮窗”）。

<img src="../../../docs/images/guide-reminders.webp" width="270" alt="设置 → 提醒，“铃声和振动”一行右边是“打开设置”">

有通知、但没有声音或不弹出横幅的，多半是手机默认把新装 App 的通知设成了静音，见[常见问题](./faq#silent)。

### 桌面小组件 {#android-widgets}

长按手机桌面的空白处，选择“小组件”，找到 NextTodo，拖到桌面上。一共有五个：

- **接下来**：列出可做的事项，可以直接勾选完成；点右上角的 + 弹出添加框，键盘随即弹出。没联网时勾选先存下，联网后自动补上。默认是 4×2 的大小，可以拖动边框调整，最小 1 格：不到 3 格高时每项占一行、不显示文件夹，以便多放几项；更高时每项两行，第二行写着文件夹。也可以在设置里固定显示或不显示文件夹，见下面。
- **日程**：按天列出今天起 7 天截止的事项，最前面是已逾期的；重复的事项以后的每一次也列在那天，写着“以后的一次”。它只用来看：点一项打开详情，点标题“日程”打开日历。
- **一周**：选一天，看那天截止的事项，点圆圈即可完成，点 + 添加到选中的那天。
- **时间轴**：按钟点看一周截止的事项，点空着的格子添加到那个钟点，点上面的一天打开 App 里那天的时间轴。
- **月历**：按月看每天截止的事项，做完的划掉；点 ‹ › 翻到上个月、下个月和下下个月，点“今天”回到本月。

“接下来”和“日程”都能缩到 1 格，太小时收起勾选圆圈和按钮。

小组件跟着 App 的主题色，开着“事项用文件夹的颜色”时事项也用文件夹的颜色。在 App 的“设置 → 小组件”里还可以调背景颜色、不透明度、文字颜色和大小、标题栏，事项下面写不写文件夹（“文件夹”：自动、显示、不显示），截止写日期还是还有几天（“截止时间”：默认跟随“外观”里的“倒数日”），以及“一周”从今天起还是从本周第一天起。

每个小组件可以只看某些文件夹或标签，各管各的，不跟 App 里的“接下来”：在“设置 → 小组件”最上面的“桌面上的小组件”里点它，像“接下来”的筛选一样勾选。只选了一个文件夹、没选标签时，小组件的标题写这个文件夹的名字（“月历”的标题是月份，不变）。

### 快速添加 {#android-quick-add}

不打开 App 也能随手记一条，屏幕底部弹出添加框：

- 长按 NextTodo 的图标，选“快速添加”。
- 在控制中心加上“快速添加”开关。
- 在别的 App 里分享文字、图片或文件时选“NextTodo”。

发送后添加框收起，底部弹出一句提示：直接添加的告诉你加到了哪个文件夹，AI 添加的写着“已交给 AI 添加”，还没送到服务器的写着稍后添加。

手势、悬浮球、语音助手或自动化工具也能打开添加框，按工具能做的设：

- **能选“快捷方式”的**：选 NextTodo 的“快速添加”。
- **能打开链接的**：打开 `nexttodo://add`。要先填好文字，在后面加 `?text=要记的事`（文字按网址的规则编码，多数工具会自动处理），文字放进添加框后还要自己点发送。
- **只能选应用里某个页面（Activity）的**：选 `cn.juniexd.nexttodo.QuickAddActivity`。

### 写进系统日历 {#android-calendar}

在“设置 → 系统”里打开“写进系统日历”并允许读写日历，带截止时间的未完成事项就会出现在手机的日历里，只有日期的是全天日程。

- **写进哪个日历**：默认写进一个只在这台手机上的“NextTodo”日历，它是只读的。也可以在同一行换成 Google、小米等账号的日历，日程会随账号同步到云端；在日历里改了或删了，下次会按事项写回来。
- **跟着事项更新**：完成或删掉的事项会从日历里去掉。退出登录或改用服务器时，写进去的日程会删掉。
- **不带提醒**：提醒仍由 NextTodo 发出。

## iOS

要求 iOS 16.4 及以上（iPhone 8 及以后的机型）。

NextTodo 不上架 App Store，用 [SideStore](https://sidestore.io) 安装：它用你自己的 Apple ID 给 App 签名，不用花钱，也不用越狱。

1. 装好 SideStore：按 SideStore 官网的[安装指南](https://docs.sidestore.io/docs/installation/prerequisites)操作，需要用电脑装一次，同时会装上它要用的 LocalDevVPN。

   之后在 SideStore 里安装、更新和续签 App 时，都要先打开 LocalDevVPN。
2. 在 iPhone 上打开 SideStore，进“Sources”（软件源）页，点 +，填入下面的地址并添加：

   ```
   https://github.com/JunieXD/NextTodo/releases/latest/download/sidestore.json
   ```

3. 在这个软件源里找到 NextTodo，点击安装。
4. 打开 NextTodo，[选择用法](./#modes)。

::: warning 每 7 天续签一次
用免费 Apple ID 签名的 App 7 天后过期，过期后打不开，但数据还在。SideStore 会在后台自动续签；隔几天打开一次 LocalDevVPN 和 SideStore，在“My Apps”页点“Refresh All”最稳妥。

免费 Apple ID 同时只能装 3 个这样签名的 App，SideStore 自己算一个。
:::

### 提醒 {#ios-reminders}

第一次设了提醒后，App 会请求发送通知，点“允许”。到点即使没打开 App 也会弹出通知；长按通知可以直接“完成”，或推迟 15 分钟、1 小时、3 小时。

点了“不允许”的，到 App 的“设置 → 提醒”里点“允许”，在打开的系统设置里打开“允许通知”。

## macOS

要求 macOS 14 及以上。

1. 下载安装包，双击打开：
   - Apple 芯片（M1 及以后）：[NextTodo-macos-arm64.dmg](https://github.com/JunieXD/NextTodo/releases/latest/download/NextTodo-macos-arm64.dmg)
   - Intel 芯片：[NextTodo-macos-x64.dmg](https://github.com/JunieXD/NextTodo/releases/latest/download/NextTodo-macos-x64.dmg)

   不知道是哪种的，点屏幕左上角的苹果菜单 → “关于本机”：有“芯片”一行、写着 Apple M1 这类的是 Apple 芯片，有“处理器”一行、写着 Intel 的是 Intel 芯片。
2. 把窗口里的 NextTodo 拖进“应用程序”文件夹。不要直接在这个窗口里打开它，否则以后无法安装命令行。
3. 打开“应用程序”文件夹，双击 NextTodo。第一次打开时，系统会提示无法验证开发者：
   1. 点击“完成”关掉提示。
   2. 打开“系统设置 → 隐私与安全性”，在页面下方找到关于 NextTodo 的提示，点击“仍要打开”，按提示输入登录密码。
   3. 之后可以正常打开，不会再提示。

   出现提示是因为 NextTodo 没有向苹果付费做签名公证，不代表它有问题。

4. [选择用法](./#modes)。

### 菜单栏和小窗 {#mac-menu-bar}

关掉窗口后，NextTodo 仍在菜单栏里，继续同步和提醒；右键图标选“退出”才会退出。

点菜单栏的图标弹出小窗：看接下来要做的事，勾选完成、快速添加，不用打开主窗口；点顶上的名字可以换成“日程”“一周”“月历”“时间轴”或某个文件夹。

- **点图标打开主窗口**：在“设置 → 系统”里把“点击菜单栏图标”改成“打开主窗口”，小窗再从右键菜单的“快速添加”打开。
- **小窗快捷键**：在“设置 → 系统”里设一个，在任何应用里按下就能弹出小窗。
- **开机时自动运行**：在“设置 → 系统”里开启“登录时启动”。
- **字太大或太小**：在“设置 → 外观”里给主窗口和小窗分别选“界面大小”。

### 桌面小组件 {#desktop-widgets}

想把“接下来”、日历或某个文件夹一直摆在桌面上，在“设置 → 小组件”里点“添加小组件”，选“接下来”“日程”“一周”“月历”或“时间轴”；最多放 6 个，各看各的。

- 同样能勾选完成和快速添加，点顶上的名字换视图。
- 拖顶上一行移动，拖边缘改大小。
- 想让它一直在别的窗口上面，在视图菜单里勾上“置顶”。
- 外观在“设置 → 小组件”里调：背景颜色、不透明度、文字颜色和大小，事项下面写不写文件夹，截止写日期还是还有几天。
- 只看某些文件夹或标签：点它顶上的筛选图标，或在设置里点它那一行。每个小组件各管各的，不跟主窗口的“接下来”；看某个文件夹的不用筛选。
- 不要了，点设置里那一行右边的移除按钮，或在视图菜单最后选“移除这个小组件”。

## Windows

要求 Windows 10 或 11，x64。

1. 下载 [NextTodo-windows-x64-setup.exe](https://github.com/JunieXD/NextTodo/releases/latest/download/NextTodo-windows-x64-setup.exe)，双击运行。
2. 出现“Windows 已保护你的电脑”时，点击“更多信息”，再点击“仍要运行”。原因和 macOS 一样，安装程序没有付费签名。
3. 按提示完成安装，系统缺少 WebView2 时会自动下载。
   - 双击运行只装给当前用户，不需要管理员权限。
   - 要装给这台电脑的所有用户，右键安装程序选“以管理员身份运行”，以后更新时会请求管理员权限。
   - 已经装过的仍按原来的方式更新；要换一种装法，先在 Windows 设置里卸载原来的。
4. [选择用法](./#modes)。

### 托盘和小窗 {#windows-tray}

关掉窗口后，NextTodo 仍在任务栏右下角的托盘里，继续同步和提醒；右键托盘图标选“退出”才会退出。点托盘图标弹出小窗，用法和 [macOS](#mac-menu-bar) 一样。

- **点图标打开主窗口**：在“设置 → 系统”里把“点击托盘图标”改成“打开主窗口”。
- **小窗快捷键、登录时启动**：同样在“设置 → 系统”里设。
- **界面大小**：同样在“设置 → 外观”里调。
- **桌面小组件**：同样在“设置 → 小组件”里添加，见[桌面小组件](#desktop-widgets)。

## Linux

要求 x86_64。安装包有三种，按发行版选一种，装好后[选择用法](./#modes)：

| 安装包 | 适用的发行版 |
| --- | --- |
| [deb](#linux-deb) | Ubuntu 22.04、Debian 12 及更新的版本，以及基于它们的发行版 |
| [rpm](#linux-rpm) | Fedora 38、openSUSE Tumbleweed 及更新的版本 |
| [AppImage](#linux-appimage) | 其他发行版（如 Arch），要求 glibc 2.39 及以上，2024 年以后发布的版本大多满足 |

::: warning 只用一种安装包
AppImage 自带的网页组件可能比系统的旧，用过 deb 或 rpm 再换成 AppImage，会读不了之前留下的数据。Fedora 和 openSUSE 上请用 rpm，AppImage 在那里连不上 HTTPS 的服务器。
:::

### deb {#linux-deb}

下载 [NextTodo-linux-x64.deb](https://github.com/JunieXD/NextTodo/releases/latest/download/NextTodo-linux-x64.deb)，在下载目录里打开终端，运行：

```sh
sudo apt install ./NextTodo-linux-x64.deb
```

装好后在应用列表里打开 NextTodo。卸载时运行 `sudo apt remove next-todo`。

### rpm {#linux-rpm}

下载 [NextTodo-linux-x64.rpm](https://github.com/JunieXD/NextTodo/releases/latest/download/NextTodo-linux-x64.rpm)，在下载目录里打开终端，按发行版运行：

::: code-group

```sh [Fedora]
sudo dnf install ./NextTodo-linux-x64.rpm
```

```sh [openSUSE]
sudo zypper install --allow-unsigned-rpm ./NextTodo-linux-x64.rpm
```

:::

装好后在应用列表里打开 NextTodo。卸载时运行 `sudo dnf remove next-todo` 或 `sudo zypper remove next-todo`。

### AppImage {#linux-appimage}

下载 [NextTodo-linux-x64.AppImage](https://github.com/JunieXD/NextTodo/releases/latest/download/NextTodo-linux-x64.AppImage)，放到一个长期存放的目录（如 `~/Applications`），在那里打开终端，运行：

```sh
chmod +x NextTodo-linux-x64.AppImage
./NextTodo-linux-x64.AppImage
```

以后双击它就能打开。它不用安装，删掉这个文件就是卸载。

### 托盘 {#linux-tray}

关掉窗口后，NextTodo 仍在系统托盘里，继续同步和提醒。点托盘图标弹出菜单：

- “快速添加”弹出小窗，用法和 [macOS](#mac-menu-bar) 一样。
- “打开 NextTodo”回到主窗口。
- “退出”才会退出。

Ubuntu 和 KDE 直接显示托盘图标；Fedora 等原版 GNOME 要先装“AppIndicator and KStatusNotifierItem Support”扩展，没装时再打开一次 NextTodo 也能回到主窗口。

- **开机时自动运行**：在“设置 → 系统”里开启“登录时启动”。AppImage 换了位置的，从新位置打开 NextTodo，再把“登录时启动”关掉、重新开启。
- **界面大小**：同样在“设置 → 外观”里调。

Linux 上没有小窗快捷键和桌面小组件。

## 网页版

不装 App、不用服务器，打开[应用页](https://juniexd.github.io/NextTodo/app/)就能用，也适合先试试。

- 数据存在这个浏览器里，不能和别的设备同步，清除浏览器数据会一起删掉，请在“设置 → 本机模式”里定期备份。
- 手机上添加到主屏幕后点图标就能打开，断网也能用，页面上写着这个浏览器怎么添加。
- 微信、QQ 里打开的网页，数据会随清理缓存删掉，请点右上角的“⋯”换到浏览器打开。

连接服务器时，用浏览器打开服务器的地址，登录即可。这样的网页版可以安装成独立的窗口：Chrome 和 Edge 点地址栏右侧的“安装”图标；iPhone 和 iPad 的 Safari 点“分享 → 添加到主屏幕”。

网页版不弹出提醒，需要提醒的请用 App。

## 更新

Android 和电脑上的 App 会自己检查更新：

- **连接服务器时**：App 从服务器获取更新，服务器升级后随之更新。Android 平时只更新界面部分，下次打开时生效，需要换安装包时会提示；电脑上在后台下载，提示“重启”后生效。
- **在本机使用时**：App 从 GitHub 获取更新，有新版本时会提示：Android 每个新版本都要点“下载安装”换安装包，电脑上同样在后台下载、提示“重启”。

Linux 上的 App 不管哪种用法，都从 GitHub 获取更新。deb 和 rpm 版点“重启”时会要求输入管理员密码来安装；AppImage 直接替换原来的文件，它所在的目录要有写入权限。

iOS 的 App 不能自己更新：有新版本时会提示，到 SideStore 的“My Apps”页更新。

应用页和用 HTTPS 打开的网页版会自己检查新版本，在后台下载，底部提示“正在下载新版本，完成后自动刷新”；下载完后，等你离开输入框、关掉弹窗、改动都存好，自动刷新。添加到主屏幕的也一样。[直接用 HTTP](./server#http) 打开的网页版，刷新页面就是新版本。

版本号在“设置 → 关于”里查看：

- 点按“App 版本”（应用页和用 HTTPS 打开的网页版里是“网页版本”）可以立即检查更新，下方会显示检查结果；连不上服务器或 GitHub 时也会写明。
- 连接服务器的 Android 很少需要换安装包，所以安装包的版本常常比 App 版本旧。两者不同时，“App 版本”下方另写着安装包的版本。
