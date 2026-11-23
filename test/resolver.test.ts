import { describe, it, expect, vi } from 'vitest';
import { AgentResolver, compareConversationsByStatus, Conversation } from '../src/resolver';
import { Pane, Snapshot } from '../src/herdrClient';

const snap = (s: Partial<Snapshot>): Snapshot => ({ panes: [], tabs: [], workspaces: [], ...s });
const pane = (p: Partial<Pane>): Pane => ({ pane_id: 't1', tab_id: 'tb1', workspace_id: 'w1', cwd: '', agent_status: 'unknown', ...p });

describe('findWorkspaceForFolder', () => {
  const resolver = new AgentResolver({ createWorkspace: vi.fn() });

  it('prefers the space made for the folder', () => {
    const s = snap({
      workspaces: [
        { workspace_id: 'w1', label: 'other', folder: '/home/u' },
        { workspace_id: 'w2', label: 'vault', folder: '/home/u/vault' }
      ],
      panes: [pane({ workspace_id: 'w1', cwd: '/home/u/vault' })]
    });
    expect(resolver.findWorkspaceForFolder(s, '/home/u/vault')?.workspace_id).toBe('w2');
  });

  it('falls back to a space with a terminal in the folder', () => {
    const s = snap({
      workspaces: [{ workspace_id: 'w1', label: 'other', folder: '/home/u' }],
      panes: [pane({ workspace_id: 'w1', cwd: '/home/u/vault/' })]
    });
    expect(resolver.findWorkspaceForFolder(s, '/home/u/vault')?.workspace_id).toBe('w1');
  });

  it('normalises Windows separators and trailing slashes', () => {
    const s = snap({ workspaces: [{ workspace_id: 'w1', label: 'vault', folder: 'C:\\Users\\u\\vault\\' }] });
    expect(resolver.findWorkspaceForFolder(s, 'C:/Users/u/vault')?.workspace_id).toBe('w1');
  });

  it('returns null when nothing matches', () => {
    expect(resolver.findWorkspaceForFolder(snap({}), '/v')).toBeNull();
  });
});

describe('ensureWorkspace', () => {
  it('returns the existing space without creating one', async () => {
    const createWorkspace = vi.fn();
    const resolver = new AgentResolver({ createWorkspace });
    const s = snap({ workspaces: [{ workspace_id: 'w1', label: 'vault', folder: '/home/u/vault' }] });
    expect(await resolver.ensureWorkspace('/home/u/vault', s)).toBe('w1');
    expect(createWorkspace).not.toHaveBeenCalled();
  });

  it('creates a space for the folder, named after it', async () => {
    const createWorkspace = vi.fn(async () => ({ workspace: { workspace_id: 'w9' } }));
    const resolver = new AgentResolver({ createWorkspace });
    expect(await resolver.ensureWorkspace('/home/u/vault/', snap({}))).toBe('w9');
    expect(createWorkspace).toHaveBeenCalledWith('/home/u/vault', 'vault');
  });
});

describe('buildConversations', () => {
  const resolver = new AgentResolver({ createWorkspace: vi.fn() });

  it("builds one conversation per vault tab with a terminal, in Herdr's order", () => {
    const s = snap({
      workspaces: [
        { workspace_id: 'w1', label: 'vault', folder: '/v' },
        { workspace_id: 'w2', label: 'other', folder: '/o' }
      ],
      tabs: [
        { tab_id: 'tb2', workspace_id: 'w1', label: 'notes' },
        { tab_id: 'tb1', workspace_id: 'w1', label: '' },
        { tab_id: 'tb3', workspace_id: 'w1', label: 'a board' },
        { tab_id: 'tb4', workspace_id: 'w2', label: 'elsewhere' }
      ],
      panes: [
        pane({ pane_id: 't2', tab_id: 'tb2', agent_status: 'idle' }),
        pane({ pane_id: 't1', tab_id: 'tb1', agent: 'claude', agent_status: 'working' }),
        pane({ pane_id: 't4', tab_id: 'tb4', workspace_id: 'w2' })
      ]
    });
    expect(resolver.buildConversations(s, '/v')).toEqual([
      { tab_id: 'tb2', workspace_id: 'w1', pane_id: 't2', agent: null, status: 'idle', label: 'notes', running: true },
      { tab_id: 'tb1', workspace_id: 'w1', pane_id: 't1', agent: 'claude', status: 'working', label: 'claude', running: true }
    ]);
  });

  it('returns [] when there is no vault space', () => {
    expect(resolver.buildConversations(snap({}), '/v')).toEqual([]);
  });
});

describe('compareConversationsByStatus', () => {
  it('orders blocked > working > done > idle > unknown, then by label', () => {
    const c = (label: string, status: string) => ({ label, status }) as Conversation;
    const list = [c('b', 'idle'), c('a', 'idle'), c('x', 'unknown'), c('y', 'done'), c('z', 'working'), c('w', 'blocked')];
    expect(list.sort(compareConversationsByStatus).map((x) => x.label)).toEqual(['w', 'z', 'y', 'a', 'b', 'x']);
  });
});
