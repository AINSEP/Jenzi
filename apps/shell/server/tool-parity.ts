import { phonePreviewOperation, type Operations } from '../src/shared/contracts.ts';

export type ExemptKind = 'owner-approval' | 'owner-chat' | 'owner-setting' | 'owner-input' | 'ui-layout' | 'transport';
export type UiOnlyControl =
  | 'shell.theme' | 'shell.pop_out' | 'shell.sidebar' | 'apps.open' | 'shell.page_context'
  | 'shell.open_page' | 'shell.back' | 'shell.forward' | 'shell.sidebar_tab' | 'shell.app_switcher'
  | 'workspace.select_tab' | 'workspace.select_file' | 'design.screen.select' | 'workspace.phone_panel'
  | 'design.screen.build' | 'design.canvas.view' | 'design.image.upload' | 'design.image.read' | 'design.screen.capture'
  | 'workspace.preview_status' | 'workspace.undo';
type DelegatedOnlyOperation = 'workspace.add_package' | 'workspace.delete_files';

type Entry = { tool: string } | { exempt: ExemptKind; reason: string };
const chat = { exempt: 'owner-chat', reason: 'Manages the owner’s conversations.' } as const;
const transport = { exempt: 'transport', reason: 'Internal shell transport.' } as const;

export const parity = {
  'shell.open_page': { tool: 'shell.open_page' },
  'shell.back': { tool: 'shell.back' },
  'shell.forward': { tool: 'shell.forward' },
  'apps.delete': { tool: 'apps.delete' },
  'appearance.get': { tool: 'appearance.get' },
  'appearance.set': { tool: 'appearance.set' },
  'appearance.migrate_mode': { exempt: 'transport', reason: 'One-time migration of the owner’s legacy browser color mode.' },
  'appearance.import': { tool: 'appearance.import' },
  'appearance.fonts': { exempt: 'transport', reason: 'Streams an imported package’s font files to the shell for @font-face.' },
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
  'apps.create': { tool: 'apps.create' },
  'apps.rename': { tool: 'workspace.rename_app' },
  'chat.list': chat,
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
  'workspace.board': { tool: 'workspace.board' },
  'workspace.save_file': { tool: 'workspace.write_files' },
  'workspace.preview': transport,
  'workspace.preview_shown': transport,
  'workspace.preview_errors': transport,
  'workspace.expo_offer': { exempt: 'owner-approval', reason: 'Displays the SDK download approval.' },
  'workspace.expo_answer': { exempt: 'owner-approval', reason: 'Records the owner’s SDK decision.' },
  'workspace.write_files': { tool: 'workspace.write_files' },
  'workspace.build': { tool: 'workspace.build' },
  'workspace.refresh_preview': { tool: 'workspace.refresh_preview' },
  'workspace.offline_todo': { tool: 'workspace.apply_starter' },
  'agent.inventory': { exempt: 'owner-setting', reason: 'The owner selects the chat engine.' },
  'agent.agy_setup_offer': { exempt: 'owner-approval', reason: 'Displays the global Antigravity setup approval.' },
  'agent.agy_setup_answer': { exempt: 'owner-approval', reason: 'Records the owner’s global Antigravity setup decision.' },
  'agent.reply': chat,
  'shell.theme': { tool: 'appearance.set' },
  'shell.pop_out': { exempt: 'ui-layout', reason: 'Places an existing pane in another window.' },
  'shell.sidebar': { exempt: 'ui-layout', reason: 'Changes only the shell layout.' },
  'workspace.phone_panel': { tool: 'workspace.phone_qr' },
  [phonePreviewOperation]: { exempt: 'owner-input', reason: 'The owner starts LAN sharing from the Preview control.' },
  'workspace.preview_status': { tool: 'workspace.preview_status' },
  'workspace.undo': { tool: 'workspace.undo_turn' },
  'workspace.undo_turn': { tool: 'workspace.undo_turn' },
  'workspace.turns': { tool: 'workspace.turns' },
  'workspace.confirmation_answer': { exempt: 'owner-approval', reason: 'Records the owner’s one-time answer in the calling window.' },
  'workspace.add_package': { tool: 'workspace.add_package' },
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
  'design.capture.poll': transport,
  'design.screen.measure': transport,
  'design.image.upload': { exempt: 'owner-input', reason: 'The owner drops or picks a local PNG or JPEG.' },
  'design.image.read': { tool: 'design.image.read' },
  'design.screen.capture': { tool: 'design.screen.capture' },
  'design.undo_turn': { tool: 'design.undo_turn' },
  'design.screen.build': { exempt: 'owner-chat', reason: 'Prefills a workspace chat draft without sending it.' },
  'design.canvas.view': { exempt: 'ui-layout', reason: 'Pan and zoom change only the local canvas view.' },
} satisfies Record<keyof Operations | UiOnlyControl | DelegatedOnlyOperation | typeof phonePreviewOperation, Entry>;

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
  const guidedTools = new Set(Array.from(guideText.matchAll(/\b\w+\.\w+(?:\.\w+)*\b/g), match => match[0]));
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
