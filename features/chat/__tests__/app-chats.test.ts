import { expect, test } from 'vitest';
import { mergeAppChats } from '../src/react/hooks.ts';
import { newestIdleChat } from '../src/react/thread-picker.ts';
import type { ChatMessage } from '@jini-ai/chat/core';

const own = [{ id: 'dash-1', title: 'Dashboard chat', titleSource: 'fallback' as const, messageCount: 2, createdAt: 1, updatedAt: 5 }];
const names = new Map([['app-a', 'Stillwave']]);

test('the Dashboard list also shows chats from apps, newest first, with the app name and a running flag', () => {
  const { conversations, foreign } = mergeAppChats({ own, names, recent: [
    { id: 'c1', appId: 'app-a', title: 'Build the player', messageCount: 6, updatedAt: 9, running: true },
    { id: 'dash-1', appId: null, title: 'Dashboard chat', messageCount: 2, updatedAt: 5, running: false },
  ] });
  expect(conversations.map(chat => chat.id)).toEqual(['c1', 'dash-1']);
  expect(conversations[0].title).toBe('Stillwave · Build the player (running)');
  expect(conversations.map(chat => chat.messageCount)).toEqual([6, 2]);
  expect(foreign.get('c1')).toBe('app-a');
});

test('chats of an app that no longer exists are not listed', () => {
  const { conversations } = mergeAppChats({ own, names, recent: [{ id: 'c2', appId: 'gone', title: 'x', messageCount: 0, updatedAt: 9, running: false }] });
  expect(conversations.map(chat => chat.id)).toEqual(['dash-1']);
});

test('every app chat stays reachable from the Dashboard list', () => {
  const recent = Array.from({ length: 60 }, (_, i) => ({ id: `c${i}`, appId: 'app-a', title: `Chat ${i}`, messageCount: i, updatedAt: 10 + i, running: false }));
  expect(mergeAppChats({ own, names, recent }).conversations).toHaveLength(own.length + recent.length);
});

test('a fresh tab opens the newest chat, but not one with a running reply', async () => {
  const port = (runStatus: ChatMessage['runStatus']) => ({
    listConversations: async () => [{ ...own[0], id: 'old', updatedAt: 1 }, { ...own[0], id: 'new', updatedAt: 2 }],
    loadMessages: async (): Promise<ChatMessage[]> => [{ id: 'reply', role: 'assistant', content: '', createdAt: 2, runStatus }],
  });
  expect(await newestIdleChat(port('succeeded'))).toBe('new');
  expect(await newestIdleChat(port('running'))).toBeNull();
});
