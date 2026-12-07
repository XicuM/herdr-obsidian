import { AgentStatus } from './herdrClient';

/** One of the vault's tabs: a herdr-core terminal, whose address is both ids. */
export interface Conversation {
  tab_id: string;
  pane_id: string;
  agent: string | null;
  status: AgentStatus;
  label: string;
  running: boolean;
  turn?: number;
  seen?: number;
}

export const STATUS_PRIORITY: Record<string, number> = {
  blocked: 0,
  working: 1,
  monitoring: 2,
  done: 3,
  idle: 4,
  unknown: 5
};

export function compareConversationsByStatus(a: Conversation, b: Conversation): number {
  const prioDiff = (STATUS_PRIORITY[a.status] ?? 5) - (STATUS_PRIORITY[b.status] ?? 5);
  if (prioDiff !== 0) return prioDiff;
  return a.label.localeCompare(b.label);
}
