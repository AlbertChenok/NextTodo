# The basics

## Concepts

| Term | Meaning |
|---|---|
| Task | Something to do. It has a title, and can have a description, a due time, images and files |
| Prerequisite, follow-up | "B can be done only after A": A is B's prerequisite, B is A's follow-up |
| Ready | Its prerequisites are all done or dropped (or it has none), and its start time has come: it can be done now |
| Waiting | A prerequisite isn't over yet (done or dropped), or its start time hasn't come; shown in gray, marked "Waits for N" or "starts Nov 14" |
| Next | The home page, listing every ready task |
| Folder | Keeps projects apart, nested as deep as you like |

When something breaks down into steps that come one after another, write each step as a task and link them as prerequisites. Next then shows only the step to do now.

To see fewer tasks at once, tap the filter icon to the right of the Next title (left of "Done" on phones), and tick the folders to see under "Folders" (with their subfolders), like only "Work" on a computer. Untick "Top level" first, then tick the folders. Each device remembers its own, and the menu bar mini window on computers follows it; widgets on phones and computers each have their own, see [Home screen widgets](install.md#android-widgets). The calendar has a filter of its own, picked in its title row, apart from Next's.

For a folder of notes, templates and the like that aren't to-dos, tick "Hide from Next" in its "…" menu (or right-click it on a computer): it and its subfolders stay out of Next; a filter that picks it still lists them, and the calendar and reminders are as before. The setting follows your account, and in a shared folder it only affects you.

Next groups tasks by due time; tap a group's title to fold it, and again to unfold it. When a task has follow-ups not yet done, a down arrow sits at the right end of its row: tap it to list the chain after it right there, without going into the folder.

## Add tasks

Write the title in the add box and press Enter. The add box is at the bottom of the screen on phones, below the title on computers.

- Added in a folder, the task goes in that folder.
- Added in Next, it goes in the folder picked in the add box, by default the one last picked in Next; the calendar remembers its own. To always add to the same folder, choose "A fixed one" for "Quick add" in "Settings → Lists and adding", then pick the folder.
- New tasks go at the top of their folder; to put them at the bottom, choose "Bottom" for "Position" under "New tasks" in "Settings → Lists and adding".
- Text not yet sent stays in the box, even when you switch pages or close the app.
- Paste or drag images and files into the add box, and the new task takes them; see [Attachments](#attachments).
- Write `#morning` to give the new task a tag, see [Tags](#tags); write `@Renovation` to add it straight to the "Renovation" folder, without picking it first. At `#` or `@`, the tags and folders you have are listed: tap one to fill it in.

To write a long passage and have AI split it into tasks, see [AI](./ai).

## Edit tasks

Tap a task to open its details: on phones they slide up from the bottom, and can be pulled up to expand; on computers they're on the right, with a divider on each side between them, the left column and the middle: drag one to resize, double-click it to go back to the default width. In the details you can:

- Change the title.
- Write a description. Tap its text to edit it in place, with the cursor before the character tapped; tap elsewhere to save and see it laid out again. Descriptions support Markdown: lines starting with `- [ ] ` are checklist items, ticked with a tap; the buttons below the edit box turn lines into a checklist, a list or a numbered list.
- A description can link to a folder or file on a computer, like `[Files](D:\Files\Beijing)` or `[Downloads](~/Downloads)`: clicked in the desktop app, it is selected in Finder or Explorer (on Linux, its folder opens), never opened or run.
- Add images and files, see [Attachments](#attachments).
- Tap "Folder" to move it to another folder; tap the arrow at the right end of that row to open the folder it's in ("Show in folder" in the right-click menu does the same).
- Set a start time, see [Start time](#start-time).
- Set a due time and reminders, see [Due dates and reminders](#due-dates-and-reminders).
- Add or remove prerequisites and follow-ups, see the next section but one.
- To note something much the same, tap "Duplicate" at the bottom (or choose it in the right-click menu on computers): the copy comes right after the original, with the same description, attachments, dates, reminders and repeat, open, without prerequisites or follow-ups; then change its title and dates.
- Tap "Delete task" at the very bottom to delete it; if you no longer plan to do it, tap "Drop task", see [Drop](#drop).

## Attachments

Tasks can have images and files, like screenshots, receipts and contracts, each up to 20 MB.

- **Add**: tap "Add attachment" in the details' "Attachments" group: on phones take a photo, pick from the photo library or pick a file; on computers pick files, several at once if you like. On computers you can also drag files onto the details, or paste with ⌘ + V (Ctrl + V on Windows) in the details.
- **With a new task**: tap the paperclip in the add box (on phones take a photo, pick from the photo library or pick a file), or paste or drag files into the window on a computer, and the new task takes them when sent.
- **View**: tap an image to open the viewer; pinch or scroll to zoom, swipe left and right for the task's other images; on computers the arrow keys switch and + − zoom too. Tap other files to open them with the system's default app (Quick Look on iPhone, from which you can share them to other apps); in the web version, images, PDFs and text open in a new tab, and other files download.
- **Link in description**: choose "Link in description" in the attachment's "…" menu (or right-click it on computers), and a small tag appears in the description; tap it to open the attachment. While editing the description, paste or drag a file in to add it as an attachment and link it at the cursor.
- **More**: the same menu has rename, copy image (on computers), save to… ("Download" in the web version) and delete. Deleting can be undone.

You can add them offline too: they upload once online. JPEG photos are scaled down to 2560 pixels on the long side before uploading by default, and stripped of the place they were taken and other such information; PNG screenshots and other formats upload as they are. The admin can turn off "Compress images" in "Settings → Server" to always upload originals; used on the device, it's in "Settings → Attachments".

## Set dependencies

In the details:

- The "Prerequisites" section lists "This can start once these are done". Tap "Add prerequisite" and pick the tasks to finish first.
- The "Follow-ups" section lists "These can start once this is done". Tap "Add follow-up" to add.
- Tap the × on the right of one to remove that dependency.

When picking, tasks in the same folder are listed first; you can also go into other folders, or search at the top. Dependencies can cross folders. Tasks that would make a loop (A waits for B, and B for A) can't be picked.

If the task to link isn't written down yet, type its title in the search box and tap "New" at the top: it's created and linked, in the folder the panel is in.

You can also link them in the [graph](#graph).

Done tasks can be picked as prerequisites or follow-ups too, linking something with how it came about.

For linked tasks, Next and the widgets show which step it is out of how many after the title, like "2/5": along the dependencies, this task is step 2, and the longest chain has 5 steps. Tasks that can be done at the same time are the same step; done ones count as steps too, so the numbers stay put when you do them out of order.

## Complete tasks

Tap the circle on the left of a task to complete it. Then:

- It stays in place a moment before going.
- The tasks it unlocked appear in Next, and the bar says what it unlocked.
- "Undo" on the bar takes the completion back.
- The bar also says how long it took from adding to completing, like "Took 6 days 8 hours"; open the task, and there's a "Took" row below "Done" too. Under a minute isn't shown, nor for repeating or dropped tasks.

<img src="../../../../docs/images/en/guide-took.webp" width="560" alt="After ticking off Sort out the expense claims, the bar says it took 16 days 21 hours; in the task's details, a Took row below Done says the same">

On phones you can also swipe a row in the list to complete or delete it: off by default to avoid accidents; in "Swiping tasks" in "Settings → Lists and adding", choose "Done" or "Delete" for swiping left and right.

Tasks whose prerequisites aren't done can be marked done too (in real life, steps get skipped), after confirming once.

Done tasks are kept in "Done": at the top right of Next on phones, in the left column on computers. Tap the circle to make one open again.

If you remember to tick something off later (the meeting was yesterday, you tick it today), change the done time to when it was really done: open the task, tap the "Done" row at the end of the details, and change the date and time; the calendar and "Done" go by the changed time. Dropped tasks' "Dropped" can be changed the same way. For repeating tasks, tap a row in "Completions" to change the day of that completion.

To keep tasks you just completed in their folder a while longer, to compare against, set "Keep recently done" in "Settings → Lists and adding": the latest few done in a folder stay in place, struck through, and earlier ones move to the bottom.

## Drop

For things that didn't happen and won't, tap "Drop task" at the bottom of the details (or choose "Drop" in the right-click menu on computers). Unlike deleting, a dropped task stays, kept in "Done" and marked "Dropped", so you can see it was once there.

- It's no longer in Next, widgets or reminders, nor overdue; tasks after it no longer wait for it.
- When it has follow-ups not yet done, it asks whether to "Drop only this one" or drop the follow-ups with it.
- Dropping a repeating task ends it altogether, with no next time; to skip only this time, use "Skip this time", see [Repeating tasks](#repeating-tasks).
- Tap the circle to make it open again.

## Batch actions

To complete, chain, move or delete several tasks at once:

1. Choose "Batch actions" in the "…" menu at the top of a folder page. On computers you can also start by Ctrl-clicking a task (⌘ on a Mac).
2. Tap the tasks. On computers, Shift-click picks a range.
3. Tap an action button (at the bottom on phones, at the top on computers).

"Chain" links them in the order they're on the page, top to bottom, each waiting for the one before. "Batch actions" on the "Done" page reopens or deletes several at once. Every batch action can be undone in one step.

## Folders

- **New**: tap the "…" button at the top of a folder page and choose "New subfolder"; at the top level it's "New folder". On computers you can also right-click a folder in the left column.
- **Rename, move, delete**: in the same menu. Deleting a folder deletes the tasks in it too; it asks first, and can be undone.
- **Color and icon**: "Color and icon…" in the same menu, from 14 colors and 40 icons, or a color of your own; the folder list, the left column and the folder path under tasks show it, so you know the folder at a glance.
- **Copy**: "Copy…" in the same menu copies the folder with its subfolders, tasks, attachments and dependencies, handy for processes you go through again and again: put the price review, stamping and legal representative's signature a contract needs in a folder as a template, and copy and rename it each time. Tasks in the copy are all open, fixed dates stay as they were, and due dates "After prerequisites" are worked out afresh in the copy; copying can be undone.
- **Order**: on phones, long-press a row to pick it up and drag it; on computers, drag with the mouse. Tasks move only within what their dependencies allow: past that they spring back, and it says which task is in the way.
- **Drag into folders**: drag a task or folder onto a folder, and let go when that row changes color to move it in. On computers you can also drag onto folders in the left column; folders in the left column can be dragged to reorder them or move them into other folders.

Tasks in a folder are ordered by their dependencies, and the "track" on the left draws them: circles are the nodes on the track, and lines run from prerequisites to follow-ups.

## Tags {#tags}

Folders keep projects apart; tags sort tasks across folders: things for the morning, errands, calls. A task can have up to 10 tags.

- **Add tags**: write `Groceries #morning` in the add box, and the task is titled "Groceries" with the tag "morning"; all digits (like `#42`) is a task number, not a tag. Or tick them in the "Tags" row of the details, or add and remove them on the selected tasks in [batch actions](#batch-actions).
- **Filter**: in the filter of "Next" and the calendar, the "Tags" group comes first; pick some to see only the tasks with them. Save a filter you use often with "Save", and switch to it later at the top of the dialog.
- **Search**: write `#morning` in the search box to find tasks with that tag, alone or with other words, like `#morning call`.
- **Colors and the month view**: in "Settings → Tags", give a tag a color, and `#morning` in task rows takes it; turn on "Mark in the month view", and the month view writes the tag's name under the day a task with it is due; turn on "Countdown", and tasks with it show the days left till they are due, whether or not "Countdown" is on in "Appearance". New tags, renaming (to an existing name, merging the two) and deleting are here too.
- Tags go with the task: everyone in a shared folder sees the same tags, and those who can edit can add and remove them; colors, month view marks and saved filters are each person's own, [following the account](#prefs).
- In [AI organize](./ai), `#morning` in the text becomes a tag.

## Graph

Switch "List" to "Graph" at the top of a folder page to see the folder's dependencies as a graph.

- Drag to pan; on phones pinch to zoom; on computers swipe with two fingers on the trackpad to pan and pinch to zoom, or hold Ctrl and scroll the wheel to zoom.
- Tap a task to open its details and highlight the whole chain before and after it; tap again to close them.
- Tap "Link", then a prerequisite and a follow-up, to link them. Go on with the next pair, and tap "Done" when finished. Tap a line to delete it (after confirming).
- The "Show done" and "Include subfolders" switches choose which tasks are shown.
- The graph has an add box too, and tasks added there are drawn right in, ready to link.

## Due dates and reminders

Tap "Due" in the details and pick a date, adding a time if needed: from the list, or typed at the top, like 9:07.

Some things must be done within days after the step before, like claiming expenses within 30 days of getting the invoice: choose "After prerequisites" at the very top of the due time dialog, then set "Within" how many days (0 is the same day).

- While the prerequisites aren't done it has no due date, and the folder says "Within 30 days after prerequisites".
- The moment they're all done or dropped, the date is set, and from then on it's like any due time.
- Without prerequisites, or with them all done already, it counts from today; with a later start time, from the day it starts.
- Repeating tasks can't be set this way.

Reminders are on the "Reminders" row below "Due" in the details; tap it to pick as many as you like:

- **By the due time**: at the due time, or some minutes, hours or days before; or by the day, like "Day before 20:00" or "Due day 09:00", for tasks with a date only too. Paying a credit card bill on the 8th of each month, say: a reminder the evening before to check there's enough money, and another that morning to pay.
- **By the start time**: tasks with a [start time](#start-time) can remind at or before the start too, like 5 minutes before tickets go on sale at 8 pm.
- **At a set time**: once, at a time on some day, like the morning of December 15 to start writing the year-end review. Tasks without a due time can have it too; it only reminds, never making the task overdue or putting it in the calendar. On repeating tasks it reminds only once, not moving on with them.

For anything not in the menu, choose "Custom…". When the due or start time changes, the reminders counted from it move along.

Reminders you often use can be set as defaults in "Settings → Reminders", picked for you when a task gets a due time. In the phone and computer apps, the same page has three more:

- **Show description**: for things to see on time, like what to bring or an address written in the description; adds the description's first line to notifications.
- **Hide notification content**: keeps tasks off the lock screen from others' eyes; reminders say only "Task reminders", without the task's title or folder.
- **Daily digest**: each day at the time you pick (like 23:30 before bed), notifies you once of the open tasks due today and overdue, staying quiet when they're all done.

The phone and computer apps pop up reminders on time (the computer app must be running; with its window closed counts). On the computer, those due while it was off or the app wasn't running pop up when the app next starts, if within the last 72 hours. Tasks past their due time and not done turn red.

On Android, reminders pop up at the top of the screen:

- Tap "Done" right there, without opening the app.
- Or tap "Snooze" to put it off 15 minutes to 24 hours, only this time on this phone, without changing the due time.

If you're afraid of missing them, turn on "Pop-up reminders" in "Settings → Reminders": a card pops up at the bottom of the screen on time, staying until tapped; if the screen was locked at the time and it hasn't been dealt with, it pops up after unlocking. Tap "Got it" on the card to dismiss the reminder and its notification, with no more reminding.

On iPhone, the system pops up reminders too, without the app open. Long-press a notification to mark it "Done", or snooze it 15 minutes, 1 hour or 3 hours.

Notifications for tasks still waiting for prerequisites or their start time, and for set-time reminders on repeating tasks, have no "Done": tap to open the app and deal with them there.

How Next groups and orders tasks by due time: see [Order](#order).

### Email reminders {#email}

If you use only the web version, have no app on your phone, or the system keeps holding back notifications, reminders can also go to your email when connected to a server:

1. Open "Settings → Reminders" and turn on "Email reminders".
2. Fill in your email, tap "Send code", enter the 6 digits from the email, and tap "Verify".

<img src="../../../../docs/images/en/guide-email.webp" width="560" alt="Settings → Reminders, with Email reminders on and the email on the row below; the Verify email dialog has the email and a 6-digit code filled in">

From then on, each reminder also sends an email when it's due, with the task's title, when, and its folder, without the description. To change the email, tap the "Email" row. Emails pass through the server's sending mailbox and your email provider. If there's no "Email reminders" group, the server has no sending mailbox yet: ask the admin to set one up as in [Send email reminders](./server#mail). Used on the device, there are no email reminders.

## Start time

Some things can only be done after a certain time: a coupon you can claim only on the 1st of each month, a renewal possible only in the month before it expires, tickets on sale only from 8 pm. Tap "Start" in the details, pick a date, set the hour on the "Time" row if needed, and tap "Save":

- Until then it's not in Next or widgets, and it's gray in its folder, marked "starts Nov 14" or "starts 20:00"; it appears when the time comes. Tasks after it wait too. Without an hour it starts at 0:00 that day.

  <img src="../../../../docs/images/en/guide-start-time.webp" width="560" alt="In a folder, tasks whose start time hasn't come and tasks waiting for prerequisites are gray; the start time setting says that before it, the task isn't shown in Next or widgets">
- The start can't be after the due time: a due date without an hour counts to the end of that day; with both on the same day and both with hours, the start can't be later than the due. There's no reminder at the start time by default; if you want one, add one by the start time in "Reminders", see [Due dates and reminders](#due-dates-and-reminders).
- Tasks can be marked done before their start time too, after confirming once.
- With the due time on a fixed date, you can also choose "Before due" in "Start" and fill in "Days before", counting the start back from the due date; repeating tasks have it chosen when opened. Changing the due date later doesn't change the start; but each time a repeating task moves on, the start moves with it, keeping the same days before the due and the same hour: a renewal starting 30 days before it expires shows up 30 days before every year.

## Repeating tasks

Things done regularly, like the weekly meeting or the monthly rent, need setting up only once. Tap "Due" in the details, pick the date, then pick in "Repeat":

- Every day, every weekday (Monday to Friday), every official workday (by the public holidays of the region picked in "Settings → Appearance → Holidays": without days off, with the weekends made workdays; the region is kept as it is set, and changing the setting later doesn't change it; one not mainland China's is named, like "Every official workday (Hong Kong)"; not listed when Holidays is "None"), every week, every month, every year;
- "Custom": every few days, weeks or months, like every 2 weeks or every 30 days. Repeating by week, you can pick several days on the "Days of the week" row, like Monday, Wednesday and Friday; by month, pick days on the "Days of the month" row, like the 1st and 15th.

Tapping a repeating task's circle doesn't complete it: it moves the due time on to the next time (marking it "Done today" when that's tomorrow or later), the bar says "Next time: …", and "Undo" takes it back; once the bar is gone, tap "Undo the last completion" at the bottom of the details. "Next time from" counts the next time in one of two ways:

- **Due date** (the default): keeps to the schedule. Tick off Monday's weekly meeting on Wednesday, and the next is still next Monday. Tick off a missed time later, and the next is today at the earliest: learning words every day, ticking off yesterday's today leaves today's to do.
- **Done date**: counts from the day you tick it. Change a filter every 30 days, 5 days late, and the next is 30 days later.

For a time you missed and won't make up, tap "Skip this time" at the bottom of the details or in the right-click menu: it moves on to the next time without counting a completion.

To move just this time (this week's meeting on Wednesday instead), change the due date. If later dates would change too, saving asks "This time only?": "This time only" keeps next week on Monday; "All future times" moves the rest to the new day.

With days of the week or month picked, the next time is the nearest one after: writing a daily report every weekday, tick it off on Friday, and the next is next Monday; claiming coupons on the 27th and 28th of each month, tick it off on the 27th, and the next is the 28th. Days like the 31st fall on the last day of shorter months, so picking the 31st means the last day of every month.

### By the lunar calendar

For lunar birthdays, the Mid-Autumn Festival, the 1st and 15th of lunar months and the like, choose "Every month" or "Every year", then turn on "By lunar calendar":

- In the month calendar for picking dates, each day has its lunar day below it, with the month written on the first day, so you needn't look it up elsewhere.
- To pick a day some months ahead, tap the month at the top of the calendar to pick a month first, then the day; on phones you can also swipe left and right between months.
- The "Days of the month" row turns into lunar days 1 to 30, by default the lunar day of the due date; pick several if you like, like the 1st and 15th. Short lunar months have no 30th, so the 30th falls on the 29th: for "every Lunar New Year's Eve", pick the 30th of the 12th month.
- Repeating every year by the lunar calendar lands in the month of the same name each year; a birthday in a leap month is kept in the month of the same name from then on.
- Menus and details write them as "Every year on lunar 八月十五" or "Every lunar month on 初一, 十五": lunar dates are written in Chinese.

### Repeat until

For plans with an end, like a practice test every day until the day before the exam, pick that day (included) in "Repeat until" below "Next time from"; the default is "Forever".

- When the last time is done, the task is done, going into "Done", and the bar says it's done for the last time. The last time counts as a check-in too.
- After that day, a last time not yet ticked off shows as overdue as usual, without completing itself. Ticking it off still counts; if you'd rather it didn't, tap "End repeat and complete".
- Tasks after it can be done for good once the last time is done: like "Take the exam" after "A practice test every day".
- The due date can't be after the repeat-until day.
- If the last time was ticked off by mistake, tap "Undo the last completion" at the bottom of the details, and it goes back to repeating.

### Check-ins

For long-term things with no due date, like reading a book or practicing an instrument, repeating tasks make check-ins: choose "Repeat: every day" right in "Due" (the date is today by default). Tap the circle each day you do it: the task is marked "Done today", and opens again the next day; the "Done" row in the details keeps count of your check-ins, and opens the completions: the day each was done, the day it was due, and how many days late or early.

When it's all done, tap "End repeat and complete" at the bottom of the details (or in the right-click menu on computers): it loses its repeat and goes into "Done". This doesn't count as a check-in.

Once a repeating task is done this time, tasks after it can be done; when its next time comes (from the start time if it has one, else from the due date), they wait for it again. Learning words before reading every day, say: once the words are done, reading appears in Next; the next day, the words come first again. Making up yesterday's today, today's words are still to do, and reading still waits.

## Calendar

To see tasks by date: tap "Calendar" in the bottom bar on phones; on computers it's below "Done" in the left column.

- Switch between month, week, year and timeline at the top right; this device remembers which. The week view shows only this week, leaving more room for the list below; the year is 12 small month calendars, a cell per day: tap one to go back to that day's month. When the day picked isn't today (in the year view, when the year isn't this year), a "Today" appears at the top right to go back.
- Each day in the month calendar has its lunar day, or the festival or solar term when there is one; days off are marked "H", and weekends made workdays "W". Whose public holidays is picked in "Settings → Appearance → Holidays", mainland China's by default, or "None"; the lunar calendar and the first day of the week are set in "Appearance" too. The dots below are the tasks due that day, later times of repeating tasks included; overdue ones are red.
- Days you completed tasks on are colored, darker the more you did, so you can see at a glance which days moved things forward.
- In the month view, tap the "Show titles" button on the month's row to write each day's tasks right in the cells.
- The timeline lays out a week by the hour: tasks with a time are drawn at that hour, and those with only a date in the "All day" row at the top. Tap an empty spot to select that hour or half hour, and a "+" box appears in the cell: tap it to start typing, and the task is due then; tapped the wrong spot, just tap another.
- In the month and week views, tap a day to list the tasks due and done that day below, with the overdue ones first when today is picked; tasks added in the add box then are due on that day. Tasks due can be ticked off as usual; later times of repeating tasks say "A later time", and completions say "Done once" and how many days late; tap any of them to open the task.
- The calendar's add box has ✦ too, for [AI add](./ai): days the text names are kept; without a day, tasks are due on the day picked (at the hour picked, in the timeline); with only an hour, at that hour on the day picked.
- On phones, swipe left and right for other months (weeks, years); on computers, click ‹ ›, or move the day picked with the arrow keys.
- Tasks others are on in shared folders are in the calendar too, paler and marked with the assignee; see [Shared folders](./share#my-tasks).

### Subscribe in other calendar apps {#ical}

To see due dates in the iPhone's or Mac's Calendar, Google Calendar or Outlook, make a subscription link:

1. Open "Settings → System", click "Create subscription link" in the "Calendar subscription" group, give it a name (like "iPhone"), and click "Create".
2. Copy the link and subscribe to it in the calendar app: on iPhone, iPad and Mac, tap "Subscribe in a calendar app" right there; in Google Calendar on the web, choose "From URL" under "Other calendars"; in Outlook, choose "Subscribe from web" under "Add calendar".

<img src="../../../../docs/images/en/guide-ical.webp" width="560" alt="Settings → System → Calendar subscription: naming a new subscription link iPhone; once made, the link is shown with how to add it to Google Calendar and Outlook below">

- The calendar app fetches it regularly, following changes to tasks. In the calendar app they can only be looked at, not changed, and don't remind you again.
- It lists tasks due from 3 months ago to 6 months ahead; repeating tasks are listed each time, and done ones have "✓" before the title.
- The link is shown only this once. Anyone with the link can see your tasks, so don't send it to others; when it's no longer needed, or has leaked, click "Revoke" on its row in "Calendar subscription".
- Google Calendar and Outlook fetch it from their servers, so task titles pass through them, and they may update only every few hours; Calendar on iPhone and Mac lets you set how often it refreshes.
- It needs a server. Used on the device, a link can be made only when a computer has [Let other devices connect](./local#lan) on, and the calendar app must be on the same network as the computer to fetch it; Google Calendar and Outlook fetch from their servers, and can't reach such links.

## Search

- On computers: "Search" in the left column.
- On phones: the search box at the top of the "Folders" page.

It searches every folder's tasks by title and description, with each result marked with its folder.

## Undo

After completing, deleting, moving and the like, the bar at the bottom of the screen has "Undo": tap it within a few seconds to take it back. When you make another change, the bar goes at once, as what it would undo is no longer the latest change. Changes agents make show such bars too.

Missed the bar, or want to take back something earlier? Find it in [History](#log). If you don't need the bar, turn off "Notice" under "Undo" in "Settings → Lists and adding" and undo from History instead; changes agents make still show it.

## History {#log}

"Settings → History" lists every change in the last 90 days, whichever device made it, by you or by an agent; others' changes in shared folders are there too.

- Grouped by day, newest first. Each says what changed, with who did it, the time and the batch number in small print below.
- Tap "Undo" on the right to take that one back: only what it changed goes back, and later changes stay; if what it changed is gone or already changed back, it says "No change", and when undoing fails it says why. Ones already undone say "Undone".
- Tap elsewhere on one to open its "Change details": each task, folder, attachment and so on it changed is listed, with each change before and after, like the due date it moved from and to, or what the description said. Things added or deleted are listed with what they held then.
- Switch to "Deleted" at the top to see only the changes that deleted tasks, folders or attachments, to get back what was deleted by mistake.

Connected to a server, it needs a connection.

## Appearance

In "Settings → Appearance" you can set:

- **Language**: Follow system, 简体中文, English.
- **Theme**: Follow system, Light, Dark.
- **Accent color**: Emerald (the default), grass green, cyan, blue, indigo, purple, pink, gray, or "Custom" for your own.
- **Tasks in folder colors**: on by default. Check circles, the calendar's dots and ready task blocks, and ready nodes in the graph take their folder's color, showing at a glance what kind each is; overdue and waiting ones keep the colors that show their state. Folders without a color take their parent's, and the accent color when none has one.
- **Countdown**: when on, due dates of tasks not done read "20 days left" or "3 days overdue"; today, tomorrow and yesterday stay as they are, and the details still give the date.
- **Calendar**: whether the week starts on Monday or Sunday, whether it shows lunar days, "Holidays" and "Timeline view".

The language, the accent color, tasks in folder colors, countdown and these calendar settings [follow the account](#prefs); the theme follows the device.

On Android and iPhone you can also change the home screen icon in "App icon": 8 colors and black and white, each on a dark or white background. With "Follow accent color" on, the icon changes with the accent color; a custom accent color takes the nearest. On Android it changes after you leave NextTodo, and some launchers move the icon elsewhere; on iPhone the system pops up a note when it changes.

<img src="../../../../docs/images/en/guide-app-icon.webp" width="270" alt="Settings → Appearance: two rows of icons in the App icon group, dark backgrounds above and white below, with the Follow accent color switch beneath">

## Settings that follow the account {#prefs}

These settings are kept in the account: changed on one device, the others follow, with no need to set each one:

- Default reminders.
- The language, the accent color, tasks in folder colors, countdown.
- The calendar's "First day of the week", "Lunar calendar", "Holidays" and "Timeline view".
- "Keep recently done".
- Quick add's "Add to" and its fixed folder, and the position of new tasks.
- "Show others' tasks in the calendar" in the sharing panel.
- [Tags'](#tags) colors and month view marks, saved filters.
- The quick prompts of [AI organize](./ai#tidy), whether AI organize keeps the pictures it has read, and the [AI setups](./ai) when "Storage" is "Sync to the server" or "Sync to the cloud drive".

Connected to a server, they're kept on it; used on the device, they sync with the drive when syncing through one, and stay on the device otherwise.

- Other settings are set on each device, like the theme (light or dark), the interface size, widgets, notifications and the privacy lock.
- Changes made offline catch up when online, though AI setups need a connection to save; when two devices change the same setting, the one reaching the server (or drive) later wins.
- Changes to these settings aren't in the history, and can't be undone.

## Privacy lock {#lock}

Others sometimes use your work computer? Turn on the privacy lock in the web and computer versions, and NextTodo locks itself when you're away a while, unlocked with a PIN when you're back.

1. Open "Settings → Privacy lock" and turn on the switch.
2. Enter a PIN of 4 to 6 digits, then again.
3. Note the recovery code shown (in a password manager, say), and click "I've saved it".

- It locks after 5 minutes idle by default, which can be 1, 15 or 30 minutes, 1 hour or a custom time instead, or "Never". The desktop app starts locked by default; turn off "Lock when the app starts" if you'd rather it didn't. To lock at once: on computers, click the lock beside your avatar in the left column, or "Lock" in the menu of the computer app's menu bar (tray) icon.
- While locked, reminders pop up as usual, saying only "Task reminders", not what they're about.
- Turning off the privacy lock, changing the PIN and getting a new recovery code all need the current PIN first (or the recovery code, or the account password), so no one can turn it off or switch it to their own while it's unlocked.
- Forgot the PIN: tap "Forgot the PIN?" on the lock screen and enter the recovery code; when the account has a password, you can also tap "Unlock with the account password" and enter it (in local mode, and on devices paired to a computer, there is none: only the recovery code works). Then set a new PIN.
- After 5 wrong PINs in a row, the lock screen switches to the recovery code, and the account password, when there is one, works there too.
- The privacy lock is on this device only: other devices turn it on for themselves. It only keeps others from looking, without encrypting the data.
- Opened over `http://` (except `localhost`), the web version can't use the privacy lock: open it over `https://`.

### Lock and unlock from another device {#remote}

Forgot to lock your computer, or want to leave it open for someone to look at? A tap on your phone does it.

- The web and desktop apps show up on the account's other devices, in "Settings → Privacy lock" under "Other devices", saying whether they're locked, or "No privacy lock" for those without one; tap "Lock" or "Unlock". The phone apps have no privacy lock: their settings show "Privacy lock" only when there are such devices, with just this group in it.
- One without the privacy lock can be locked too: its lock screen has no PIN; unlock it with the account password, or tap "Unlock" on another device. Local mode has no account password, so there devices without the privacy lock are not listed.
- **Lock**: a device that is offline locks once it is back online. Its lock screen reads "Locked from iPhone" (the name of the device that locked it).
- **Unlock**: the device unlocks at once, with no PIN, then says "Unlocked from iPhone". An unlock that hasn't reached it within 2 minutes of the tap is void, so that a device coming online much later doesn't unlock with no one there.
- Connected to a server, it takes a second or two; syncing through a cloud drive, it waits until that device next reads the drive, usually within half a minute.
- Agents can do it too (with a read-write token): `nexttodo devices` lists these devices, `nexttodo lock <name or ID>` locks one, and `--unlock` unlocks it.
- Signing out takes the device off the list; one left behind after clearing the browser's data or uninstalling the app can be removed: tap it and choose "Remove from the list".

With neither the recovery code nor the account password, clear the data of NextTodo's web part on this device, and the lock is gone. Data already synced to the server, and tasks kept by the computer version used as "Use on this device", aren't affected; what goes with it: this device's settings like the theme, changes not yet synced to the server (made offline, say), and text and attachments in quick add not yet added. So go online first and let the changes sync before clearing. Connected to a server, you need to sign in again afterwards.

- Browsers: in the browser's site settings, delete the NextTodo site's data (cookies and site data).
- Mac computer version: quit NextTodo, press ⇧⌘G in Finder, go to `~/Library/WebKit/cn.juniexd.nexttodo`, move this folder to the Trash, then open NextTodo.
- Windows computer version: quit NextTodo from the tray icon's menu, press Win + R, enter `%LOCALAPPDATA%\cn.juniexd.nexttodo`, delete the `EBWebView` folder in it, then open NextTodo.

## Rules easy to miss

These rules don't always show in the app; check them when you wonder "where did it go?" or "why is it here?".

### Dependencies

- Next lists only ready tasks. Tasks still waiting for prerequisites aren't listed in Next on their own: in their folder they're gray, marked "Waits for N", appearing once the prerequisites are all done or dropped. Tasks whose start time hasn't come are the same, appearing when it comes.
- Prerequisites in other folders count too. A task moved to another folder takes its dependencies with it.
- When a done task is opened again, the tasks after it that were ready go back to waiting.
- Deleting a task deletes its dependencies with it; undoing the deletion brings them back too.
- Dependencies that would make a loop (A waits for B, and B for A, or round a few steps and back) can't be added.

### Order

- Next groups tasks by due time: overdue, today, within 7 days, later, and no due time.
  - Tasks with due times go from earliest to latest, and a date without an hour counts as the end of that day.
  - A task holding up a follow-up with a due time is grouped and ordered by the earlier of its own due time and its follow-up's: with the report due Nov 28, "Look up sources", without a due time, is ordered by Nov 28 too, its row saying "Follow-up Nov 28". One with its own due time, but later than its follow-up's, goes by the follow-up's too, with "Later than follow-up" after its due time, most likely set wrong. This only affects order and hints: it doesn't set a due time, put it in the calendar or remind you.
  - Tasks without due times follow the order of their folders in the left column, top to bottom, and within a folder the order you dragged them in.
  - Next can't be reordered by dragging.
- In a folder, tasks are ordered by dependencies first, with linked ones together:
  - Follow-ups come right after their prerequisite, one chain finished before the next task; one with several prerequisites follows whichever of them is last.
  - Dependencies through other folders count too (A waits for X outside, which waits for B: A goes below B), until the task between is done.
  - Tasks without prerequisites, and follow-ups of the same prerequisite, keep the order you dragged them in.
- Done tasks go to the bottom of the folder, the latest first.

### Due dates and reminders

- A due time can be a date only; such tasks can remind by the day (like Day before 20:00); reminders some minutes before need an hour first.
- Tasks past their due time and not done turn red; those due today turn orange.
- On phones, the system pops up reminders on time without the app open; on Android, without "Exact reminders" allowed, they may come a few minutes late. Tapping "Done" on a notification counts even offline: Android catches up once online, iPhone the next time the app opens. On computers the app must be running, with its window closed and only in the menu bar or tray counting.

### Sync, undo and deletion

- Everything takes effect on this device at once, without waiting for the network. It works offline as usual, syncing once online.
- If a task's title or description is changed elsewhere (another device or an agent) while you're editing it, saving pops up a dialog to keep theirs or overwrite it with yours.
- "Undo" on the bar can be tapped only for the few seconds it shows, and the bar goes as soon as you make another change. Undoing changes back only what that change changed; later changes stay. If a repeating task was ticked off by mistake, "Undo the last completion" at the bottom of the details still works after the bar is gone.
- Deleting a folder deletes its subfolders and tasks with it, and can be undone too.
- Data used on the device and on a server are kept apart: switching doesn't carry it over by itself; carry it with a backup file, see [Moving to a server and back](./local#move).
