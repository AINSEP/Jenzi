import { ToolInputError } from '@jini-ai/core';
import { isIncidentId, recordFailureCopy, type ErrorReporter } from '@jini-ai/core/errors/reporter';
import { serverLogsAgentToolCatalog } from '@jini-ai/diagnostics/server-logs/agent-tools';
import { isEditableSourcePath } from '../src/shared/contracts.ts';

const logs = serverLogsAgentToolCatalog[0]!;
const reference = { type: 'string', description: 'The complete ERR reference printed by a failed action.' };
export const incidentTool = {
  ...logs,
  description: 'Read redacted incidents. Search by contains (text) or a complete reference (also called errorReference). ' +
    'Set level for minimum severity (debug, info, warn, error), sinceIso for an ISO-8601 date-time, and limit for the newest matching entries. ' +
    'If capturing is false, an empty result does not establish that there were no incidents. ' +
    'In app chat only the active app is visible. Lobby chat can read the whole installation. Read-only.',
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

// Rollup diagnostics can include source, stack frames and absolute paths. Only
// disclose a local import and an editable project path from its resolution error.
function writeCause(error: unknown) {
  if (!(error instanceof Error) || !error.message.startsWith('Web build failed.')) return;
  const match = /Could not resolve "(\.\.?\/[\w./-]{1,180})" from "([^"]{1,200})"/.exec(error.message.slice(0, 1000));
  if (!match || /ERR-[\da-f]{4}-/i.test(match[0])) return;
  const importer = match[2]!;
  if (!isEditableSourcePath(importer)) return;
  return 'Could not resolve import "' + match[1] + '" from ' + importer + '. Check the relative path or save the missing module in the same batch.';
}

/** Record while the authenticated app and revision are still in scope. An exception
 * escaping the handler otherwise gets a generic reference outside that app's log.
 */
export function delegatedFailure(tool: string, error: unknown, reporter: ErrorReporter) {
  const message = tool === 'workspace.write_files'
    ? writeCause(error) ?? 'Could not save the batch. Check the build in Preview and reread the current workspace before retrying.'
    : tool === 'design.preview.capture' ? 'Could not capture this preview. Open the selected face in Preview and check its build.'
      : tool === 'workspace.phone_qr' ? 'Could not start the phone preview. Check workspace.phone_logs for the latest Metro output.'
        : undefined;
  if (!message) return error;
  // Jini writes the step to its bounded, redacted log header. Only the safe
  // explanation above belongs there, never the original exception or its stack.
  const step = `${tool} (${message})`;
  return new ToolInputError({ message: recordFailureCopy({ error, step, operation: 'tool.call', message }, { reporter }) });
}
