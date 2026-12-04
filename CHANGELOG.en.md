# Changelog

A section for each release, the latest first, the same as [CHANGELOG.md](CHANGELOG.md) in Chinese.

## 0.1.473 · 2026-12-01

### New features

- AI organize can apply its changes to a folder straight away, without confirming each; they can be undone afterwards.
- AI can keep several model setups to switch between at any time.
- Added AI usage, showing each call's tokens and time by period, kind and model.
- AI organize has quick prompts that fill in common requests with a tap; they sync with the account.
- Custom providers can use the Responses API format.
- Added "Tasks in folder colors", on by default: check circles and tasks in the calendar and graph take their folder's color, while states such as overdue and waiting keep theirs.
- Added gray to the accent colors.
- App reminders can show the first line of the description.
- The command line and agents can see AI usage and change the quick prompts; the agenda can start from an earlier day and list done tasks.

### Improvements

- Tap the description's text to edit it in place, and tap elsewhere to save; an empty description opens for editing with the details.
- AI add only adds new tasks; the parts of the text that change existing tasks can go to AI organize with a tap.
- AI organize can set, change and clear start times in a folder.
- The date picker can pick the month and year directly, and swipes between months on touch screens.
- Swiping the calendar on a phone moves the grid with your finger, and the next page slides in.
- Tapping an empty slot in the timeline only selects the hour; typing starts with "+", so the keyboard no longer covers the grid.
- The month view with titles keeps its header in place when scrolling down.
- On computers the calendar's month joins the title bar, and the month view fits the whole month on one screen.
- The calendar's and widgets' month views show 4 to 6 rows as needed, and the day-off and workday marks have a background.
- Titles that don't fit in the calendar's timeline and month views are cut off without an ellipsis; the same on Android's timeline widget and month widget (Android 12 and later).
- Swiping tasks left and right is off by default; in the settings choose complete or delete for each direction.
- On phones the quick add bar's buttons come and go with the keyboard.
- Turning off the privacy lock, changing the PIN and renewing the recovery code first ask you to verify it's you.
- Cloud drive sync fetches many changes at once more quickly, without updating the page one by one.
- Cloud drive sync tells failed authentication apart from refused access, with the status code.
- Android and desktop widgets follow the accent and folder colors; Android's notifications and reminder card follow the accent color.
- Android's month widget can go to the previous month and the next two, with done tasks struck through.
- Android's quick add card says where a task went when it closes.
- The Android widget list shows a fixed preview when it can't make one.

### Fixes

- Fixed Android widgets turning into another kind of widget after refreshing.
- Fixed Android's month widget not laying itself out again after being resized.
- Fixed Android's timeline widget cutting off hours and tasks with a large system font.
- Fixed the calendar's title being squeezed into a column on phones with a large system font.
- Fixed the grid showing through the top bar for a moment when switching to the timeline on phones.
- Fixed browsers' password managers filling the username into the search box.
- Fixed "New folder" not lining up with the folders' icons and names in the folder list.
- Fixed reminders in the Windows notification center not opening their task.
- Fixed the app crashing on Windows when opened again just after starting.
- Fixed Esc closing a dialog while picking characters in an input method.

## 0.1.429 · 2026-11-28

### New features

- Added dropping: a task you won't do can end and stay on record, no longer holding up its follow-ups.
- A due date can be within some days after the prerequisites are done.
- Reminders can go off from the due time, from the start, or at a set moment.
- Added the "Every official workday" repeat, following the Chinese mainland's days off and made-up workdays.
- The calendar shows festivals and solar terms, and marks the Chinese mainland's days off and made-up workdays.
- Added the calendar's timeline view, to see a week by the hour.
- The month view can show tasks' titles in its cells.
- The calendar can add tasks straight to the day picked, or hand them to AI, which puts what names no day on that day.
- Done times can be changed, to record the day a task was really done.
- Next can expand the chain of tasks after one in place.
- Added "Show in folder", to go from anywhere to a task's folder.
- The graph can quick add tasks.
- Added "Chain" to batch actions, linking the tasks picked in order.
- The description editor has checklist, bulleted list and numbered list buttons.
- Added exporting and importing backups, to move data between local mode and a server.
- Common settings such as default reminders, the accent color and the calendar's switches follow the account across devices.
- In local mode with cloud drive sync, the app shows when it last synced and can sync now.
- In local mode with cloud drive sync, the AI setup can sync through the drive, so any device that's on can organize.
- Accent colors can be your own.
- Folders can have colors of your own, and the preset colors are brighter and easier to tell apart.
- AI organize can set folders' colors and icons.
- AI and agents can write lunar dates, which the server works out.
- Added Android's quick add card, opened from widgets, the icon's menu, the quick settings and the system share sheet.
- Added Android's Week, Timeline and Month widgets.
- Widgets' look can be adjusted in the settings.
- Added desktop widgets, up to 6, staying on the desktop to show Next, the agenda, a week, a month, the timeline or a folder.
- The menu bar mini window can switch to the agenda, a week, a month and the timeline.
- The web and desktop apps have a send key setting for AI, which can send with Enter.

### Improvements

- Tasks in order sit together in a folder, each follow-up right after its prerequisite.
- Next sorts by the due dates of the follow-ups a task holds up, and points out a prerequisite due later than its follow-up.
- Next's groups can be collapsed; start times can count back from the due date.
- With today picked, the calendar lists overdue tasks first.
- In the details, the due time shows how long is left or how long it's overdue.
- After drawing a line in the graph, you stay in drawing mode for the next one.
- Dialog buttons stay at the bottom, reachable without scrolling.
- Picking a time starts at the nearest five minutes after now.
- A single line break in the description's preview shows as one.
- Tapping a title starts editing where you tapped.
- Picking prerequisites and follow-ups, the search box offers to add a new one.
- On phones in portrait, the quick add bar has two rows with a button to attach files, and images alone can go to AI.
- On computers, dropping files anywhere on a page with a quick add bar puts them in the bar.
- The path above a folder page can be tapped to go back to that level.
- Quick add remembers the folder picked last, or one set in the settings.
- Default reminders can be at a time of your own.
- Tasks AI makes take the default reminders too.
- The settings are grouped anew by topic.
- Cloud drive sync reads other devices' changes more quickly.
- The top bar on phones is shorter, showing more.
- The folder tree in the computer's left column remembers which folders are collapsed, and can expand or collapse all at once.
- The Next and Agenda widgets can shrink to one cell.
- From Android 15, the launcher's widget list shows the widgets' previews.
- Widgets on Android 11 and earlier have rounded corners too.
- Android's settings can open reminders' sound and vibration directly.
- When a page fails, a bar tells you, with the error's details to see and copy.

### Fixes

- Fixed edits to a title being lost when closing the details while editing it (by pulling down, going back, or switching to another task).
- Fixed AI setting things that have to wait until a day as their due date.
- Fixed attachments being lost when adding the original text after AI failed.
- Fixed Android widgets not showing the next time after a repeating task was done offline.
- Fixed AI failing altogether when the model wrote reminders in a format that wasn't accepted.
- Fixed Android in local mode not telling of updates when only the web app or the server was updated.
- Fixed a gray band in the system bars, with hard-to-see icons, on some Android phones.
- Fixed Esc not leaving the graph's drawing mode on computers.
- Fixed right-clicking a task selecting the text above it on computers.

## 0.1.329 · 2026-11-23

### New features

- Added the calendar, showing each day's due and done tasks by month or week, with lunar dates; the year view is shaded by how many tasks were done.
- Added the done record: each time a repeating task is done is noted, and can be seen in its details.
- Monthly and yearly repeats can follow the lunar calendar, and the date picker's month shows lunar dates.
- Repeating tasks can repeat until a set day, and are done after the last time.
- Added "Skip this time", to skip a repeating task once without counting it done.
- A task can have several reminders, and tasks with only a date can have reminders by the day.
- Added default reminders, added when a due date is first set.
- Added the daily digest: the app notifies you once a day, at a set time, of open tasks due today and overdue.
- Added "Hide notification content", which keeps tasks' titles out of the app's notifications.
- Added the privacy lock: the web and desktop apps lock after being idle for a while, and unlock with a PIN.
- Added the history page, listing 90 days of changes, with before and after for each part, to undo them, or to see only deletions.
- Folders can have a color and an icon.
- Added copying folders, with their tasks, attachments and dependencies.
- Added accent colors, from 7 presets.
- Added Android's Agenda widget, listing tasks that are overdue or due in 7 days.
- The command line and agents can copy folders, set folders' colors and icons, skip a time, and see the agenda and a batch's changes in detail.
- Servers using HTTP can be connected to.
- AI can use models running on the computer or the local network, such as Ollama; with a server, the admin turns this on.

### Improvements

- An app newer than its server asks you to have the admin upgrade it, and About shows the server's version.
- The cloud drive sync page links to a setup guide.
- The interface's wording is now consistently plain and written.

### Fixes

- Fixed repeating tasks being done twice when completed (also from notifications and widgets) while the list hadn't synced.
- Fixed a reminder coming back after completing its task from the notification and opening the app offline.
- Fixed catching up on an overdue task repeating by due date skipping past today and missing today's time.
- Fixed undoing a new folder also deleting the tasks and folders put in it afterwards.
- Fixed the command line's and agents' history leaving out start time changes and showing some repeating tasks' completions as "No change".
- Fixed tasks in the Next widget not turning red past their due time.
- Fixed "Use on this device" being out of reach on the sign-in page while the keyboard was up.
- Fixed the names on the left of a task's details being squeezed.
- Fixed a strip of the list staying above the quick add bar when switching from the settings to a folder on Android.
- Fixed AI's model name flickering when opening the settings.

## 0.1.287 · 2026-11-19

### New features

- Added attachments: tasks can have images and files, which every app can view and save.
- The command line and agents can add, read and delete attachments too.
- With "Read images" on, AI can read the images among the attachments.
- Added cloud drive sync: devices in local mode can sync through WebDAV (like Jianguoyun) or S3.
- Added the iOS app, with local mode and due reminders, installed with SideStore.
- Next can show only some folders' tasks, and the command line and agents can query by folder.
- A repeating task's last completion can be undone in its details.
- On computers, the left column and the details can be dragged wider or narrower.
- The desktop app's main window and menu bar mini window can be zoomed separately; the mini window starts a step smaller.
- Added the installer for Intel Macs.

### Improvements

- A repeating prerequisite done this time unlocks its follow-ups until its next start.
- Done tasks can be picked as prerequisites and follow-ups too.
- AI sets repeats for what the text says is done regularly.
- Folders' counts include open tasks in their subfolders.
- Bars that only tell a result go away after 3 seconds, and one with Undo goes away at the next change.
- With pop-up reminders on, Android shows reminders that came due while locked and weren't handled after unlocking.
- When the system keeps Android's local mode off the network, the app says why and offers to open the settings.
- Updating across several versions shows their changelogs together; opened from outside, as from a widget, the app shows it when you come back.
- Agents' and the command line's writes can be sent again with the same change ID without taking effect twice.
- Text on the pages lines up on the left, and guide links are underlined.
- Added the GitHub repository to About.

### Fixes

- Fixed the system bars covering the top and bottom bars on some Android phones.
- Fixed local mode not opening after signing out offline.
- Fixed changes possibly being lost when completing from a notification or widget timed out or was rate-limited.
- Fixed long values in the settings squeezing their names onto two lines.
- Fixed both options dimming when picking "Use on this device".
- Fixed closing the menu bar mini window bringing the main window to the front.

## 0.1.224 · 2026-11-16

### Fixes

- Fixed some servers not upgrading to the new version from the settings.

## 0.1.221 · 2026-11-16

### New features

- Added folder sharing, to split up work with others.
- Added the desktop app's menu bar mini window, to see and add tasks without opening the main window.
- Added AI notes, to give AI standing instructions for each folder.
- Start times can have hours and minutes.
- Android can write only some folders to the system calendar.
- Added the changelog, shown after updating.

### Improvements

- The widgets' "+" opens the app's quick add.
- The app starts faster.
- The Android installer is nearly half the size.
- About checks the server's latest version again when the admin opens it.

### Fixes

- Fixed widgets not showing with many tasks.
- Fixed tapping a widget's edge opening the add box by mistake.
- Fixed the reminder and repeat options being squeezed into a column on narrow phones.

## 0.1.201 · 2026-11-14

### New features

- Added start dates: tasks before their start date stay out of Next.
- Added batch actions, to complete, move or delete several tasks at once.
- Tasks and folders can be dragged into other folders, and on computers folders can be dragged to reorder them.
- Added "Keep recently done", leaving done tasks in place.
- Android notifications have Done and Snooze buttons, and pop-up reminders were added.
- Next and the widgets show a task's step in its order.
- Due times can be typed.
- New tasks can be added while picking prerequisites or follow-ups.
- The server has a command to reset a user's password.

### Improvements

- Added transitions when expanding, collapsing and switching.
- Menus are more compact with a mouse.
- Bars can be closed by hand.
- "Move to…" no longer offers the folder a task is already in.
- The graph notes the start dates of tasks not started yet.
- About shows the current version, and links to the QQ group.
- The widgets' "+" opens the add box directly.

### Fixes

- Fixed the desktop app showing reminders that had passed.
- Fixed the model list not loading without a model name.
- Fixed the time box being cleared after picking a time.
- Fixed number boxes not bringing up the number keyboard.

## 0.1.179 · 2026-11-12

### New features

- Reminders can be any time before.

### Improvements

- The settings page on computers is a single centered column.
- "Launch at login" is a switch.
- On macOS the window buttons line up with the top bar's, and no longer overlap in narrow windows.

### Fixes

- Fixed reminder times showing as decimals.
- Fixed large numbers being cut off in number boxes.

## 0.1.176 · 2026-11-12

### New features

- Monthly repeats can pick days of the month.
- Added "Every year" to repeats.
- The command line, MCP and AI support these repeats.

### Improvements

- The guide covers monthly and yearly repeats.

## 0.1.172 · 2026-11-12

### New features

- The admin can upgrade the server with one click in About.

### Improvements

- The deployment guide covers setting up with only a public IP.

## 0.1.170 · 2026-11-12

### New features

- Added repeating tasks.
- Added check-ins, to see how many times a repeating task was done.
- Android can write open tasks with a due date into the system calendar.
- AI organize can change due dates and repeats in a folder, and complete, move, delete and add tasks.
- The admin can see in About whether the server has a new version.

### Improvements

- The settings are a page of their own, with subpages by topic.
- Android widgets lay themselves out by size, and their text size can be adjusted.
- The due date panel is a month calendar, and the controls look the same.
- AI judges the order of tasks in a folder more accurately.
- The deployment guide covers Nginx and server panels.

### Fixes

- Fixed the list jumping while picking prerequisites or follow-ups.
- Fixed going back to the sign-in page when local mode couldn't open its data.
- Fixed Huawei phones without Google services not connecting to the server.
- Fixed an error when pasting text copied from apps like QQ.
- Fixed the view switch covering the details in narrow windows on computers.

## 0.1.145 · 2026-11-08

### New features

- Updates can be checked for by hand in About.

### Improvements

- AI no longer leaves out things the text mentions, and writes shorter descriptions.
- AI says why when it fails.
- Error messages are all in Chinese.

### Fixes

- Fixed AI failing with several tasks in order.
- Fixed models not being reachable in local mode with a fake-ip proxy on.
- Fixed installing the command line failing on macOS.

## 0.1.139 · 2026-11-08

### Fixes

- Fixed an error when installing the command line on macOS.
- Fixed AI leaving things out of short texts.

## 0.1.134 · 2026-11-07

### New features

- Added local mode, to use the app without a server or account, with backup and restore.
- Added AI organizing of existing tasks.
- The desktop app carries the command line, installed with one click.
- Launched the website and guide.

### Improvements

- Folders with many dependencies no longer lag.
- Prerequisites and follow-ups are picked folder by folder.
- AI writes descriptions in written style, and puts new tasks after the existing ones.
- Overlays and done tasks collapse with an animation.
- After the server is restored from a snapshot, devices download the data again by themselves.

### Fixes

- Fixed Enter confirming English in a Chinese input method submitting by mistake.
- Fixed the keyboard flickering when switching to AI on phones.
- Fixed long presses or swipes opening the folder menu by mistake on phones.
- Fixed a task collapsing early when completed, undone and completed again.

## 0.1.77 · 2026-11-04

### New features

- Added AI, which organizes a piece of text into tasks in order.
- Added the command line for macOS, Linux and Windows, which can install a skill for Claude Code and Codex.
- After making a token, the agent setup can be copied directly.
- Agents can change part of a description and query AI requests.
- When a task being edited is changed by another device or an agent, you can choose which version to keep when saving.
- On computers, drag to reorder and right-click for menus.
- Quick add's draft stays across page switches and restarts.

### Fixes

- Fixed Android widgets showing old data or tasks of another account.

## 0.1.59 · 2026-11-04

### New features

- NextTodo's first public release.
