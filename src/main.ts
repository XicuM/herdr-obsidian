import { App, Editor, MarkdownPreviewView, MarkdownView, Menu, TFile, TFolder, Plugin, PluginSettingTab, SettingDefinitionItem, Notice, FileSystemAdapter, WorkspaceLeaf } from 'obsidian';
import { promises as fs } from 'fs';
import { AGENT_COMMANDS, HerdrClient, Snapshot } from './herdrClient';
import { Display, TerminalStream, TerminalStreamCallbacks } from './terminalStream';
import { AgentResolver, Conversation } from './resolver';
import { HerdrSwitcherModal, HarnessPickerModal, ActionItem } from './switcherModal';
import { HerdrTerminalView, HERDR_VIEW_TYPE } from './terminalView';
import { RenameTabModal } from './renameModal';
import { criticMarkupEditor, renderCriticMarkup, resolveAll, changeAt } from './criticMarkup';

export interface HerdrSettings {
  themeMode: 'auto' | 'dark' | 'light';
  fontSize: number;
  sendToAgentMenu: boolean;
  tabOrder?: string[];
  agentSkillOffered: boolean;
}

const DEFAULT_SETTINGS: HerdrSettings = {
  themeMode: 'auto', // Follow Obsidian theme
  fontSize: 16,
  sendToAgentMenu: true,
  tabOrder: [],
  agentSkillOffered: false
};

/** Where agents look for project skills; Claude Code only reads .claude/skills, so that one links here. */
const AGENT_SKILL_DIR = '.agents/skills/herdr-open';
const CLAUDE_SKILL_LINK = '.claude/skills/herdr-open';
const AGENT_SKILL = `---
name: herdr-open
description: Show a note to the user in their Obsidian window, or suggest edits to their notes. Use when pointing at a note instead of pasting it, or when proposing changes to text.
---

Run \`xdg-open "obsidian://open?path=<absolute path, URL-encoded>"\` (on macOS, \`open\` instead of \`xdg-open\`).
Use it to show what you found or changed. Never use \`mv\` to rename notes: it breaks wikilinks.

To suggest a change to the user's text instead of editing it, write CriticMarkup in the note: \`{++added++}\`, \`{--deleted--}\`, \`{~~old~>new~~}\`, \`{==highlighted==}\`, \`{>>comment<<}\`.
The user accepts or rejects each one in Obsidian. Leave the surrounding text untouched.
`;

export default class HerdrPlugin extends Plugin {
  settings: HerdrSettings = DEFAULT_SETTINGS;
  private client!: HerdrClient;
  private resolver!: AgentResolver;
  private unsubscribeEvents: (() => void) | null = null;
  private refreshRunning: Promise<void> = Promise.resolve();
  private refreshQueued: Promise<void> | null = null;
  /** The conversations last rendered, to skip re-rendering when a snapshot changed nothing shown. */
  private renderedKey = '';
  private convByTab = new Map<string, Conversation>();
  private currentActiveTabId?: string;
  private singletonWorkspaceId?: string;

  public createTerminalStream(paneId: string, callbacks: TerminalStreamCallbacks, display?: Display) {
    return new TerminalStream(this.client, paneId, callbacks, display);
  }

  async onload() {
    await this.loadSettings();


    // Register Terminal View in Obsidian UI
    this.registerView(
      HERDR_VIEW_TYPE,
      (leaf) => new HerdrTerminalView(leaf, this)
    );

    this.addRibbonIcon('bot', 'Open agent terminal', () => void this.activateTerminalView());

    // Commands
    this.addCommand({
      id: 'open-view',
      name: 'Open terminal view',
      callback: () => void this.activateTerminalView()
    });

    this.addCommand({
      id: 'switch-conversation',
      name: 'Switch terminal tab',
      callback: () => this.pickConversation('switch')
    });

    this.addCommand({
      id: 'switch-next',
      name: 'Next terminal tab',
      callback: () => this.switchNext()
    });

    this.addCommand({
      id: 'switch-prev',
      name: 'Previous terminal tab',
      callback: () => this.switchPrev()
    });

    this.addCommand({
      id: 'new-conversation',
      name: 'New agent conversation',
      callback: () => this.promptNewConversation()
    });

    this.addCommand({
      id: 'new-shell-tab',
      name: 'New terminal tab',
      callback: () => void this.newShellTab()
    });

    this.addCommand({
      id: 'rename-current-tab',
      name: 'Rename active tab',
      callback: () => {
        const convs = this.getConversations();
        const active = convs.find((c) => c.tab_id === this.currentActiveTabId) || convs[0];
        if (active) {
          this.promptRename(active);
        } else {
          new Notice('No active tab to rename.');
        }
      }
    });

    this.addCommand({
      id: 'close-conversation',
      name: 'Close conversation',
      callback: () => this.pickConversation('close')
    });

    this.addCommand({
      id: 'focus-workspace',
      name: 'Focus vault workspace',
      callback: () => void this.focusVaultWorkspace()
    });

    this.addCommand({
      id: 'diagnose-connection',
      name: 'Diagnose connection',
      callback: () => void this.diagnoseConnection()
    });

    this.addCommand({
      id: 'refresh-status',
      name: 'Refresh status',
      callback: () => void this.refreshState()
    });

    this.addCommand({
      id: 'install-agent-skill',
      name: 'Install agent skill (let agents open notes)',
      callback: () => void this.installAgentSkill()
    });

    // CriticMarkup suggestions: rendered in Live Preview and Reading view, resolved from the editor.
    this.registerEditorExtension(criticMarkupEditor);
    this.registerMarkdownPostProcessor(renderCriticMarkup);
    for (const accept of [true, false]) {
      this.addCommand({
        id: accept ? 'accept-suggestion' : 'reject-suggestion',
        name: accept ? 'Accept suggestion (selection or at cursor)' : 'Reject suggestion (selection or at cursor)',
        editorCallback: (editor) => {
          if (editor.somethingSelected()) {
            editor.replaceSelection(resolveAll(editor.getSelection(), accept));
            return;
          }
          const change = changeAt(editor.getValue(), editor.posToOffset(editor.getCursor()));
          if (!change) new Notice('No suggestion here.');
          else editor.replaceRange(change.replacement(accept), editor.offsetToPos(change.from), editor.offsetToPos(change.to));
        }
      });
    }

    // Point the active agent tab at the selected lines, so it knows where the text lives.
    this.addCommand({
      id: 'send-selection',
      name: 'Send selection to agent',
      checkCallback: (checking) => {
        const active = this.app.workspace.activeEditor;
        const ref = this.readingSelectionRef() || (active?.editor && active.file ? editorRef(active.editor, active.file) : null);
        if (!ref) return false;
        if (!checking) this.sendReference(ref);
        return true;
      }
    });
    this.registerEvent(this.app.workspace.on('editor-menu', (menu, editor, info) => {
      const ref = info.file ? editorRef(editor, info.file) : null;
      if (ref) this.addSendItem(menu, ref);
    }));
    this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
      const isFolder = file instanceof TFolder;
      const p = isFolder && !file.path.endsWith('/') ? `${file.path}/` : file.path;
      this.addSendItem(menu, { path: p });
    }));
    // Reading view leaves selections to Electron's native Copy menu; replace it with ours.
    this.registerDomEvent(document, 'contextmenu', (e) => {
      if (!this.settings.sendToAgentMenu) return;
      const ref = this.readingSelectionRef();
      if (!ref || e.defaultPrevented) return;
      e.preventDefault();
      const text = window.getSelection()?.toString() ?? '';
      const menu = new Menu().addItem((item) => item
        .setTitle('Copy')
        .setIcon('lucide-copy')
        .setSection('clipboard')
        .onClick(() => void navigator.clipboard.writeText(text)));
      this.addSendItem(menu, ref);
      menu.showAtMouseEvent(e);
    });

    this.addSettingTab(new HerdrSettingTab(this.app, this));

    this.connect();
  }

  onunload() {
    this.disconnect();
  }

  /** Connects to herdr-core: a fresh snapshot on every change it reports, so nothing polls. */
  private connect() {
    this.disconnect();
    this.client = new HerdrClient();
    this.resolver = new AgentResolver(this.client);
    this.unsubscribeEvents = this.client.subscribe(() => void this.refreshState());
  }

  private disconnect() {
    this.unsubscribeEvents?.();
    this.unsubscribeEvents = null;
    this.client?.close();
  }

  public getVaultFolderPath(): string {
    const adapter = this.app.vault.adapter;
    if (adapter instanceof FileSystemAdapter) {
      return adapter.getBasePath();
    }
    return this.app.vault.getName();
  }

  /** The vault's Herdr space, made for its folder if missing. */
  private findVaultWorkspace(snapshot: Snapshot): Promise<string> {
    return this.resolver.ensureWorkspace(this.getVaultFolderPath(), snapshot);
  }

  public getConversations(): Conversation[] {
    const list = [...this.convByTab.values()];
    const order = this.settings.tabOrder;
    if (order && order.length > 0) {
      const orderMap = new Map(order.map((id, idx) => [id, idx]));
      list.sort((a, b) => {
        const orderA = orderMap.get(a.tab_id) ?? 9999;
        const orderB = orderMap.get(b.tab_id) ?? 9999;
        return orderA - orderB;
      });
    }
    return list;
  }

  public async reorderTab(fromTabId: string, targetTabId: string, insertBefore: boolean): Promise<void> {
    if (fromTabId === targetTabId) return;
    const currentList = this.getConversations().map((c) => c.tab_id);
    const fromIdx = currentList.indexOf(fromTabId);
    if (fromIdx === -1) return;
    currentList.splice(fromIdx, 1);

    let targetIdx = currentList.indexOf(targetTabId);
    if (targetIdx === -1) {
      currentList.push(fromTabId);
    } else {
      if (!insertBefore) {
        targetIdx += 1;
      }
      currentList.splice(targetIdx, 0, fromTabId);
    }

    this.settings.tabOrder = currentList;
    await this.saveSettings();
    this.getTerminalView()?.renderTabs();
  }

  public async activateTerminalView(): Promise<void> {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null = null;
    const leaves = workspace.getLeavesOfType(HERDR_VIEW_TYPE);

    if (leaves.length > 0) {
      leaf = leaves[0];
    } else {
      leaf = workspace.getRightLeaf(false);
      if (leaf) {
        await leaf.setViewState({
          type: HERDR_VIEW_TYPE,
          active: true
        });
      }
    }

    if (leaf) {
      await workspace.revealLeaf(leaf);
    }
  }

  private addSendItem(menu: Menu, ref: LineRef) {
    if (!this.settings.sendToAgentMenu) return;
    menu.addItem((item) => item
      .setTitle('Send to agent')
      .setIcon('terminal')
      .setSection('clipboard')
      .onClick(() => this.sendReference(ref)));
  }

  private sendReference(ref: LineRef) {
    const view = this.getTerminalView();
    if (view) view.sendReference(ref.path, ref.start, ref.end);
    else new Notice('Open the herdr terminal view first.');
  }

  /** The source lines behind a Reading view selection, via the blocks it spans. */
  private readingSelectionRef(): LineRef | null {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.toString().trim()) return null;
    const range = sel.getRangeAt(0);
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      const view = leaf.view as MarkdownView;
      if (view.getMode() !== 'preview' || !view.file || !view.previewMode.containerEl.contains(range.startContainer)) continue;
      // Obsidian internals: the renderer maps a rendered block back to its source lines.
      const renderer = (view.previewMode as MarkdownPreviewView & {
        renderer?: { getSectionInfo(el: HTMLElement): { lineStart: number; lineEnd: number } | null };
      }).renderer;
      const section = (node: Node) => {
        for (let el = node.instanceOf(HTMLElement) ? node : node.parentElement; el; el = el.parentElement) {
          const info = renderer?.getSectionInfo(el);
          if (info) return info;
        }
        return null;
      };
      const first = section(range.startContainer);
      const last = section(range.endContainer);
      return first && last ? { path: view.file.path, start: first.lineStart + 1, end: last.lineEnd + 1 } : null;
    }
    return null;
  }

  public getTerminalView(): HerdrTerminalView | null {
    const leaves = this.app.workspace.getLeavesOfType(HERDR_VIEW_TYPE);
    if (leaves.length > 0 && leaves[0].view instanceof HerdrTerminalView) {
      return leaves[0].view;
    }
    return null;
  }

  /** Writes the agent skill into the vault, with a symlink for Claude Code. */
  public async installAgentSkill() {
    const adapter = this.app.vault.adapter;
    if (!(adapter instanceof FileSystemAdapter)) return;
    await adapter.mkdir(AGENT_SKILL_DIR);
    await adapter.write(`${AGENT_SKILL_DIR}/SKILL.md`, AGENT_SKILL);
    const link = `${adapter.getBasePath()}/${CLAUDE_SKILL_LINK}`;
    await fs.mkdir(link.replace(/\/[^/]+$/, ''), { recursive: true });
    await fs.rm(link, { recursive: true, force: true });
    await fs.symlink(`../../${AGENT_SKILL_DIR}`, link, 'dir');
    new Notice('Herdr: agent skill installed. Agents can now open notes here.');
  }

  /** Once per vault, the terminal view asks in a tab of its own before writing into the vault. */
  public wantsSkillOffer(): boolean {
    return !this.settings.agentSkillOffered;
  }

  public async answerSkillOffer(install: boolean) {
    this.settings.agentSkillOffered = true;
    await this.saveSettings();
    if (install) await this.installAgentSkill();
    this.getTerminalView()?.renderTabs();
  }

  /**
   * One snapshot request at a time, so a slow link can't stack them; calls made meanwhile share a
   * single follow-up, so none misses a change.
   */
  refreshState(): Promise<void> {
    if (this.refreshQueued === null) {
      this.refreshQueued = this.refreshRunning.then(() => {
        this.refreshQueued = null;
        return (this.refreshRunning = this.fetchSnapshot());
      });
    }
    return this.refreshQueued;
  }

  private async fetchSnapshot() {
    let snapshot: Snapshot;
    try {
      snapshot = await this.client.snapshot();
    } catch {
      // herdr-core is unreachable: its next event, after reconnecting, refreshes.
      return;
    }
    await this.applySnapshot(snapshot);
  }

  private async applySnapshot(snapshot: Snapshot) {
    try {
      this.singletonWorkspaceId = await this.findVaultWorkspace(snapshot);
    } catch {
      // Creating it failed: retried with the next snapshot.
    }

    const convs = this.resolver.buildConversations(snapshot, this.getVaultFolderPath());
    this.convByTab = new Map(convs.map((c) => [c.tab_id, c]));

    // Re-rendering unchanged tabs would cost battery, and break a drag or double-click in progress.
    const key = JSON.stringify(convs);
    if (key !== this.renderedKey) {
      this.renderedKey = key;
      this.getTerminalView()?.renderTabs();
    }
  }

  private pickConversation(mode: 'switch' | 'close') {
    const convs = [...this.convByTab.values()];
    const modal = new HerdrSwitcherModal(
      this.app,
      convs,
      (item: ActionItem) => {
        if (item.type === 'conversation' && item.conv) {
          void this.activateConversation(item.conv);
        } else if (item.type === 'close_conversation' && item.conv) {
          void this.closeConversationTab(item.conv);
        }
      },
      mode
    );
    modal.open();
  }

  /** Open the plugin's own page in Obsidian's settings dialog. */
  public openSettings() {
    // App.setting is undocumented but stable since v1.0; the typings omit it.
    const setting = (this.app as unknown as { setting: { open(): void; openTabById(id: string): void } }).setting;
    setting.open();
    setting.openTabById(this.manifest.id);
  }

  public async activateConversation(conv: Conversation) {
    this.currentActiveTabId = conv.tab_id;
    await this.activateTerminalView();
    const view = this.getTerminalView();
    if (view) {
      view.switchToTab(conv);
    }
  }

  public async renameConversationTab(conv: Conversation, newName: string) {
    try {
      await this.client.renameTab(conv.tab_id, newName);
      await this.refreshState();
    } catch (e) {
      new Notice(`Failed to rename tab: ${(e as Error).message}`);
    }
  }

  public promptRename(conv: Conversation) {
    new RenameTabModal(this.app, conv.label, (newName) => void this.renameConversationTab(conv, newName)).open();
  }

  public async closeConversationTab(conv: Conversation) {
    try {
      const snap = await this.client.snapshot();
      // The vault's space outlives its last tab.
      if (snap.tabs.filter((t) => t.workspace_id === conv.workspace_id).length <= 1) {
        await this.client.createTab(conv.workspace_id, 'shell', this.getVaultFolderPath());
      }
      await this.client.closeTab(conv.tab_id);
      void this.refreshState();
    } catch (e) {
      new Notice(`Failed to close tab: ${(e as Error).message}`);
    }
  }

  public promptNewConversation() {
    new HarnessPickerModal(this.app, (kind) => void this.startAgentConversation(kind)).open();
  }

  /** A tab in the vault's space running [argv] (the shell when absent), shown in the view. */
  private async createVaultTab(name: string, argv?: string[]) {
    const workspaceId = await this.findVaultWorkspace(await this.client.snapshot());
    this.singletonWorkspaceId = workspaceId;
    const { tab_id } = await this.client.createTab(workspaceId, name, this.getVaultFolderPath(), argv);
    this.currentActiveTabId = tab_id;
    await this.revealTab(tab_id);
  }


  private async revealTab(tabId: string) {
    await this.refreshState();
    await this.activateTerminalView();
    const view = this.getTerminalView();
    const conv = this.convByTab.get(tabId);
    if (view && conv) {
      view.switchToTab(conv);
    }
  }

  private async startAgentConversation(kind: string) {
    try {
      await this.createVaultTab(kind, [AGENT_COMMANDS[kind] ?? kind]);
    } catch (e) {
      new Notice(`Error starting agent: ${(e as Error).message}`);
    }
  }

  public async newShellTab() {
    try {
      await this.createVaultTab('shell');
    } catch (e) {
      new Notice(`Failed to create shell tab: ${(e as Error).message}`);
    }
  }

  public async focusVaultWorkspace() {
    try {
      const workspaceId = this.singletonWorkspaceId || await this.findVaultWorkspace(await this.client.snapshot());
      await this.client.focusWorkspace(workspaceId);
    } catch (e) {
      new Notice(`Failed to focus workspace: ${(e as Error).message}`);
    }
  }

  public async diagnoseConnection() {
    const folder = this.getVaultFolderPath();
    let detail = `Vault folder: ${folder}`;
    try {
      const snapshot = await this.client.snapshot();
      const ws = this.resolver.findWorkspaceForFolder(snapshot, folder);
      const convs = this.resolver.buildConversations(snapshot, folder);
      detail += `\nherdr-core: connected\nWorkspaces: ${snapshot.workspaces.length}`;
      detail += `\nMatched workspace: ${ws ? `${ws.label} (${ws.workspace_id})` : '(none)'}`;
      detail += `\nTabs in vault: ${convs.length}`;
      for (const c of convs.slice(0, 10)) {
        detail += `\n- ${c.label}: ${c.status}`;
      }
      if (convs.length > 10) detail += `\n... and ${convs.length - 10} more`;
    } catch (e) {
      detail += `\nherdr-core unreachable: ${(e as Error).message}`;
    }
    new Notice(detail, 12000);
  }

  public focusHerdrTab(tabId: string) {
    this.client.focusTab(tabId).catch(() => {
      // Best effort: herdr's own focus only follows along.
    });
  }

  private switchNext() {
    const convs = this.getConversations();
    if (convs.length === 0) return;
    const currIdx = convs.findIndex((c) => c.tab_id === this.currentActiveTabId);
    const nextIdx = currIdx === -1 ? 0 : (currIdx + 1) % convs.length;
    void this.activateConversation(convs[nextIdx]);
  }

  private switchPrev() {
    const convs = this.getConversations();
    if (convs.length === 0) return;
    const currIdx = convs.findIndex((c) => c.tab_id === this.currentActiveTabId);
    const prevIdx = currIdx === -1 ? 0 : (currIdx - 1 + convs.length) % convs.length;
    void this.activateConversation(convs[prevIdx]);
  }

  async loadSettings() {
    this.settings = { ...DEFAULT_SETTINGS, ...((await this.loadData()) as Partial<HerdrSettings> | null) };
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }
}

export class HerdrSettingTab extends PluginSettingTab {
  plugin: HerdrPlugin;

  constructor(app: App, plugin: HerdrPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  override async setControlValue(key: string, value: unknown): Promise<void> {
    const val = typeof value === 'string' ? value.trim() : value;
    (this.plugin.settings as unknown as Record<string, unknown>)[key] = val;
    await this.plugin.saveSettings();
    if (key === 'themeMode' || key === 'fontSize') {
      this.plugin.getTerminalView()?.updateSettings();
    }
  }

  override getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      {
        name: 'Theme mode',
        desc: "Follow Obsidian's theme, or force dark or light terminal colors.",
        control: {
          key: 'themeMode',
          type: 'dropdown',
          options: {
            auto: 'Follow Obsidian',
            dark: 'Dark',
            light: 'Light',
          },
        },
      },
      {
        name: 'Font size',
        desc: 'Terminal font size in pixels.',
        control: {
          key: 'fontSize',
          type: 'slider',
          min: 8,
          max: 32,
          step: 1,
        },
      },
      {
        name: "'Send to agent' menu option",
        desc: "Add 'Send to agent' to editor and file context menus to insert references into the terminal.",
        control: {
          key: 'sendToAgentMenu',
          type: 'toggle',
        },
      },
    ];
  }
}

interface LineRef {
  path: string;
  start?: number;
  end?: number;
}

/** The lines an editor selection covers; a selection ending at a line's start doesn't take that line. */
function editorRef(editor: Editor, file: TFile): LineRef | null {
  if (!editor.somethingSelected()) return null;
  const from = editor.getCursor('from');
  const to = editor.getCursor('to');
  const end = to.ch === 0 && to.line > from.line ? to.line - 1 : to.line;
  return { path: file.path, start: from.line + 1, end: end + 1 };
}
