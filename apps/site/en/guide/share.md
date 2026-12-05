# Shared folders

When several people work on a project, share a folder with them: they can all see its tasks, subfolders and order, the owner chooses for each whether they can change it, and everyone's Next lists only what's theirs.

Sharing needs a server, and the others need accounts on the same server (see [Invite others](./server#invite)). It isn't available when using the app on the device.

<img class="light-only" src="../../../../docs/images/en/steps-share-light.svg" width="400" alt="Three steps: pick Share… in the folder's … menu and enter a username; they see it in Shared with me, and you pick Can edit or View only; a task with assignees is listed only in their Next">
<img class="dark-only" src="../../../../docs/images/en/steps-share-dark.svg" width="400" alt="Three steps: pick Share… in the folder's … menu and enter a username; they see it in Shared with me, and you pick Can edit or View only; a task with assignees is listed only in their Next">

## Share a folder

1. Choose "Share…" in the folder's "…" menu (or right-click it on a computer).
2. Type their username and click "Add" or press Enter. It takes effect at once, without their agreement; people added "Can edit".
3. Add more people if you like.

Once shared, the folder's icon shows two people, and the owner's and members' avatars appear on the right of its title; tapping them opens the sharing panel too.

- The top level can't be shared; a shared folder can't share its subfolders, nor go inside another shared folder.
- Dependencies between the folder's tasks and tasks outside it are removed; the sharing panel says beforehand how many.

## Can edit and view only {#roles}

In the sharing panel, the owner clicks "Can edit ▾" on a member's right and picks "Can edit" or "View only" from the menu; "Undo" on the bar changes it back.

- **Can edit**: like the owner, can see and change everything in it.
- **View only**: can see everything in it, but can't add, change, complete or delete anything, nor be an assignee. Changed to view only, they're removed from the tasks they were assigned.

## Shared with me

Folders others share with you are in a group of their own, "Shared with me": under the folder tree in the left column on computers, on the "Folders" page on phones. Each says who shared it.

When the owner lets you "Can edit", you can see and change everything in it: add, change, complete and delete tasks and subfolders, set their order, and assign them. Only the owner can rename the folder itself, change its color and icon, move or delete it, and manage its members.

With "View only", the title is headed "shared by Alice · View only", there's no add bar, and tasks open for viewing only. To change it your own way, choose "Copy…" in the folder's "…" menu to copy it into your own top level.

## Assignees

Tasks in a shared folder can be assigned to one person or several:

- Tick them on the "Assignees" row of the task's details, from the owner and the members who can edit.
- To set many at once, choose "Batch actions" in the folder's "…" menu, pick the tasks, and tap "Assignees".

A task with assignees shows their avatars on the right of the list. One without can be done by anyone who can edit.

## My tasks

Next, "Done" and reminders show only your tasks: your private ones, and those in shared folders you can edit that are unassigned or assigned to you among others; tasks in folders you can only view don't count. Tasks given to others don't bother you, but you see them in folder pages, the graph and search.

The calendar and the calendar widgets also list tasks others are on, paler and marked with the assignee, so you can follow along and remind them in time. They're in the [calendar subscription](./basics#ical) too, with the assignees after the title. If you'd rather not see them, turn off "Show others' tasks in the calendar" at the bottom of the sharing panel; it applies to that folder only, on all your devices, and the calendar then shows only your tasks from it.

<img src="../../../../docs/images/en/guide-share-calendar.webp" width="560" alt="The list for December 5 in the calendar: Measure the kitchen, which Alice is on, is paler and marked A on the right; at the bottom of the sharing panel is the switch to show others' tasks in the calendar">

Others' changes appear in real time, usually without a word, with two exceptions that concern you:

- Someone assigns you a task: "Alice assigned “Install the lights” to me".
- A task someone completed lets one of yours start: "Bob completed “Lay the floor tiles”, unlocking “Install the lights”".

Tap "View" on the bar to open the task. The bottom of a task's details says who added it and who changed it last.

## Moving in and out

Tasks and folders can move between shared and private folders. Dependencies only link tasks in one place (private tasks, or one shared folder), so moving in or out:

- removes dependencies on tasks outside;
- removes assignees who can't see the new place (moving into a private folder removes them all).

The bar says what was removed, and "Undo" puts it all back.

## Leaving and stopping sharing

- **A member leaves**: click "Leave shared folder" in the sharing panel. They no longer see the folder, until the owner adds them again.
- **The owner removes a member**: click "Can edit ▾" or "View only ▾" on their right in the sharing panel, and choose "Remove"; it can be undone.
- **Stop sharing**: the owner clicks "Stop sharing" at the bottom left of the sharing panel; no member sees the folder any more, and tasks lose their assignees. It can be undone.

When someone leaves, they're removed from the tasks assigned to them; their [AI](./ai) requests not yet done move to their own top level.

## Undo

Anyone who can see all of a change and is allowed to make it can undo it: if someone's agent got something wrong in a shared folder, you can undo it too. Only the owner can undo adding and removing members and changing their access; people who can only view can't undo changes in the folder.

## Let agents split up the work

[Connected agents](./agent) can manage shared folders too: a folder shared with you is written `@alice/Renovation`, and its tasks with the owner's numbers, as `@alice#42`. For example:

```sh
nexttodo share /Renovation bob              # share Renovation with bob
nexttodo share /Renovation carol --view     # share with carol, view only; an existing member is switched to view only, and back to can edit without --view
nexttodo add "Buy tiles" --folder /Renovation --assign bob
nexttodo edit @alice#42 --assign bob         # a task in a folder shared with me
```
