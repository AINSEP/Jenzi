import { phonePreviewOperation, type Operations } from '../src/shared/contracts.ts';

export type ExemptKind = 'owner-approval' | 'owner-chat' | 'owner-setting' | 'owner-input' | 'ui-layout' | 'transport';
export type UiOnlyControl =
  | 'workspace.local_server' | 'workspace.terminal' | 'terminal.stdin' | 'terminal.scrollback' | 'terminal.resize' | 'terminal.events'
  | 'store.fixture'
  | 'chat.record_voice'
  | 'execution.selection' | 'execution.credential'
  | 'shell.theme' | 'shell.pop_out' | 'shell.sidebar' | 'apps.open' | 'shell.page_context'
  | 'shell.open_page' | 'shell.back' | 'shell.forward' | 'shell.sidebar_tab' | 'shell.app_switcher'
  | 'workspace.select_tab' | 'workspace.select_file' | 'design.screen.select' | 'workspace.phone_panel'
  | 'design.screen.build' | 'design.canvas.view' | 'design.image.upload' | 'design.image.read' | 'design.image.add' | 'design.preview.capture' | 'design.screen.capture'
  | 'workspace.preview_status' | 'workspace.undo'
  | 'shipping.push' | 'shipping.publish'
  | 'observability.memory' | 'observability.open' | 'observability.logs' | 'observability.copy' | 'observability.gaps'
  | 'plugins.inspect' | 'agent_plugins.inspect' | 'plugins.select' | 'agent_plugins.select'
  | 'agent_plugins.choose_zip' | 'plugins.surface_frame'
  | 'app_admin.setup' | 'app_admin.sign_in' | 'app_admin.sign_out' | 'app_admin.people.list' | 'app_admin.people.add'
  | 'app_media.list' | 'app_media.upload' | 'app_media.replace' | 'app_media.update' | 'app_media.delete'
  | 'skills.open' | 'skills.list' | 'skills.files' | 'skills.github_install' | 'skills.choose_files'
  | 'skills.set_enabled' | 'skills.remove'
  | 'external_mcp.open' | 'external_mcp.list' | 'external_mcp.save' | 'external_mcp.probe'
  | 'external_mcp.admissions' | 'external_mcp.set_access' | 'external_mcp.sign_in' | 'external_mcp.remove';
type DelegatedOnlyOperation = 'apps.inspect' | 'chat.run_history' | 'workspace.add_package' | 'workspace.list_packages' | 'workspace.update_package'
  | 'workspace.remove_package' | 'workspace.delete_files' | 'apps.move_feature';

type Entry = { tool: string } | { exempt: ExemptKind; reason: string };
const chat = { exempt: 'owner-chat', reason: 'Manages the owner’s conversations.' } as const;
const transport = { exempt: 'transport', reason: 'Internal shell transport.' } as const;

export const parity = {
  'apps.inspect': { tool: 'apps.inspect' },
  'chat.behavior.get': { tool: 'settings_get_effective' },
  'chat.behavior.set': { tool: 'settings_set_value' },
  'chat.run_history': { tool: 'chat.run_history' },
  'store.fixture': { exempt: 'owner-input', reason: 'Only the owner can select fixtures, enter synthetic keys or approve a store effect.' },
  'settings.chat_edits.get': { exempt: 'owner-setting', reason: 'Jenzi Settings reads the owner’s cross-app chat permission.' },
  'settings.chat_edits.set': { exempt: 'owner-setting', reason: 'Only the owner can grant cross-app editing access.' },
  'settings.storage_retention.get': { tool: 'settings.storage_retention.get' },
  'settings.storage_retention.set': { tool: 'settings.storage_retention.set' },
  'settings.local_access.get': { tool: 'settings.local_access.get' },
  'settings.local_access.set': { tool: 'settings.local_access.set' },
  'settings.local_access.session': { exempt: 'owner-setting', reason: 'Jenzi Settings displays the MCP token for a signed-in session.' },
  'execution.selection': { tool: 'settings_set_value' },
  'chat.multi_agent_preference': { tool: 'settings_set_value' },
  'execution.credential': { exempt: 'owner-setting', reason: 'Provider key entry and disconnect belong to the owner’s secure form.' },
  'observability.open': { tool: 'shell.open_page' },
  'observability.logs': { tool: 'system_read_server_logs' },
  'observability.copy': { tool: 'system_read_server_logs' },
  'observability.gaps': { tool: 'tool_gaps_list' },
  'observability.memory': { tool: 'diagnostics.memory.get' },
  'observability.memory_stop': { exempt: 'owner-input', reason: 'The owner can stop a running phone preview from its Memory row.' },
  'observability.status': { tool: 'observability.status' },
  'plugins.list': { tool: 'plugins.list' },
  'plugins.install': { tool: 'plugins.install' },
  'plugins.enable': { tool: 'plugins.enable' },
  'plugins.disable': { tool: 'plugins.disable' },
  'plugins.remove': { tool: 'plugins.remove' },
  'agent_plugins.list': { tool: 'agent_plugins.list' },
  'agent_plugins.read_skill': { tool: 'agent_plugins.read_skill' },
  'agent_plugins.read_file': { tool: 'agent_plugins.read_file' },
  'agent_plugins.install': { tool: 'agent_plugins.install' },
  'agent_plugins.enable': { tool: 'agent_plugins.enable' },
  'agent_plugins.disable': { tool: 'agent_plugins.disable' },
  'agent_plugins.uninstall': { tool: 'agent_plugins.uninstall' },
  'plugins.inspect': { tool: 'plugins.list' },
  'agent_plugins.inspect': { tool: 'agent_plugins.list' },
  'plugins.select': { tool: 'shell.open_page' },
  'agent_plugins.select': { tool: 'shell.open_page' },
  'agent_plugins.choose_zip': { exempt: 'owner-input', reason: 'The file chooser supplies the local ZIP for agent_plugins.install.' },
  'skills.open': { tool: 'shell.open_page' },
  'skills.list': { tool: 'skills.list' },
  'skills.files': { tool: 'skills.files' },
  'skills.github_install': { tool: 'skills_install' },
  'skills.choose_files': { exempt: 'owner-input', reason: 'Only the owner chooses local skill files, folders, or ZIPs.' },
  'skills.set_enabled': { tool: 'skills.set_enabled' },
  'skills.remove': { tool: 'skills.remove' },
  'external_mcp.open': { tool: 'shell.open_page' },
  'external_mcp.list': { tool: 'external_mcp_list' },
  'external_mcp.save': { tool: 'external_mcp_save' },
  'external_mcp.probe': { tool: 'external_mcp_probe_connection' },
  'external_mcp.admissions': { tool: 'external_mcp_get_admissions' },
  'external_mcp.set_access': { tool: 'external_mcp_save' },
  'external_mcp.sign_in': { tool: 'external_mcp_oauth_connect' },
  'external_mcp.remove': { tool: 'external_mcp_delete' },
  'plugins.surface_frame': { exempt: 'transport', reason: 'The iframe renders the enabled view discovered through plugins.list.' },
  'shell.open_page': { tool: 'shell.open_page' },
  'shell.back': { tool: 'shell.back' },
  'shell.forward': { tool: 'shell.forward' },
  'shipping.connect': { tool: 'shipping.connect' },
  'shipping.connections': { tool: 'shipping.connections' },
  'shipping.verify': { tool: 'shipping.verify' },
  'shipping.providers': { exempt: 'transport', reason: 'Loads the fixed, bundled provider form descriptors.' },
  'shipping.cloudflare_connection': { exempt: 'transport', reason: 'Load the bundled target and saved owner form metadata.' },
  'shipping.cloudflare_save': { exempt: 'owner-input', reason: 'Only the owner can seal the Cloudflare token for this app.' },
  'shipping.credential_save': { exempt: 'owner-input', reason: 'Only the owner names the repository to connect. The GitHub token comes from the Secrets page, never from chat.' },
  'shipping.download': { tool: 'shipping.download' },
  'shipping.push_plan': { tool: 'shipping.push_plan' },
  'shipping.publish_plan': { tool: 'shipping.publish_plan' },
  'shipping.publish': { tool: 'shipping.publish' },
  'shipping.publish_status': { tool: 'shipping.publish_status' },
  'shipping.push': { tool: 'shipping.push' },
  'apps.delete': { tool: 'apps.delete' },
  'appearance.get': { tool: 'appearance.get' },
  'appearance.set': { tool: 'appearance.set' },
  'appearance.migrate_mode': { exempt: 'transport', reason: 'One-time migration of the owner’s legacy browser color mode.' },
  'appearance.import': { tool: 'appearance.import' },
  'appearance.fonts': { exempt: 'transport', reason: 'Streams an imported package’s font files to the shell for @font-face.' },
  'appearance.backdrop': { exempt: 'transport', reason: 'Streams an imported package’s pictures to the shell.' },
  'appearance.export': { tool: 'appearance.export' },
  'appearance.remove': { exempt: 'owner-setting', reason: 'Removes a theme file the owner imported.' },
  'secrets.list': { tool: 'secrets.list' },
  'secrets.save': { exempt: 'owner-input', reason: 'A saved secret value is owner input only and must not enter a model prompt.' },
  'secrets.delete': { tool: 'secrets.delete' },
  'trash.list': { tool: 'trash.list' },
  'trash.restore': { tool: 'trash.restore' },
  'trash.purge': { tool: 'trash.purge' },
  'design.board.remove': { tool: 'design.board.remove' },
  'apps.list': { tool: 'apps.list' },
  'apps.open': { tool: 'apps.open' },
  'shell.page_context': { tool: 'shell.page_context' },
  // The sidebar's Jenzi | <app> tabs follow the page: apps.open lands on an app's page (app tab), shell.open_page on a Jenzi one.
  'shell.sidebar_tab': { tool: 'apps.open' },
  'shell.app_switcher': { tool: 'apps.open' },
  'workspace.select_tab': { tool: 'apps.open' },
  'workspace.select_file': { tool: 'apps.open' },
  'design.screen.select': { tool: 'apps.open' },
  'apps.add_face': { tool: 'apps.add_face' },
  'apps.move_feature': { tool: 'apps.move_feature' },
  'apps.remove_added_face': { exempt: 'owner-input', reason: 'Only the owner can remove the unchanged added face in Preview.' },
  'apps.create': { tool: 'apps.create' },
  'apps.rename': { tool: 'workspace.rename_app' },
  'chat.list': chat,
  'chat.creation': chat,
  'chat.file_links': chat,
  'chat.recent': chat,
  'chat.create': chat,
  'chat.messages': chat,
  'chat.rename': chat,
  'chat.delete': chat,
  'chat.save': chat,
  'chat.import': chat,
  'folders.probe': transport,
  'folders.pick': { exempt: 'owner-input', reason: 'The owner chooses which local folder to attach.' },
  'folders.validate': transport,
  'workspace.read': { tool: 'workspace.read' },
  'workspace.read_source': { tool: 'workspace.read' },
  'workspace.check_code': { tool: 'workspace.check_code' },
  'workspace.add_code_checks': { exempt: 'owner-approval', reason: 'Only the owner can add developer tooling to an existing app.' },
  'workspace.backend_status': { tool: 'workspace.backend_status' },
  'workspace.backend_enable': { tool: 'workspace.backend_enable' },
  'workspace.backend_stop': { tool: 'workspace.backend_stop' },
  'workspace.backend_admin': { tool: 'workspace.backend_admin' },
  'app_admin.setup': { exempt: 'owner-input', reason: 'workspace.backend_admin opens the private setup form. Only the owner types the first password.' },
  'app_admin.sign_in': { exempt: 'owner-input', reason: 'workspace.backend_admin opens the sign-in form. The assistant cannot submit credentials.' },
  'app_admin.sign_out': { exempt: 'owner-input', reason: 'The owner controls the app’s private sign-in session.' },
  'app_admin.people.list': { tool: 'members_list' },
  'app_admin.people.add': { tool: 'members_create' },
  'app_media.list': { tool: 'app_media.list' },
  'app_media.upload': { tool: 'app_media.upload' },
  'app_media.replace': { tool: 'app_media.replace' },
  'app_media.update': { tool: 'app_media.update' },
  'app_media.delete': { tool: 'app_media.delete' },
  'workspace.board': { tool: 'workspace.board' },
  'workspace.save_file': { tool: 'workspace.write_files' },
  'workspace.preview': transport,
  'workspace.preview_shown': transport,
  'workspace.preview_errors': transport,
  'workspace.preview_repair_state': transport,
  'workspace.expo_download': { tool: 'workspace.phone_qr' },
  'workspace.write_files': { tool: 'workspace.write_files' },
  'workspace.build': { tool: 'workspace.build' },
  'workspace.run_tests': { tool: 'workspace.run_tests' },
  'expo.dev_build': { tool: 'expo.dev_build' },
  'expo.dev_build_status': { tool: 'expo.dev_build_status' },
  'expo.dev_build_usage': { exempt: 'owner-approval', reason: 'The approval card displays the profile’s local monthly count before the owner can start a build.' },
  'workspace.refresh_preview': { tool: 'workspace.refresh_preview' },
  'workspace.offline_todo': { tool: 'workspace.apply_starter' },
  'agent.inventory': { exempt: 'owner-setting', reason: 'The owner selects the chat engine.' },
  'agent.reply': chat,
  'chat.record_voice': { exempt: 'owner-input', reason: 'Only a pointer gesture from the owner starts the microphone; the transcript is an unsent draft.' },
  'shell.theme': { tool: 'appearance.set' },
  'shell.pop_out': { exempt: 'ui-layout', reason: 'Places an existing pane in another window.' },
  'shell.sidebar': { exempt: 'ui-layout', reason: 'Changes only the shell layout.' },
  'workspace.phone_panel': { tool: 'workspace.phone_qr' },
  'workspace.phone_control': { tool: 'workspace.phone_control' },
  'workspace.android_phone': { tool: 'workspace.android_phone' },
  [phonePreviewOperation]: { exempt: 'owner-input', reason: 'Only the owner panel receives the live LAN URL. The assistant controls sharing through workspace.phone_qr.' },
  'workspace.preview_status': { tool: 'workspace.preview_status' },
  'workspace.undo': { tool: 'workspace.undo_turn' },
  'workspace.undo_turn': { tool: 'workspace.undo_turn' },
  'workspace.turns': { tool: 'workspace.turns' },
  'workspace.terminal': { tool: 'workspace.terminal' },
  'workspace.local_server': { tool: 'workspace.local_server' },
  'terminal.stdin': { exempt: 'owner-input', reason: 'Only the owner writes to the line-mode shell.' },
  'terminal.scrollback': { exempt: 'owner-input', reason: 'Raw shell output stays in the Workbench.' },
  'terminal.resize': transport,
  'terminal.events': transport,
  'workspace.confirmation_answer': { exempt: 'owner-approval', reason: 'Records the owner’s one-time answer in the calling window.' },
  'workspace.add_package': { tool: 'workspace.add_package' },
  'workspace.list_packages': { tool: 'workspace.list_packages' },
  'workspace.update_package': { tool: 'workspace.update_package' },
  'workspace.remove_package': { tool: 'workspace.remove_package' },
  'workspace.delete_files': { tool: 'workspace.delete_files' },
  'design.board.list': { tool: 'design.board.list' },
  'design.board.create': { tool: 'design.board.create' },
  'design.board.add_sample': { tool: 'design.board.add_sample' },
  'design.board.open': { tool: 'design.board.open' },
  'design.view.read': transport,
  'design.view.open': transport,
  'design.screen.add': { tool: 'design.screen.add' },
  'design.screen.update': { tool: 'design.screen.update' },
  'design.screen.duplicate': { tool: 'design.screen.duplicate' },
  'design.screen.remove': { tool: 'design.screen.remove' },
  'design.screen.read': { tool: 'design.screen.read' },
  'design.sketch.add': { tool: 'design.sketch.add' },
  'design.board.arrange': { tool: 'design.board.arrange' },
  'design.board.layout': { exempt: 'owner-input', reason: 'Saves what the owner drags and draws on the board editor. Agents move items with design.board.arrange and add marks with design.sketch.add.' },
  'design.capture.poll': transport,
  'design.screen.measure': transport,
  'design.preview.capture': { tool: 'design.preview.capture' },
  'design.image.upload': { exempt: 'owner-input', reason: 'The owner drops or picks a local PNG or JPEG.' },
  'design.image.read': { tool: 'design.image.read' },
  'design.image.add': { tool: 'design.image.add' },
  'design.screen.capture': { tool: 'design.screen.capture' },
  'design.undo_turn': { tool: 'design.undo_turn' },
  'design.screen.build': { exempt: 'owner-chat', reason: 'Prefills a workspace chat draft without sending it.' },
  'design.canvas.view': { exempt: 'ui-layout', reason: 'Pan and zoom change only the local canvas view.' },
} satisfies Record<keyof Operations | UiOnlyControl | DelegatedOnlyOperation | typeof phonePreviewOperation, Entry>;

export const { 'observability.memory': desktopMemoryParity, ...browserParity } = parity;

/** Variant-level parity for the optional local Admin, checked with the opted-in tool catalog. */
export const appBackendParity = {
  'app_admin.records.list': { tool: 'collections_entry_list' },
  'app_admin.records.navigate_list': { tool: 'workspace.backend_admin' },
  'app_admin.records.navigate_new': { tool: 'workspace.backend_admin' },
  'app_admin.records.navigate_saved': { tool: 'workspace.backend_admin' },
  'app_admin.records.create.slug': { tool: 'collections_entry_create' },
  'app_admin.records.create.title': { tool: 'collections_entry_create' },
  'app_admin.records.create.quantity': { tool: 'collections_entry_create' },
  'app_admin.records.update.title': { tool: 'collections_entry_update' },
  'app_admin.records.update.quantity': { tool: 'collections_entry_update' },
  'app_admin.records.lifecycle.publish': { tool: 'collections_entry_publish' },
  'app_admin.records.lifecycle.unpublish': { tool: 'collections_entry_unpublish' },
  'app_admin.records.confirm': { exempt: 'owner-approval', reason: 'Only the owner answers a card for an exact live record change.' },
  'app_admin.records.cancel': { exempt: 'owner-approval', reason: 'Only the owner can decline a live record change on the card.' },
} as const satisfies Record<string, Entry>;

type Issue =
  | { kind: 'unmapped-operation'; operation: string }
  | { kind: 'missing-tool'; operation: string; tool: string }
  | { kind: 'unguided-tool'; tool: string };

export function checkParity({ parity, catalog, guideText }: {
  parity: Readonly<Record<string, Entry | undefined>>;
  catalog: readonly string[];
  guideText: string;
}): Issue[] {
  const issues: Issue[] = [];
  const catalogTools = new Set(catalog);
  const guidedTools = new Set(guideText.match(/\b\w+(?:[.-]\w+)*\b/g) ?? []);
  for (const [operation, entry] of Object.entries(parity)) {
    if (!entry) issues.push({ kind: 'unmapped-operation', operation });
    else if ('tool' in entry && !catalogTools.has(entry.tool)) {
      issues.push({ kind: 'missing-tool', operation, tool: entry.tool });
    }
  }
  for (const tool of catalogTools) {
    if (!guidedTools.has(tool)) issues.push({ kind: 'unguided-tool', tool });
  }
  return issues;
}
