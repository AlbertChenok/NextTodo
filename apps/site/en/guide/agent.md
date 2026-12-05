# Connect agents

Agents are AI assistants like Claude Code and Codex that can run commands on your computer. Connected to NextTodo, they can break down plans, add tasks, set their order, due dates (lunar days and "within days after the prerequisites" too) and reminders, mark them done or dropped, and add and read attachments, just as in the app; their changes sync to every device.

An agent can connect in one of two ways:

- **MCP**: the agent talks to NextTodo directly, set up once.
- **Command line**: install the `nexttodo` command line, through which the agent reads and writes your tasks; then install the skill, and the agent knows how to use it.

<img class="light-only" src="../../../../docs/images/en/steps-agent-light.svg" width="400" alt="Three steps: create a token in Settings → Agents; give the agent the Claude Code or Codex setup, or use the command line; its changes sync to every device, and Undo on the bar takes them back">
<img class="dark-only" src="../../../../docs/images/en/steps-agent-dark.svg" width="400" alt="Three steps: create a token in Settings → Agents; give the agent the Claude Code or Codex setup, or use the command line; its changes sync to every device, and Undo on the bar takes them back">

## 1. Create a token

A token is an agent's pass. Give each agent its own, to tell who did what.

1. Open "Settings → Agents", and click "Create token" in the "Token" group.
2. For the name, write the agent's, like "Claude Code": it's shown beside the changes this agent makes.
3. Pick "Read and write" or "Read only", and click "Create".

The token is shown only this once. The page also gives the Claude Code and Codex setups and the command line's environment variables, filled in with the server's address and the token: copy them with the buttons on the right. When it's no longer needed, delete it in "Settings → Agents", and agents using it lose access at once.

## 2. Install the command line {#cli}

If you connect to a server with MCP, skip this step.

**With the desktop app (macOS, Windows and Linux)**:

On Linux with the deb, the command line came with the app: go straight to step 3.

1. Open "Settings → Agents", and click "Install" in the "Command line" group.
2. On macOS the system may ask for your login password to confirm.
3. Open a new terminal window and run `nexttodo --version`: it should match the "App version" in "Settings → About".

If it doesn't, you installed the command line another way before, and the terminal uses that one:

1. To see which one it uses, run `which -a nexttodo` on macOS and Linux, or `where.exe nexttodo` on Windows (in PowerShell or the Command Prompt): it's the first line.
2. Once you're sure it's a NextTodo command line you installed yourself (with `cargo install` or the install script, say), uninstall or delete it the way you installed it. On macOS you can also put `/usr/local/bin` before its folder in your shell's config file.

The command line updates with the app. On macOS, move the app into the "Applications" folder first; see [Download and install](./install#macos).

**With the install script (macOS and Linux)**: run this in a terminal:

```sh
curl -fsSL https://juniexd.github.io/NextTodo/install.sh | sh
```

The script installs the latest version into `~/.local/bin`. If that folder isn't in your `PATH`, it gives you a line to add to your shell's config file. When the server upgrades, run it again to update.

**Download it yourself**: download the file for your platform from [GitHub Releases](https://github.com/JunieXD/NextTodo/releases/latest), rename it `nexttodo` (`nexttodo.exe` on Windows), and put it in a folder in your `PATH`.

## 3. Connect

### With a server

- **Claude Code**: copy the Claude Code command from the token page and run it in a terminal.
- **Codex**: add the Codex setup from the token page to `~/.codex/config.toml`, and set the environment variables as the page shows.
- **Command line**: sign in, then install the skill for the agent:

  ```sh
  nexttodo login --url https://todo.example.com --name "Claude Code"
  nexttodo skill install
  nexttodo next
  ```

  `login` asks for your username and password, and makes a token for this computer; `next` lists what you can do now, and seeing it means you're connected.

### On this device

The app running on the device has a different address each time it starts, so agents connect through the command line:

1. [Install the command line](#cli) first.
2. After creating a token, set up Claude Code or Codex as the token page shows, or set the environment variables `NEXTTODO_URL=local` and `NEXTTODO_TOKEN`.

This works only on a computer, while NextTodo is running (with its window closed counts). Local mode on phones can't connect agents; with cloud drive sync, an agent's changes on the computer sync to the phone.

## Undo an agent's changes

When an agent has made changes, the app's bar says what it did, like "Claude Code added 4 tasks in “Job hunt”"; tap "Undo" to take them back.

Every change is recorded. If you missed the bar, find the change in "Settings → History" and tap "Undo", see [History](./basics#log); or have the agent run `nexttodo log` to see recent changes, and `nexttodo undo <batch>` to undo one.

The command line can also export and import an account's data with `nexttodo export` and `nexttodo import`; see [Moving to a server and back](./local#move).

The full details (the tools, the plan format) are in the development docs' [agent docs](https://github.com/JunieXD/NextTodo/blob/main/docs/agent.md) (in Chinese).
