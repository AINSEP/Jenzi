import type { ConfirmationSurfaceSpec } from '@jini-ai/ui/mcp-ui/surfaces';
import type { AppSummary, WindowEvent, WorkspaceSource } from '../../src/shared/contracts.ts';
import type { PageContext } from '../../src/shared/shell-pages.ts';
import type { bindAppBackend } from '../composition/slices/app-backend.ts';
import type { DesignTurn } from '../composition/slices/trash.ts';
import type { PreviewRepairTurn } from '../preview-repair.ts';

export type WorkspaceScope = { id: string; snapshot: WorkspaceSource; updated?: WorkspaceSource; turnId?: string; renamedApp?: AppSummary };
export type Confirmation = Pick<ConfirmationSurfaceSpec, 'title' | 'description' | 'details' | 'detailDisclosure'> & {
  binding?: Readonly<Record<string, string | number>> };
export const repairTools = new Set(['workspace.preview_status', 'workspace.read', 'workspace.write_files']);
export type AgentToolScope = { previewRepair?: PreviewRepairTurn; ainsep?: ReturnType<typeof import('../ainsep-tools.ts').ainsepRun>; workspace?: WorkspaceScope; designTurn?: DesignTurn; onConfirm?: (card: Confirmation) => Promise<'confirm' | 'deny'>; cwd?: string; resumeSessionId?: string | null; onToolActivity?: () => void; onLanding?: (event: Extract<WindowEvent, { type: 'navigate' | 'history' }>) => void; onTerminal?: (event: Extract<WindowEvent, { type: 'terminal' }>) => void; onLocalAccessChanged?: (mode: 'open' | 'locked') => void; onExecutionSettingsChanged?: () => void; windowId?: string; pageContext?: PageContext | null; userMessage?: string; replyLength?: 'short' | 'detailed'; preferSubagents?: boolean; folders?: string[]; appEntries?: boolean; ownerEntries?: ReturnType<ReturnType<typeof bindAppBackend>['ownerEntries']> };
