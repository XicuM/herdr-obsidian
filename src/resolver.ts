import { Snapshot, AgentStatus, Workspace } from './herdrClient';

export interface IWorkspaceCreator {
  createWorkspace(folder: string, label: string): Promise<{ workspace: { workspace_id: string } }>;
}

function normPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '');
}

export interface Conversation {
  tab_id: string;
  workspace_id: string;
  pane_id: string;
  agent: string | null;
  status: AgentStatus;
  label: string;
  running: boolean;
}

export const STATUS_PRIORITY: Record<string, number> = {
  blocked: 0,
  working: 1,
  done: 2,
  idle: 3,
  unknown: 4
};

export function compareConversationsByStatus(a: Conversation, b: Conversation): number {
  const prioDiff = (STATUS_PRIORITY[a.status] ?? 5) - (STATUS_PRIORITY[b.status] ?? 5);
  if (prioDiff !== 0) return prioDiff;
  return a.label.localeCompare(b.label);
}

export class AgentResolver {
  constructor(private client: IWorkspaceCreator) {}

  /** The vault's Herdr space: the one made for its folder, else one with a terminal there. */
  findWorkspaceForFolder(snapshot: Snapshot, folderPath: string): Workspace | null {
    const norm = normPath(folderPath);
    return snapshot.workspaces.find((w) => normPath(w.folder) === norm)
      ?? snapshot.workspaces.find((w) => snapshot.panes.some((p) => p.workspace_id === w.workspace_id && normPath(p.cwd) === norm))
      ?? null;
  }

  /** The vault's space, made for its folder if missing. */
  async ensureWorkspace(folderPath: string, snapshot: Snapshot): Promise<string> {
    const existing = this.findWorkspaceForFolder(snapshot, folderPath);
    if (existing) return existing.workspace_id;
    const norm = normPath(folderPath);
    const created = await this.client.createWorkspace(norm, norm.split('/').pop() || norm);
    return created.workspace.workspace_id;
  }

  /** The vault space's tabs, each with its first terminal. */
  buildConversations(snapshot: Snapshot, folderPath: string): Conversation[] {
    const ws = this.findWorkspaceForFolder(snapshot, folderPath);
    if (!ws) return [];
    return snapshot.tabs
      .filter((t) => t.workspace_id === ws.workspace_id)
      .flatMap((t) => {
        const pane = snapshot.panes.find((p) => p.tab_id === t.tab_id);
        if (!pane) return [];
        const agent = pane.agent || null;
        return [{
          tab_id: t.tab_id,
          workspace_id: ws.workspace_id,
          pane_id: pane.pane_id,
          agent,
          status: pane.agent_status,
          label: agent || t.label || 'shell',
          running: true
        }];
      });
  }
}
