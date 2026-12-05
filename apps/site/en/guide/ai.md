# AI

Hand AI a long passage you jotted down, and it turns it into one task or several: titles, descriptions, start and due times, reminders and dependencies are filled in, as are repeats the text mentions (like "team meeting every Monday") and lunar days (like "the 15th of the 8th lunar month"); tasks with a due time get this device's default reminders when the text doesn't say how to remind, and nothing in the text is lost. Screenshots and photos can go along too. AI can also organize the tasks already in a folder.

NextTodo doesn't provide AI: it uses an API key you get from a model provider, who charges by usage.

## 1. Get an API key {#key}

An API key is a string of characters (usually starting with `sk-`) that lets you use a provider's models. Keep it to yourself. Pick any provider:

| Provider | Console | Notes |
|---|---|---|
| DeepSeek | [platform.deepseek.com](https://platform.deepseek.com) | Usable from mainland China |
| Qwen | [Alibaba Cloud Model Studio](https://bailian.console.aliyun.com) | Usable from mainland China |
| OpenAI | [platform.openai.com](https://platform.openai.com) | Needs a payment method from outside mainland China |

The steps are much the same:

1. Sign up and sign in to the provider's console, verifying your identity or topping up as it asks.
2. Create a key on the console's "API Keys" page.
3. Copy it right away and keep it safe: most providers show the full key only when it's created.

Other providers with an OpenAI-compatible API work too: choose "Custom" and fill in its API URL and model name. For those that offer only `/responses`, not `/chat/completions`, switch "API format" to "Responses".

### Models on your own computer {#ollama}

Models running on your own computer, like Ollama and LM Studio, have OpenAI-compatible APIs too. Choose "Custom" for the provider:

- **API URL**: `http://<address>:11434/v1` for Ollama, `http://<address>:1234/v1` for LM Studio.
- **API key**: they don't check it; write anything, like `ollama`.
- **Model**: click "Fetch the list from the API" and pick a model you've downloaded.

What address to write depends on who reaches the model:

- **Used on the device**: the app reaches the model itself. Write `127.0.0.1` when the model is on the same computer, or the other computer's LAN IP when it's on another one on your local network. Ollama accepts only connections from its own computer by default: on that computer, set the environment variable `OLLAMA_HOST` to its LAN IP (like `192.168.1.10`). Ollama has no password, so don't let it listen on a public address.
- **Connected to a server**: the server reaches the model, and can't reach one on your phone or computer. The model must be on the server's machine or its local network, with the address as seen from the server; the admin must allow it first, see [Models on the internal network](./server#lan-model).

Small models don't always answer in the format asked: click "Test" before using one.

## 2. Set it up in NextTodo

1. Open "Settings → AI" and click "Add setup".
2. Choose the provider, and the API URL and model are filled in. "Name" can stay empty, showing the provider's name.
3. Paste the API key into "API key".
4. Click "Test": success means the setup is right; on failure it shows the provider's reason, like a wrong key or no balance left. The test also tries whether the model can read images, turning "Read images" on or off to match; see [Attachments and images](#images).
5. Click "Save".

<img src="../../../../docs/images/en/guide-ai-config.webp" width="270" alt="Settings → AI → Add setup, with DeepSeek as the provider">

You can add several setups, like a free one and a better one. Tap one in the list to switch to it; the one in use is ticked. Tap "›" at the end of a row to change or delete it.

Below the list is "Storage", shared by all setups:

| Storage | Keys kept | When AI runs |
|---|---|---|
| This device only | On this device | While this device is online |
| Sync to the server (connected to a server) | On the server, encrypted | Once sent, the device can go offline; the server runs it |
| Sync to the cloud drive (used on the device, [syncing through a cloud drive](./local#drive)) | On every device and the drive, not encrypted | On any device that's open |

Used on the device without cloud drive sync, only "This device only" is possible. Choosing "Sync to the cloud drive" asks once to confirm: the device has no key to encrypt with, so API keys go to the drive unencrypted, and anyone who can read that folder on the drive can see them. When syncing stops, the setups on this device are deleted: fill them in again to use them.

"Sync to the server" needs the server to have an encryption key set, see [Deploy a server](./server#ai). Going back from syncing to "This device only", the API keys on the server or the drive can't come back: fill them in again for each setup on this device.

The higher the "Thinking effort", the more careful AI is, and the slower and more costly.

To see how many tokens you've used: the "Usage" group on the same page has the calls and tokens of the last 30 days; click "Calls" to filter by time, kind and model, and see each call's input and output tokens, time taken and output speed, kept 90 days. NextTodo doesn't estimate costs: the provider's bill is what counts. In local mode with cloud drive sync, each device lists only its own calls.

## 3. Turn a passage into tasks

1. Tap ✦ in the add box to switch to AI add.
2. Write what you need to do, as it comes to you, as long as you like. Enter makes a new line by default.
3. Tap the send button. In the web version and the computer apps, Ctrl + Enter (⌘ + Enter on macOS) sends too; to send with Enter, set "Send key" to "Enter" in "Settings → Lists and adding", and Shift + Enter makes a new line.

No need to wait once sent: an "AI at work" row appears at the top of the list, turning into tasks when done, and the bar says how many were added. If you don't like them, tap "Undo": the text is still there, to change and try again.

When it fails, the row says why. Tap it to try again, change the text and try again, or "Add as written" as one task.

AI add only creates tasks. Sentences in the text that change, complete or delete existing tasks (like "delete buy milk" or "move the weekly meeting to Thursday") don't become new tasks: they stay on that row alone, saying "Only new tasks can be added here; to change existing ones, use AI organize". Tap "Have AI organize tasks" to hand them to this folder's [AI organize](#tidy), where you can change them before sending.

What's sent to the provider:

- The text, the time it was sent, the folder's path and the [AI notes](#notes) used.
- The numbers, titles, due times and dependencies of the folder's open tasks (up to 50), so AI can put new tasks after existing ones. Existing tasks' descriptions aren't sent.
- In a shared folder, also the display names and usernames of the owner and members, to set assignees as the text says.
- With attachments, also their names and types, and the images themselves when "Read images" is on.

### Attachments and images {#images}

Paste or drag images and files into the add box to send them with the text; with an image the model can see, no text is needed. When done, the attachments go on the tasks made. Whether the images the model read are kept is up to "Images AI read" in "Settings → AI": "Keep", "Drop", or "AI decides" (the default: photos, receipts and such go on the tasks, and screenshots of mere text are deleted once their text is in the tasks). Undoing the organizing brings the request back, images and all.

- When the model can read images (provider docs usually say "vision" or "multimodal"), turn on "Read images" in "Settings → AI": images go to the model with the text, and what's in them goes into the tasks too, like a meeting time in a screenshot or a list in a photo. "Test" sets this switch for you.
- Up to 10 images each time, up to 5 MB each, in PNG, JPEG, WebP or GIF. Images the model can't see (with "Read images" off, or beyond these limits) are marked "AI can't see it" in the add box, and only their names and types are sent.
- Files that aren't images send only their names and types, not their contents.

## 4. Organize existing tasks {#tidy}

Tell AI in your own words what to do with a folder's tasks. It can:

- Rewrite titles and descriptions, add or change dependencies, change start and due times, reminders and repeats.
- Mark tasks done or open them again, delete, move, create, and reorder them (sorting only this level).
- Give this folder and its subfolders colors and icons (only those you can change yourself).

Assignees aren't changed. Tasks in subfolders count too: say "move everything overdue to today" at the top level, and overdue tasks in every folder change; shared folders (yours shared with others, and others' shared with you) are organized from inside them.

AI only suggests by default, changing things once you confirm; or choose to apply when it's done.

1. Tap the magic wand "AI organize" before "…" next to the folder's title (or right-click the folder on a computer and choose it).
2. Write what you want, like "book the hotel before the flights", "push the report back to next Friday" or "merge duplicate tasks"; or tap a quick prompt below the box, like the built-in "Clean up titles and descriptions"; tap several in a row to combine them. Tap "Edit" at the end to rename, change or delete them, or add your own; quick prompts follow your account, the same on every device. Enter makes a new line; tap "Organize" to send. In the web version and the computer apps, the send key works too, as in the section above.
3. When it's done, the top of the list shows "N suggestions to review". Tap it:
   - Each task starts with AI's reason, with a checkbox for each change below; new tasks and reordering each have a group of their own.
   - Uncheck the changes you don't want, and tap "Apply N changes". They can be undone.
   - To drop the suggestions, tap "Drop"; to start over from the tasks as they are now, tap "Run AI again".

For organizing you do often without checking each change, turn on "Apply when done" before sending (this device remembers it): when AI is done, the first device to open NextTodo while online applies the changes as checked by default, the bar says how many, "Undo" changes them back, and the suggestions stay for you to review. Tasks you changed after sending aren't overwritten: that batch waits for you as usual.

When you don't say what you want, AI only rewrites titles and descriptions and adds missing dependencies; changes like deleting, completing or moving are suggested only when you ask for them.

What's sent to the provider: the titles, descriptions, start and due times, reminders, repeats and dependencies of the open tasks in this folder and its subfolders (up to 200), the titles of the 20 most recently done, the subfolders' paths, and these folders' colors and icons.

## 5. AI notes {#notes}

Some requests are the same every time, like "start titles with the module name" or "a due date without a time means 18:00". Write them as AI notes, and AI follows them every time it works in this folder, without your writing them into the text or the request.

- Each folder can have its own; the top level's are the global notes. When AI works in a folder (turning a passage into tasks and organizing existing tasks both count), the notes on the way from the top level to that folder are all used; where an inner folder's differ from an outer one's, the inner ones win.
- Notes are yours alone: in a shared folder, everyone writes their own. Global notes apply to folders others share with you too.
- Notes say how to do things, not what to do: if they ask for English titles and this time you only ask to postpone a task, AI won't change titles on the way.

There are two places to edit them, opening the same editor:

- The "Notes" group in "Settings → AI": "Global" is the top level's notes; below are the folders with notes. Click "Add notes for a folder", pick a folder and write. You can write them before setting up a provider.
- The "…" button at the top of a folder page (or right-click the folder on a computer), then "AI notes".

In the editor, parent folders' notes are listed first in gray, marked "Also uses". Each can be up to 2000 characters. Save it empty, or click "Clear notes", to remove them. Connected to a server, changing notes needs a connection.

Write concrete requests you can follow, like formats and defaults. AI writes in the text's language by default, so there's no need for notes like "write in English"; try not to let inner and outer notes contradict each other, as AI is sometimes unsure which to follow.

When AI works, the notes used are sent to the provider with what's listed above.
