import { describe, it, expect } from 'vitest';
import { compareConversationsByStatus, Conversation } from '../src/resolver';

describe('compareConversationsByStatus', () => {
  it('orders blocked > working > done > idle > unknown, then by label', () => {
    const c = (label: string, status: string) => ({ label, status }) as Conversation;
    const list = [c('b', 'idle'), c('a', 'idle'), c('x', 'unknown'), c('y', 'done'), c('z', 'working'), c('w', 'blocked')];
    expect(list.sort(compareConversationsByStatus).map((x) => x.label)).toEqual(['w', 'z', 'y', 'a', 'b', 'x']);
  });
});
