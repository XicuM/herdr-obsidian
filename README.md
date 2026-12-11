# Herdr

<p align="center">
  <img src="icon.svg" width="120" height="120" alt="Herdr for Obsidian" />
</p>

[![Obsidian 1.13.0+](https://img.shields.io/badge/Obsidian-1.13.0%2B-7C3AED?logo=obsidian&logoColor=white)](https://obsidian.md)
[![Desktop only](https://img.shields.io/badge/platform-desktop-4B5563)](#install)
[![License: GPL v3](https://img.shields.io/badge/license-GPLv3-22C55E)](https://www.gnu.org/licenses/gpl-3.0)

> **Unofficial plugin.** Not made, endorsed or supported by the [herdr](https://herdr.dev) authors, nor by Obsidian.

**Run AI coding agents (Claude Code, Codex, opencode, …) in terminal tabs inside Obsidian**, right next to the notes they work on. You can see which agent is waiting for you, switch between them, and drag notes into a terminal to mention them.

![Herdr terminal in the Obsidian sidebar](docs/herdr-sidebar.png)

## Install

**Requirements:** Obsidian desktop 1.13 or newer (not phones or tablets; for your phone see [herdr-mobile](https://github.com/XicuM/herdr-mobile)), `herdr-core`, and at least one AI coding agent.

1. **Install `herdr-core`**, the background program the plugin talks to (Linux and macOS, no account needed):

   ```bash
   curl -fsSL https://releases.herdr.dev/core/install.sh | sh
   ```

   Check it with `herdr-core --version`. If it says "command not found", add `~/.local/bin` to your `PATH` or restart your terminal.

2. **Install an agent**, such as [Claude Code](https://docs.claude.com/en/docs/claude-code), [Codex](https://github.com/openai/codex) or [opencode](https://opencode.ai). The plugin offers the agents it finds on your `PATH`.

3. **Install the plugin** in Obsidian: **Settings → Community plugins → Browse**, search for **Herdr**, then click **Install** and **Enable**.

## First run

1. Click the bot icon in the left ribbon to open the terminal.
2. Click `+` in the tab bar and pick an agent. It starts in your vault folder.
3. Optional: the view offers to install an **agent skill** that lets agents open notes in Obsidian for you. See [What it touches](#what-it-touches).

Tabs keep running when you close Obsidian, and they're still there when you open it again.

## Everyday use

- **Tabs.** Each tab is one agent or shell. Click `+` to add one, double-click a tab to rename it, drag to reorder, middle-click to close.
- **Who needs you.** A tab shows whether its agent is working, finished, or waiting for your answer.
- **Jumping between tabs.** Run **Herdr: Switch terminal tab** to search your tabs; the ones waiting for you come first. **Next/Previous terminal tab** step through them. Give these commands a hotkey in **Settings → Hotkeys**.
- **Pointing an agent at a note.** Drag a note from the file explorer into the terminal and its path is typed in for you. Nothing is sent until you press Enter.
- **Sending a selection.** Select text in a note, right-click and choose **Send to agent**. You can also right-click a file.
- **Reviewing changes.** If you installed the agent skill, agents suggest edits right in your note. Use **Herdr: Accept suggestion** or **Reject suggestion** to resolve each one.
- **Copy and links.** `Ctrl`/`Cmd`+`C` copies selected text. With nothing selected, `Ctrl+C` stops the running program as in any terminal. `Ctrl`/`Cmd`+click opens a link or file path.
- **Colors** follow your Obsidian theme. If you switch between light and dark while an agent is running, type `/theme light` or `/theme dark` in it.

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

## License

[GPL-3.0-or-later](LICENSE)
