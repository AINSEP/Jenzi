// jini-first: glue — words Jenzi's own incident entries for the owner on Errors and crashes.

/** Internal step names that do not read as plain words. Any other step is already a plain phrase. */
const steps: Readonly<Record<string, readonly [english: string, spanish: string]>> = {
  'Execute action': ['Run an action', 'Ejecutar una acción'],
  'Run engine': ['Get the assistant’s reply', 'Obtener la respuesta del asistente'],
  'Run Jenzi renderer': ['Show a Jenzi page', 'Mostrar una página de Jenzi'],
  'Checkpoint chat reply': ['Save the chat reply', 'Guardar la respuesta del chat'],
  'Release Expo preview pin': ['Close the phone preview', 'Cerrar la vista previa del teléfono'],
  'Recover preview render': ['Restore the preview', 'Restaurar la vista previa'],
  'Link app creation chat': ['Link the chat to the new app', 'Vincular el chat con la aplicación nueva'],
  'Read Design turn baseline': ['Read the design before changing it', 'Leer el diseño antes de cambiarlo'],
  'Save Design turn history': ['Save the design history', 'Guardar el historial del diseño'],
  'Release chat attachments': ['Clear the chat attachments', 'Liberar los archivos adjuntos del chat'],
  'Finish approved publishing action': ['Finish publishing', 'Terminar la publicación'],
  'Handle Design request': ['Complete a design change', 'Completar un cambio de diseño'],
  'Handle chat attachment': ['Read a chat attachment', 'Leer un archivo adjunto del chat'],
  'Scan local CLIs': ['Find local assistants', 'Buscar asistentes locales'],
  'Provision plugin MCP': ['Set up a plugin connection', 'Preparar la conexión de un complemento'],
  'Read local observability': ['Read the error log', 'Leer el registro de errores'],
  'Write SQLite trace': ['Save activity records', 'Guardar el registro de actividad'],
  'Serve member request': ['Answer an app member', 'Responder a un miembro de la aplicación'],
  'Handle private app Admin': ['Load the app’s Admin', 'Cargar el Admin de la aplicación'],
  'Manage local integrations': ['Update integrations', 'Actualizar las integraciones'],
  'Manage local skills': ['Update skills', 'Actualizar las habilidades'],
  'Capture edits from disk': ['Pick up file changes', 'Recoger los cambios en los archivos'],
};
/** An assistant tool failure is logged as `tool.name (what went wrong)`. */
const toolStep = /^[a-z_]+(?:\.[a-z_]+)+ \(([\s\S]*)\)$/;

function plainStep(step: string, spanish: boolean): string {
  const [name = step] = step.split(' (');
  const words = steps[name]?.[spanish ? 1 : 0];
  return words ? words + step.slice(name.length) : step;
}

/** The plain summary and reference pill for a Jenzi incident; other log lines are left as they are. */
export function plainErrorRow(message: string, locale: string): { summary?: string; scope?: string | null } {
  const body = message.split('\n').filter(line => !/^(App|correlationId): /.test(line)).join(' ').trim();
  const step = /^\[incident\] ([\s\S]+) failed$/.exec(body)?.[1];
  if (!step) return {};
  const spanish = locale.startsWith('es');
  const reference = /^correlationId: (ERR-[\w-]+)$/m.exec(message)?.[1];
  const what = toolStep.exec(step)?.[1] ?? plainStep(step, spanish);
  return {
    summary: (spanish ? 'Jenzi no pudo completar este paso: ' : 'Jenzi could not finish this step: ') + what,
    scope: reference ? (spanish ? 'Referencia ' : 'Reference ') + reference : null,
  };
}
