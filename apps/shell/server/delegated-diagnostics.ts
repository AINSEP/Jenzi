import { ToolInputError } from '@jini-ai/core';
import { isIncidentId, recordFailureCopy, type ErrorReporter } from '@jini-ai/core/errors/reporter';
import { serverLogsAgentToolCatalog } from '@jini-ai/diagnostics/server-logs/agent-tools';
import { WorkspaceBuildError } from './composition/slices/preview.ts';
import { isEditableSourcePath } from '../src/shared/contracts.ts';

const logs = serverLogsAgentToolCatalog[0]!;
const reference = { type: 'string', description: 'The complete ERR reference printed by a failed action.' };
export const incidentTool = {
  ...logs,
  description:
    'Read redacted server and app incident log entries, filtered by severity, time, text, or ERR reference.\n' +
    'Use when: investigating an ERR-... incident reference printed by a failed action, or checking recent local server/app warnings and errors.\n' +
    'Don\'t use when: checking only whether incident capture is active — use observability.status instead; reading browser Preview console/runtime logs — use workspace.web_logs instead; reading Expo Metro/phone logs — use workspace.phone_logs instead; listing recent chat replies — use chat.run_history instead.\n' +
    'Arguments: level (optional minimum severity: "debug", "info", "warn", or "error"); sinceIso (optional ISO-8601 date-time lower bound); limit (optional max number of newest matching entries); contains (optional literal text filter); reference or errorReference (optional complete ERR-... reference; do not combine with a different contains value).\n' +
    'Returns: { capturing, entries } scoped to the active app in app chat or the whole installation in main chat. If capturing is false, an empty entries list does not prove there were no incidents.\n' +
    'Side effects: None; read-only.\n' +
    'Fails when: reference/errorReference is not a valid complete ERR ID or conflicts with contains (ToolInputError).\n' +
    'Keywords: incident logs, error reference, server errors. Example requests: "Look up error ERR-1a2b-3c4d for me"; "Show the latest error logs for this app".',
  inputExample: { level: 'error', limit: 20 },
  inputSchema: { ...logs.inputSchema, properties: { ...logs.inputSchema.properties, reference, errorReference: reference } },
};

/** Keep Jini's severity, time, limit and text filters, including the original permission check. */
export function incidentFilters(input: Record<string, unknown>) {
  const { reference, errorReference, ...filters } = input;
  if (reference === undefined && errorReference === undefined) return filters;
  const id = reference ?? errorReference;
  if (!isIncidentId(id) || [reference, errorReference, filters.contains].some(value => value !== undefined && value !== id)) {
    throw new ToolInputError({ message: 'Use a single complete ERR reference, or search for text with contains.' });
  }
  return { ...filters, contains: id };
}

function reportableFailure(tool: string, error: unknown) {
  // Approval refusals and input mistakes stay out of the incident log.
  return !(error instanceof ToolInputError) || (tool === 'workspace.delete_files' && error instanceof WorkspaceBuildError);
}

// Rollup diagnostics can include source, stack frames and absolute paths. Only
// disclose a local import and an editable project path from its resolution error.
function unresolvedImport(error: unknown) {
  if (error instanceof WorkspaceBuildError) return error.unresolvedImport;
  if (!(error instanceof Error) || !error.message.startsWith('Web build failed.')) return;
  const match = /Could not resolve "([^"]{1,183})" from "([^"]{1,200})"/.exec(error.message.slice(0, 1000));
  if (match) return { path: match[1]!, importer: match[2]! };
}

function workspaceImportCause(error: unknown) {
  const missing = unresolvedImport(error);
  if (!missing) return;
  const { path, importer } = missing;
  if (!/^\.\.?\/[\w./-]{1,180}$/.test(path) || !isEditableSourcePath(importer)) return;
  if (/ERR-[\da-f]{4}-/i.test(path + ' ' + importer)) return;
  return 'Could not resolve import "' + path + '" from ' + importer + '.';
}

/** Record while the authenticated app and revision are still in scope. An exception
 * escaping the handler otherwise gets a generic reference outside that app's log.
 */
export function delegatedFailure(tool: string, error: unknown, reporter: ErrorReporter) {
  if (!reportableFailure(tool, error)) return error;
  let message: string;
  switch (tool) {
    case 'workspace.write_files': {
      const cause = workspaceImportCause(error);
      message = cause
        ? cause + ' Check the relative path or save the missing module in the same batch.'
        : 'Could not save the batch. Check the build in Preview and reread the current workspace before retrying.';
      break;
    }
    case 'workspace.delete_files': {
      const cause = workspaceImportCause(error);
      message = cause
        ? cause + ' Keep the file or remove its import before retrying the deletion.'
        : 'Could not delete the batch. Check the build in Preview and reread the current workspace before retrying.';
      break;
    }
    case 'design.preview.capture':
      message = 'Could not capture this preview. Open the selected face in Preview and check its build.';
      break;
    case 'workspace.phone_qr':
      message = 'Could not start the phone preview. Check workspace.phone_logs for the latest Metro output.';
      break;
    default:
      return error;
  }
  // Jini writes the step to its bounded, redacted log header. Only the safe
  // explanation above belongs there, never the original exception or its stack.
  const step = `${tool} (${message})`;
  return new ToolInputError({ message: recordFailureCopy({ error, step, operation: 'tool.call', message }, { reporter }) });
}
