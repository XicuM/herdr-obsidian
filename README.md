# Herdr

<p align="center">
  <img src="icon.svg" width="120" height="120" alt="Herdr for Obsidian" />
</p>

[![Obsidian 1.13.0+](https://img.shields.io/badge/Obsidian-1.13.0%2B-7C3AED?logo=obsidian&logoColor=white)](https://obsidian.md)
[![Desktop only](https://img.shields.io/badge/platform-desktop-4B5563)](#requirements)
[![License: GPL v3](https://img.shields.io/badge/license-GPLv3-22C55E)](https://www.gnu.org/licenses/gpl-3.0)

> **Unofficial plugin.** This is a community plugin for [herdr](https://herdr.dev). It is not made, endorsed or supported by the herdr authors, nor by Obsidian.

**herdr, inside Obsidian.** Run, watch, and switch between your herdr AI coding agents without leaving the vault: embedded terminal tabs, live agent status and drag-and-drop file references.

herdr is the terminal workspace manager for coding agents. This plugin puts the same workspace inside Obsidian, so specs, notes, and the agents working on them stay one click apart.

## Screenshots

Notes and agents, side by side — the herdr terminal sits in Obsidian's right sidebar while you edit:

![Herdr terminal in the Obsidian sidebar](docs/herdr-sidebar.png)

<details>
<summary>Full-width terminal view</summary>

![Herdr terminal as a full-width Obsidian tab](docs/herdr-main.png)

</details>

## Requirements

- Desktop [Obsidian](https://obsidian.md) 1.13.0+.
- [herdr-core](https://herdr.dev) on the same machine. It comes with the Herdr desktop app: download and install the app from herdr.dev (no account or payment), then check that `herdr-core --version` works in a terminal. The app's window doesn't need to be open.
- For your phone, use [herdr-mobile](https://github.com/XicuM/herdr-mobile) or Herdr's own phone app. Obsidian mobile plugins can't reach herdr-core, so this plugin is desktop-only.

### Network use

None. The plugin starts `herdr-core connect` on this machine and talks to it over that program's standard input and output. It has no telemetry and doesn't access files outside the vault.

### Requires an external program

The plugin does nothing on its own: it needs the [Herdr](https://herdr.dev) desktop app, which you install and run yourself. No account or payment is involved.

### What it writes in your vault

Only if you approve the one-time offer (or run **Install agent skill**) is `.agents/skills/herdr-obsidian/SKILL.md` written, with `.claude/skills/herdr-obsidian` linked to it for Claude Code: a short note telling agents how to ask Obsidian to open a note. The plugin owns both paths: when it updates, it rewrites the skill and replaces the link, and it removes the older `herdr-open` copy. The command writes it with Obsidian's adapter API because Obsidian's vault API doesn't see hidden folders.

## Features

### Embedded terminal

- Native-looking tab bar that mirrors Obsidian's note tabs, including the scooped active-tab curves and theme colors.
- Double-click a tab to rename it, right-click for the context menu, middle-click to close.
- Drag tabs to reorder them; the order is persisted in settings.
- Keyboard navigation: `Enter` / `Space` activates a tab, `←` / `→` moves focus.
- The `+` button opens a new shell tab in the vault folder. When no tabs exist, **New terminal tab** does the same without an agent picker.
- Mouse wheel and `Shift+PageUp` / `Shift+PageDown` scroll the terminal's history, which herdr-core sends on attach. In full-screen programs the wheel goes to the program.
- `Ctrl`/`Cmd`+`C` copies a selection, `Ctrl`/`Cmd`+`V` pastes. A real `Ctrl+C` with no selection still sends `SIGINT`.
- File paths and URLs in the buffer are clickable. `Ctrl`/`Cmd`+click opens the link in a new tab.

### Live agent awareness

- Each terminal tab shows an agent status indicator with a text alternative.
- **Switch terminal tab** lists blocked agents first, so you can find agents waiting for input.

### Fast switching

- **Switch terminal tab** opens a fuzzy picker with blocked agents sorted to the top.
- **Next terminal tab** / **Previous terminal tab** cycle tabs from anywhere, in your tab order.
- The switcher lists only existing tabs. **Close conversation** opens a separate picker for closing tabs.
- All herdr harnesses are available: `agy`, `amp`, `claude`, `codex`, `copilot`, `cursor` (runs `cursor-agent`), `devin`, `gemini`, `grok`, `kimi`, `kiro` (runs `kiro-cli`), `maki`, `opencode`, `pi`, and `qwen`. Each starts as a new shell tab in the vault folder, with the command typed in: the agent gets your shell's setup, and you're back at the prompt when it exits.

### Drag-and-drop references

Drag a file from Obsidian's file explorer into the terminal, and the plugin inserts its path using the active harness's own mention syntax:

| Harness | No spaces | With spaces |
| --- | --- | --- |
| Claude Code, pi | `@note.md` | `@"my note.md"` |
| Codex | `note.md` | `"my note.md"` |
| opencode, Grok, Antigravity, Copilot | `@note.md` | `@my note.md` |
| Shell / undetected pane | `note.md` | `"my note.md"` |

This mirrors what each harness's own `@` completion inserts. In our testing, only Claude Code turned raw `@path` text into an inline attachment; the others resolved the path by reading it with their file tools.

Dragging selected text inserts it directly, and multiline text is wrapped in bracketed paste so it cannot execute prematurely. Internal wikilinks (`[[Note]]`, `[[Note#Heading]]`) resolve to file paths. Paths are relative to the vault, which is where the agents run.

### Theme-aware terminal

- `Auto` mode reads Obsidian's CSS variables for background, foreground, cursor, and selection colors.
- The terminal background is also sampled from the rendered buffer, so full-screen TUIs and panes with custom backgrounds stay seamless with the tab bar.
- The terminal tells herdr-core its background and foreground colors, and herdr-core answers programs that ask for them (OSC 10/11), so agents pick the right light or dark palette.
- Already-running agents keep their palette; run `/theme light` or `/theme dark` inside them after switching Obsidian's theme.

### Agents open notes in Obsidian

On first start, an **Agent skill** tab in the terminal view asks to write `.agents/skills/herdr-obsidian/SKILL.md`, linked from `.claude/skills/herdr-obsidian` (a junction on Windows) (or run **Install agent skill**). It tells agents to show you a note by opening `obsidian://open?path=<absolute path>`, a link Obsidian handles itself, and to suggest edits in CriticMarkup, which you accept or reject in Obsidian.

## Installation

The plugin is not in the community directory yet. Either download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/XicuM/obsidian-herdr/releases/latest) into `<vault>/.obsidian/plugins/herdr/`, or build it and copy the three runtime files yourself (needs Node.js 22):

```bash
npm install
npm run build

mkdir -p "<vault>/.obsidian/plugins/herdr"
cp main.js manifest.json styles.css "<vault>/.obsidian/plugins/herdr/"
```

Then open **Settings → Community plugins**, reload the plugin list, and enable **Herdr**.

## Getting started

1. Install the Herdr desktop app, which brings herdr-core.
2. Run **Herdr: Open terminal view** from the command palette.
3. Create an agent with **Herdr: New agent conversation**, or open a shell with **Herdr: New terminal tab**.
4. The tabs are this vault's own: they don't appear in Herdr's window, and they keep running in herdr-core when Obsidian closes.

## Commands

| Command | Description |
| --- | --- |
| `Herdr: Open terminal view` | Show or focus the embedded terminal. |
| `Herdr: Switch terminal tab` | Fuzzy-switch existing terminal tabs. |
| `Herdr: Next terminal tab` | Cycle to the next terminal tab. |
| `Herdr: Previous terminal tab` | Cycle to the previous terminal tab. |
| `Herdr: New agent conversation` | Pick a harness (`claude`, `codex`, `opencode`, `agy`, `grok`, …) and start it. |
| `Herdr: New terminal tab` | Open a plain shell in the vault folder. |
| `Herdr: Rename active tab` | Rename the active herdr tab. |
| `Herdr: Close conversation` | Pick a tab to close. |
| `Herdr: Diagnose connection` | Show whether herdr-core answers, and the vault's tabs. |
| `Herdr: Refresh status` | Force a snapshot refresh. |

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| Theme mode | Follow Obsidian | Follow Obsidian, or force the terminal's dark/light palette. |
| Font size | 16 px | Terminal font size. Range 8–32 px. |
| 'Send to agent' menu option | On | Add 'Send to agent' to editor and file context menus. |

## How it works

- **Transport.** The plugin runs `herdr-core connect` (from `PATH`, else `~/.local/bin`) and speaks herdr-core's framed JSON-RPC over it, as Herdr does to reach other machines. Live state comes from herdr-core's event stream, so the plugin never polls. If herdr-core drops, the plugin reconnects with backoff.
- **Tabs.** Each tab is a herdr-core terminal labelled `obsidian.vault=<vault folder>` and `obsidian.tab=<name>`. Herdr's window only shows terminals with its own `herdr.space` / `herdr.tab` labels, so the vault's tabs stay out of it. They are kept across Obsidian restarts (a lost program becomes a shell), and removed when their program exits.
- **Status.** A tab's status is its terminal's, as herdr-core reports it. A finished turn shows as done until you look at that terminal, here or in Herdr.

## Troubleshooting

- **Empty view or connection failure.** Run **Herdr: Diagnose connection**. Check that herdr-core is installed and running (`herdr-core server status`).
- **Wrong or missing tabs.** Run **Herdr: Diagnose connection**; it prints up to ten of the vault's tabs.
- **Agent colors look wrong.** Run `/theme light` or `/theme dark` inside a long-running agent; it only reads the background on startup.

## Development

```bash
npm install
npm run dev    # esbuild watch, inline sourcemap
npm run build  # tsc --noEmit + minified production bundle
npm test       # vitest
npm run lint   # eslint with Obsidian's review rules (eslint-plugin-obsidianmd)
```

| Path | Responsibility |
| --- | --- |
| `src/main.ts` | Plugin lifecycle, commands, settings, tab creation. |
| `src/herdrClient.ts` | herdr-core client: framed JSON-RPC over `herdr-core connect`, snapshots, live updates, Herdr app commands. |
| `src/terminalStream.ts` | One terminal's stream from herdr-core. |
| `src/terminalView.ts` | xterm.js view, tab bar, input, links, drag-and-drop. |
| `src/terminalTheme.ts` | Obsidian CSS-variable palette and fallbacks. |
| `src/resolver.ts` | The tab type and status sorting. |
| `src/switcherModal.ts`, `src/renameModal.ts` | Fuzzy switcher and rename dialog. |
| `styles.css` | Native-style tab bar, status dots, full-bleed layout. |

## Credits

Inspired by [herdr-vscode](https://github.com/XicuM/herdr-vscode) and the herdr workflow. Built with [xterm.js](https://xtermjs.org). Not affiliated with Obsidian or herdr.

## License

[GPL-3.0-or-later](LICENSE)
