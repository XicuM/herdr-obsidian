// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { notices, FileSystemAdapter } from 'obsidian';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readlinkSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import HerdrPlugin from '../src/main';
import { AgentResolver } from '../src/resolver';
import { HerdrClient } from '../src/herdrClient';
import { TerminalStream } from '../src/terminalStream';

const conv = (n: number, status = 'idle') => ({
  tab_id: `w1:t${n}`, workspace_id: 'w1', pane_id: `w1:p${n}`, agent: null, status, label: `tab${n}`, running: true
}) as any;

let plugin: any; // private members are exercised directly
let client: any;
let leaves: any[];

beforeEach(async () => {
  notices.length = 0;
  leaves = [];
  const app = {
    vault: { adapter: {}, getName: () => 'vault', getFiles: () => [], getFileByPath: () => null },
    workspace: {
      onLayoutReady: (cb: () => void) => cb(),
      getLeavesOfType: () => leaves,
      getRightLeaf: () => ({ setViewState: vi.fn() }),
      revealLeaf: vi.fn()
    }
  };
  plugin = new HerdrPlugin(app as any, {} as any);
  await plugin.loadSettings();
  client = {
    snapshot: vi.fn(),
    createTab: vi.fn(),
    closeTab: vi.fn(),
    focusTab: vi.fn(async () => {}),
    createWorkspace: vi.fn(),
    close: vi.fn()
  };
  plugin.client = client;
  plugin.resolver = new AgentResolver(client);
  plugin.saveSettings = vi.fn();
});

describe('settings', () => {
  it('loads defaults merged with saved data', async () => {
    plugin.loadData = async () => ({ fontSize: 18 });
    await plugin.loadSettings();
    expect(plugin.settings).toEqual({ fontSize: 18, themeMode: 'auto', sendToAgentMenu: true, tabOrder: [], agentSkillOffered: false });
  });

  it('controls the "Send to agent" context menu item via sendToAgentMenu setting', () => {
    const menu = { addItem: vi.fn().mockReturnThis() } as any;
    plugin.settings.sendToAgentMenu = true;
    plugin.addSendItem(menu, { path: 'note.md' });
    expect(menu.addItem).toHaveBeenCalledTimes(1);

    menu.addItem.mockClear();
    plugin.settings.sendToAgentMenu = false;
    plugin.addSendItem(menu, { path: 'note.md' });
    expect(menu.addItem).not.toHaveBeenCalled();
  });

  it("streams terminals through the plugin's herdr-core client", () => {
    expect(plugin.createTerminalStream('t1', {})).toBeInstanceOf(TerminalStream);
  });
});

describe('tab ordering', () => {
  beforeEach(() => {
    plugin.convByTab = new Map([1, 2, 3].map((n) => [`w1:t${n}`, conv(n)]));
  });
  const ids = () => plugin.getConversations().map((c: any) => c.tab_id);

  it('applies the saved tab order, unknown tabs last', () => {
    plugin.settings.tabOrder = ['w1:t3', 'w1:t1'];
    expect(ids()).toEqual(['w1:t3', 'w1:t1', 'w1:t2']);
  });

  it('reorders before or after a target and persists the order', async () => {
    await plugin.reorderTab('w1:t3', 'w1:t1', true);
    expect(ids()).toEqual(['w1:t3', 'w1:t1', 'w1:t2']);
    await plugin.reorderTab('w1:t3', 'w1:t2', false);
    expect(ids()).toEqual(['w1:t1', 'w1:t2', 'w1:t3']);
    expect(plugin.saveSettings).toHaveBeenCalledTimes(2);
  });

  it('no-ops when reordering a tab onto itself', async () => {
    await plugin.reorderTab('w1:t1', 'w1:t1', true);
    expect(ids()).toEqual(['w1:t1', 'w1:t2', 'w1:t3']);
    expect(plugin.saveSettings).not.toHaveBeenCalled();
  });

  it('next/prev cycle through tabs', async () => {
    plugin.activateConversation = vi.fn();
    plugin.currentActiveTabId = 'w1:t3';
    plugin.switchNext();
    expect(plugin.activateConversation).toHaveBeenLastCalledWith(conv(1));
    plugin.currentActiveTabId = 'w1:t1';
    plugin.switchPrev();
    expect(plugin.activateConversation).toHaveBeenLastCalledWith(conv(3));
  });
});

const vaultSnapshot = (tabs: string[]) => ({
  workspaces: [{ workspace_id: 'w1', label: 'vault', folder: 'vault' }],
  tabs: tabs.map((t) => ({ tab_id: `w1:${t}`, workspace_id: 'w1', label: t })),
  panes: tabs.map((t) => ({ pane_id: t, tab_id: `w1:${t}`, workspace_id: 'w1', cwd: 'vault', agent_status: 'idle' }))
});

describe('refreshState', () => {
  it('builds conversations for the vault space', async () => {
    client.snapshot.mockResolvedValue(vaultSnapshot(['a', 'b']));
    await plugin.refreshState();
    expect(plugin.getConversations().map((c: any) => c.label)).toEqual(['a', 'b']);
    expect(plugin.singletonWorkspaceId).toBe('w1');
  });

  it('keeps the old conversations when the snapshot fails', async () => {
    plugin.convByTab = new Map([['w1:t1', conv(1)]]);
    client.snapshot.mockRejectedValue(new Error('down'));
    await plugin.refreshState();
    expect(plugin.getConversations()).toHaveLength(1);
  });

  it('only re-renders the tab bar when the conversations changed', async () => {
    const view = { renderTabs: vi.fn() };
    plugin.getTerminalView = () => view;
    await plugin.applySnapshot(vaultSnapshot(['a']));
    await plugin.applySnapshot(vaultSnapshot(['a']));
    expect(view.renderTabs).toHaveBeenCalledTimes(1);
    await plugin.applySnapshot(vaultSnapshot(['a', 'b']));
    expect(view.renderTabs).toHaveBeenCalledTimes(2);
  });

  it("creates the vault's space when Herdr has none", async () => {
    client.snapshot.mockResolvedValue({ workspaces: [], tabs: [], panes: [] });
    client.createWorkspace.mockResolvedValue({ workspace: { workspace_id: 'w9' } });
    plugin.app.vault.adapter = new FileSystemAdapter('/home/u/notes');
    await plugin.refreshState();
    expect(client.createWorkspace).toHaveBeenCalledWith('/home/u/notes', 'notes');
    expect(plugin.singletonWorkspaceId).toBe('w9');
  });
});

describe('live updates', () => {
  it('refreshes on every change herdr-core reports; disconnect stops them and closes the client', () => {
    const unsub = vi.fn();
    let onChange!: () => void;
    const close = vi.fn();
    vi.spyOn(HerdrClient.prototype, 'subscribe').mockImplementation((cb) => ((onChange = cb), unsub));
    vi.spyOn(HerdrClient.prototype, 'close').mockImplementation(close);
    plugin.refreshState = vi.fn();
    plugin.connect();
    onChange();
    expect(plugin.refreshState).toHaveBeenCalledOnce();
    plugin.disconnect();
    expect(unsub).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });
});

describe('new tabs', () => {
  beforeEach(() => {
    plugin.app.vault.adapter = new FileSystemAdapter('/home/u/vault');
    client.snapshot.mockResolvedValue({ workspaces: [{ workspace_id: 'w1', label: 'vault', folder: '/home/u/vault' }], tabs: [], panes: [] });
    client.createTab.mockResolvedValue({ tab_id: 'w1:t9', pane_id: 't9' });
    plugin.revealTab = vi.fn();
  });

  it('starts an agent by its command, in the vault folder', async () => {
    await plugin.startAgentConversation('claude');
    await plugin.startAgentConversation('cursor');
    expect(client.createTab.mock.calls).toEqual([
      ['w1', 'claude', '/home/u/vault', ['claude']],
      ['w1', 'cursor', '/home/u/vault', ['cursor-agent']]
    ]);
    expect(plugin.revealTab).toHaveBeenCalledWith('w1:t9');
  });

  it('opens a shell tab', async () => {
    await plugin.newShellTab();
    expect(client.createTab).toHaveBeenCalledWith('w1', 'shell', '/home/u/vault', undefined);
  });

  it('reports failures, such as Herdr being closed', async () => {
    client.createTab.mockRejectedValue(new Error('open Herdr to change its spaces and tabs'));
    await plugin.startAgentConversation('claude');
    expect(notices).toEqual(['Error starting agent: open Herdr to change its spaces and tabs']);
  });
});

describe('closeConversationTab', () => {
  beforeEach(() => {
    plugin.refreshState = vi.fn();
  });

  it('opens a shell first when closing the last tab, so the space survives', async () => {
    client.snapshot.mockResolvedValue(vaultSnapshot(['t1']));
    await plugin.closeConversationTab(conv(1));
    expect(client.createTab).toHaveBeenCalledWith('w1', 'shell', 'vault');
    expect(client.closeTab).toHaveBeenCalledWith('w1:t1');
  });

  it('just closes when other tabs remain', async () => {
    client.snapshot.mockResolvedValue(vaultSnapshot(['t1', 't2']));
    await plugin.closeConversationTab(conv(1));
    expect(client.createTab).not.toHaveBeenCalled();
  });

  it('reports failures', async () => {
    client.snapshot.mockRejectedValue(new Error('down'));
    await plugin.closeConversationTab(conv(1));
    expect(notices).toEqual(['Failed to close tab: down']);
  });
});

describe('refresh coalescing', () => {
  it('runs one snapshot request at a time, and calls made meanwhile share one follow-up', async () => {
    let release!: () => void;
    client.snapshot.mockImplementation(() => new Promise((r) => (release = () => r({ workspaces: [], tabs: [], panes: [] }))));
    const first = plugin.refreshState();
    await Promise.resolve();
    await Promise.resolve();
    const second = plugin.refreshState();
    const third = plugin.refreshState();
    expect(second).toBe(third);
    expect(client.snapshot).toHaveBeenCalledTimes(1);
    release();
    await first;
    await vi.waitFor(() => expect(client.snapshot).toHaveBeenCalledTimes(2));
    release();
    await second;
    expect(client.snapshot).toHaveBeenCalledTimes(2);
  });
});

describe('agent skill', () => {
  it('offers the skill once, and a no writes nothing', async () => {
    plugin.installAgentSkill = vi.fn();
    expect(plugin.wantsSkillOffer()).toBe(true);
    await plugin.answerSkillOffer(false);
    expect(plugin.wantsSkillOffer()).toBe(false);
    expect(plugin.installAgentSkill).not.toHaveBeenCalled();
  });

  it('installs the skill in .agents, linked from .claude over an older copy', async () => {
    const vault = mkdtempSync(join(tmpdir(), 'vault-'));
    mkdirSync(join(vault, '.claude/skills/herdr-open'), { recursive: true });
    plugin.app.vault.adapter = Object.assign(new FileSystemAdapter(vault), {
      mkdir: async (p: string) => void mkdirSync(join(vault, p), { recursive: true }),
      write: async (p: string, data: string) => writeFileSync(join(vault, p), data)
    });
    await plugin.installAgentSkill();
    expect(readlinkSync(join(vault, '.claude/skills/herdr-open'))).toBe('../../.agents/skills/herdr-open');
    const skill = readFileSync(join(vault, '.claude/skills/herdr-open/SKILL.md'), 'utf8');
    expect(skill).toContain('name: herdr-open');
    expect(skill).toContain('obsidian://open?path=');
  });
});
