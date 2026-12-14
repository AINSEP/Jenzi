import { ConversationList, defaultConversationListHooks } from '@jini-ai/chat/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import { DockConversationList } from '../src/react/kit.tsx';

const props = { conversations: [], activeConversationId: null, onSelect: vi.fn(), onCreate: vi.fn() };

test('the dock forwards the host hooks to the real conversation switcher', () => {
  const hooks = {
    useT: vi.fn(() => (text: string) => 'Custom ' + text),
    useConversationListView: vi.fn(() => ({ open: false, active: { title: 'Selected thread' }, rootRef: { current: null } })),
  };
  const list = DockConversationList({ ...props, hooks });
  expect(list.type).toBe(ConversationList);
  expect(list.props.hooks).toBe(hooks);
  expect(list.props.onSelect).toBe(props.onSelect);
  const html = renderToStaticMarkup(list);
  expect(html).toContain('Custom Conversations — Selected thread');
  expect(hooks.useT).toHaveBeenCalledOnce();
  expect(hooks.useConversationListView).toHaveBeenCalledOnce();
});

test('an absent or incomplete hook pair uses the installed Chat defaults', () => {
  for (const hooks of [undefined, {}, { useT: vi.fn() }, { useConversationListView: vi.fn() }]) {
    expect(DockConversationList({ ...props, hooks }).props.hooks).toBe(defaultConversationListHooks);
  }
});
