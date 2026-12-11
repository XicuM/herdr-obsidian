# Herdr

<p align="center">
  <img src="icon.svg" width="120" height="120" alt="Herdr for Obsidian" />
</p>

[![Obsidian 1.13.0+](https://img.shields.io/badge/Obsidian-1.13.0%2B-7C3AED?logo=obsidian&logoColor=white)](https://obsidian.md)
[![Desktop only](https://img.shields.io/badge/platform-desktop-4B5563)](#before-you-start)
[![License: GPL v3](https://img.shields.io/badge/license-GPLv3-22C55E)](https://www.gnu.org/licenses/gpl-3.0)

> **Unofficial plugin.** Not made, endorsed or supported by the [herdr](https://herdr.dev) authors, nor by Obsidian.

**Run AI coding agents (Claude Code, Codex, opencode, …) in terminal tabs inside Obsidian**, right next to the notes they work on. You can see which agent is waiting for you, switch between them, and drag notes into a terminal to mention them.

![Herdr terminal in the Obsidian sidebar](docs/herdr-sidebar.png)

## Before you start

You need three things on the same computer. Do them in this order.

**1. Obsidian for desktop, version 1.13 or newer.**
Check in **Settings → About**. The plugin doesn't work on phones or tablets (for your phone, see [herdr-mobile](https://github.com/XicuM/herdr-mobile)).

**2. The Herdr desktop app.**
The plugin talks to `herdr-core`, a background program that comes with Herdr.

- Download and install Herdr from [herdr.dev](https://herdr.dev). It's free and needs no account.
- Open a terminal and run:

  ```bash
  herdr-core --version
  ```

  If it prints a version, you're set. If it says "command not found", install Herdr again or restart your terminal.

You don't need to keep Herdr's window open.

**3. At least one AI coding agent.**
The plugin runs agents but doesn't include them. Install the ones you want with their own instructions, for example [Claude Code](https://docs.claude.com/en/docs/claude-code), [Codex](https://github.com/openai/codex) or [opencode](https://opencode.ai). Then check that each one runs from a terminal:

```bash
claude --version
```

The plugin only offers agents it can find on your `PATH`. Supported: `agy`, `amp`, `claude`, `codex`, `copilot`, `cursor-agent`, `devin`, `gemini`, `grok`, `kimi`, `kiro-cli`, `maki`, `opencode`, `pi`, `qwen`.

## Install

The plugin is not in Obsidian's community directory yet, so you install it by hand:

1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/XicuM/obsidian-herdr/releases/latest).
2. In your vault, create the folder `.obsidian/plugins/herdr/` and put the three files in it. (`.obsidian` is hidden: show hidden files in your file manager, or use **Settings → Community plugins → Open plugins folder** in Obsidian.)
3. In Obsidian, go to **Settings → Community plugins**, turn off Restricted mode if it's on, click the reload button and enable **Herdr**.

## First run

1. Open the command palette (`Ctrl`/`Cmd`+`P`) and run **Herdr: Open terminal view**.
2. Run **Herdr: New agent conversation** and pick an agent. It starts in your vault folder.
3. Optional: the view offers to install an **agent skill** that lets agents open notes in Obsidian for you. See [What it touches](#what-it-touches).

Tabs keep running when you close Obsidian, and they're still there when you open it again.

## Everyday use

- **Tabs.** `+` opens a plain shell. Double-click to rename, drag to reorder, middle-click to close.
- **Status.** Each tab shows whether its agent is working, done or waiting for you.
- **Switching.** **Herdr: Switch terminal tab** lists agents waiting for input first. **Next/Previous terminal tab** cycle through them. Assign hotkeys to these in **Settings → Hotkeys**.
- **Mentioning notes.** Drag a note from the file explorer into the terminal to insert its path in the form the agent expects (`@note.md` for Claude Code, for example). Dragged text is pasted without running.
- **Send to agent.** Right-click in a note or on a file and pick **Send to agent**, or run **Herdr: Send selection to agent**.
- **Reviewing edits.** Agents with the skill suggest changes as CriticMarkup. Accept or reject them with **Herdr: Accept suggestion** / **Reject suggestion**.
- **Copy and paste.** `Ctrl`/`Cmd`+`C` copies a selection. With nothing selected, `Ctrl+C` interrupts the program as usual. `Ctrl`/`Cmd`+click opens links and paths.
- **Colors** follow your Obsidian theme. If you switch between light and dark while an agent is running, type `/theme light` or `/theme dark` in it.

<details>
<summary>All commands and settings</summary>

| Command | Description |
| --- | --- |
| Herdr: Open terminal view | Show or focus the terminal. |
| Herdr: New agent conversation | Pick an agent and start it. |
| Herdr: New terminal tab | Open a plain shell in the vault folder. |
| Herdr: Switch terminal tab | Search existing tabs. |
| Herdr: Next / Previous terminal tab | Cycle through tabs. |
| Herdr: Rename active tab | Rename the current tab. |
| Herdr: Close conversation | Pick a tab to close. |
| Herdr: Send selection to agent | Point the active agent at the selected lines. |
| Herdr: Accept / Reject suggestion | Resolve an agent's CriticMarkup suggestion at the cursor or in the selection. |
| Herdr: Install agent skill (let agents open notes) | Write the agent skill into the vault. |
| Herdr: Diagnose connection | Check that herdr-core answers. |
| Herdr: Refresh status | Reload tab status. |

| Setting | Default | Description |
| --- | --- | --- |
| Theme mode | Follow Obsidian | Or force a dark/light terminal. |
| Font size | 16 px | 8–32 px. |
| 'Send to agent' menu option | On | Show it in context menus. |

</details>

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Empty view or "herdr-core unreachable" | Run **Herdr: Diagnose connection**. In a terminal, check `herdr-core --version` and `herdr-core server status`. |
| An agent is missing from the picker | Check that it runs in a terminal (`claude --version`). If it does, restart Obsidian so it picks up your updated `PATH`. |
| Wrong or missing tabs | **Herdr: Diagnose connection** lists the vault's tabs. |
| Agent colors look wrong | Type `/theme light` or `/theme dark` inside the agent. |

## What it touches

- **Programs:** it runs `herdr-core connect` on your computer, from `PATH` or `~/.local/bin`. It needs Herdr installed and does nothing without it.
- **Network:** none of its own, and no telemetry.
- **Your vault:** nothing unless you accept the agent skill. If you do, it writes `.agents/skills/herdr-obsidian/SKILL.md` and links `.claude/skills/herdr-obsidian` to it. The skill tells agents to open notes with `obsidian://open?path=…` and to suggest edits in CriticMarkup. The plugin keeps both paths up to date and removes the older `herdr-open` copy.
- **Herdr's window:** your vault's tabs don't show up there. They stay in herdr-core until their program exits.

## Development

Needs Node.js 22.

```bash
npm install
npm run dev    # rebuild on change
npm run build  # type-check and bundle main.js
npm test       # vitest
npm run lint   # eslint with Obsidian's review rules
```

To try a build, copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/herdr/` and reload the plugin.

<details>
<summary>How it works</summary>

- **Transport.** The plugin runs `herdr-core connect` and speaks herdr-core's framed JSON-RPC over its stdin/stdout. Live state comes from herdr-core's event stream, so nothing polls. It reconnects with backoff.
- **Tabs.** Each tab is a herdr-core terminal labelled `obsidian.vault=<vault folder>` and `obsidian.tab=<name>`. Herdr's window shows only terminals with its own `herdr.space` / `herdr.tab` labels.
- **Status.** A tab's status is the one herdr-core reports. A finished turn shows as done until you look at it.
- **Drag-and-drop syntax.** Claude Code and pi: `@note.md` / `@"my note.md"`. Codex and plain shells: `note.md` / `"my note.md"`. opencode, Grok, Antigravity and Copilot: `@note.md` / `@my note.md`.

| Path | Responsibility |
| --- | --- |
| `src/main.ts` | Lifecycle, commands, settings, tab creation. |
| `src/herdrClient.ts` | herdr-core client: JSON-RPC, snapshots, live updates. |
| `src/terminalStream.ts` | One terminal's stream. |
| `src/terminalView.ts` | xterm.js view, tab bar, input, links, drag-and-drop. |
| `src/terminalTheme.ts` | Palette from Obsidian's CSS variables. |
| `src/resolver.ts` | Tab type and status sorting. |
| `src/switcherModal.ts`, `src/renameModal.ts` | Switcher and rename dialog. |

</details>

## Credits

Inspired by [herdr-vscode](https://github.com/XicuM/herdr-vscode). Built with [xterm.js](https://xtermjs.org).

## License

[GPL-3.0-or-later](LICENSE)
