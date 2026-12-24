// jini-first: glue — names Jenzi's own tool steps in the owner-facing failure message.
// Steps the Jenzi page calls directly. They are not assistant tools, so the catalog has no text for them.
const pageSteps: Record<string, string> = {
  'agent.inventory': 'Find local assistants', 'agent.reply': 'Get a chat reply', 'agent.reply.start': 'Start a chat reply',
  'agent.reply.status': 'Check the chat reply', 'agent.reply.follow': 'Follow the chat reply', 'agent.reply.stop': 'Stop the chat reply',
  'appearance.fonts': 'Load theme fonts', 'appearance.backdrop': 'Load theme pictures', 'appearance.migrate_mode': 'Keep your light or dark setting',
  'appearance.remove': 'Remove the theme', 'apps.remove_added_face': 'Remove the added web or mobile version',
  'apps.rename': 'Rename the app',
  'chat.create': 'Start a new chat', 'chat.creation': 'Open the app creation chat', 'chat.delete': 'Delete the chat',
  'chat.file_links': 'Find file links in the chat', 'chat.import': 'Import chat history', 'chat.list': 'List chats',
  'chat.messages': 'Load chat messages', 'chat.recent': 'Load recent chats', 'chat.record_voice': 'Save the voice message',
  'chat.rename': 'Rename the chat', 'chat.save': 'Save the chat',
  'design.view.open': 'Open the Design board', 'design.view.read': 'Load the Design board',
  'expo.dev_build_usage': 'Check Expo build usage',
  'folders.pick': 'Choose a folder', 'folders.probe': 'Check the folder', 'folders.validate': 'Check the folder',
  'observability.memory': 'Read memory use', 'observability.memory_stop': 'Stop the phone preview from Memory',
  'secrets.save': 'Save the secret',
  'settings.chat_edits.get': 'Read the chat edit setting', 'settings.chat_edits.set': 'Change the chat edit setting',
  'settings.local_access.session': 'Start local access',
  'shipping.cloudflare_connection': 'Check the Cloudflare connection', 'shipping.cloudflare_save': 'Save the Cloudflare connection',
  'shipping.credential_save': 'Save the publishing token', 'shipping.providers': 'List publishing services',
  'workspace.add_code_checks': 'Add code checks', 'workspace.confirmation_answer': 'Record your approval choice',
  'workspace.expo_download': 'Download Expo',
  'workspace.offline_todo': 'Add the offline to-do starter', 'workspace.phone_preview': 'Start the phone preview',
  'workspace.preview': 'Show the app preview', 'workspace.preview_errors': 'Report preview errors',
  'workspace.preview_repair_state': 'Check the preview repair', 'workspace.preview_shown': 'Confirm the preview is showing',
  'workspace.read_source': 'Read the app files', 'workspace.save_file': 'Save the file',
};

/**
 * The safe step and failure sentence for a tool call. The tool name comes from the request, so only text the server
 * already holds is used; an unknown name is never repeated back.
 * @param catalog The assistant tool catalog, passed in so this module stays free of its imports.
 * @complexity O(n) in the catalog size, on the failure path only.
 */
export function toolFailureMessage(tool: unknown,
  catalog: readonly { tool: string; capability: { description: string } }[]) {
  // A catalog description opens with one plain sentence that says what the tool does.
  const step = typeof tool !== 'string' ? undefined : Object.hasOwn(pageSteps, tool) ? pageSteps[tool]
    : catalog.find(entry => entry.tool === tool)?.capability.description
      .split('\n')[0]?.split(/\.(?:\s|$)/)[0];
  return { step: step || 'Execute action', message: step
    ? `Jenzi could not finish this step: ${step}.` : 'Jenzi could not finish this action.' };
}
