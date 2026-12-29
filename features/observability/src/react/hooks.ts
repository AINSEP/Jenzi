import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createBrowserViewerClipboard, useCopyToClipboard, useFocusTrap, useI18n, useTabbedDialog,
} from '@jini-ai/ui';
import { isErrorCodeToken } from '@jini-ai/core/errors/sentences';
import { useAsyncAction } from '@jini-ai/ui/panel-kit';
import { useResourceReadings, type ResourceReadingsPorts } from '@jini-ai/ui/resource-monitor';
import { useAdminKitValues } from '@jini-ai/admin/react/kit';
import { createObservabilityApi } from '@jini-ai/admin/screens/observability/api/observability-api';
import { createObservabilityStatusPort } from '@jini-ai/admin/screens/observability/hooks/observability-status-dependencies.hooks';
import { createRecentServerErrorsPort } from '@jini-ai/admin/screens/observability/hooks/recent-server-errors-dependencies.hooks';
import { useObservabilityStatus } from '@jini-ai/admin/screens/observability/hooks/use-observability-status.hooks';
import { useRecentServerErrors } from '@jini-ai/admin/screens/observability/hooks/use-recent-server-errors.hooks';
import { useRecentErrorItem, type RecentErrorItemArgs } from '@jini-ai/admin/screens/observability/hooks/use-recent-error-item.hooks';
import { useObservabilityTab, type ObservabilityTabArgs } from '@jini-ai/admin/screens/observability/hooks/use-observability-tab.hooks';
import { useQueriesTab } from '@jini-ai/admin/screens/observability/hooks/use-queries-tab.hooks';
import { t as translate } from '@jini-ai/admin/screens/observability/observability-i18n';
import { observabilityWorkspaceId } from '../index.ts';
import { plainErrorRow } from './error-wording.ts';
import type { MemorySnapshot } from '../server/memory-snapshot.ts';

type Request = Parameters<typeof createObservabilityApi>[0]['request'];
type Host = {
  request: Request;
  describeError: (input: { e: unknown; fallback: string }) => string;
  replaceRoute: (route: string) => void;
};

const localCopy: Readonly<Record<string, string>> = {
  "What OpenTelemetry is, and whether it's on right now.": 'What Jenzi records locally and whether anything is exported.',
  'OpenTelemetry is ON — traces are being recorded.': 'Export is off. Traces and incidents are stored locally.',
  'OpenTelemetry is OFF (the default) — nothing is being recorded.': 'Export is off. Incidents are stored locally.',
  'OpenTelemetry is the open standard {product} uses to report what the server is doing — how long requests take, and which ones fail — to a monitoring tool you run or subscribe to. {product} never sends this data anywhere on its own.':
    '{product} keeps a bounded local incident log. Use Errors and crashes to find or copy a reference.',
  'A "provider" is that monitoring tool — for example a metrics service or a tracing service. Turning this on means pointing {product} at the provider’s own collector address (and, for most providers, a key) so it knows where to send what it records. Until that is configured, {product} keeps recording nothing, at no cost.':
    'The owner and the assistant can read the same redacted records. In an app chat, the assistant can only see that app’s incidents.',
  'No provider endpoint is configured on this server, so {product} is running its safe, no-op default: requests are handled normally and nothing is sent anywhere.':
    'No provider is connected. Nothing is sent anywhere.',
  "The newest errors this site's server logged, including its assistant. Secret values are hidden.":
    'The newest local server and assistant errors. Secret values are hidden.',
  'Until then, the Overview tab reports whether OpenTelemetry itself is on or off.':
    'Errors and crashes are available locally without a provider.',
  'Bash and file-edit tool gaps, plus other native CLI tool use.':
    'Times the assistant ran a terminal command or edited a file itself instead of using a Jenzi tool.',
  'How long the assistant and its tools take, and where it fell back.':
    'Time spent on replies and tools, and when Jenzi switched to a backup.',
  'How each launch ended, and the newest errors the server logged.':
    'Recent errors and whether Jenzi closed normally.',
  // Jenzi is a desktop app, not a site.
  'Use the site for a moment, then refresh, or choose a longer time window.':
    'Use Jenzi for a moment, then refresh, or choose a longer time window.',
};

const spanish: Readonly<Record<string, string>> = {
  'Try again': 'Volver a intentar',
  'What Jenzi records locally and whether anything is exported.': 'Qué registra Jenzi en este equipo y si se exporta.',
  'Export is off. Traces and incidents are stored locally.': 'La exportación está desactivada. Las trazas y los incidentes se guardan en este equipo.',
  'Export is off. Incidents are stored locally.': 'La exportación está desactivada. Los incidentes se guardan en este equipo.',
  'Export is off. Durable capture is unavailable.': 'La exportación está desactivada. No se pueden guardar los incidentes.',
  '{product} keeps a bounded local incident log. Use Errors and crashes to find or copy a reference.':
    '{product} conserva un registro local de tamaño limitado. Consulta Errores y cierres para buscar o copiar una referencia.',
  'The owner and the assistant can read the same redacted records. In an app chat, the assistant can only see that app’s incidents.':
    'El propietario y el asistente pueden leer los mismos registros depurados. En el chat de una aplicación, el asistente solo ve los incidentes de esa aplicación.',
  'No provider is connected. Nothing is sent anywhere.': 'No hay ningún proveedor conectado. No se envían datos.',
  'The newest local server and assistant errors. Secret values are hidden.':
    'Los errores locales más recientes del servidor y del asistente. Los valores secretos están ocultos.',
  'Errors and crashes are available locally without a provider.': 'Los errores y cierres están disponibles en este equipo sin un proveedor.',
  'Times the assistant ran a terminal command or edited a file itself instead of using a Jenzi tool.':
    'Veces que el asistente ejecutó un comando de terminal o editó un archivo en lugar de usar una herramienta de Jenzi.',
  'Time spent on replies and tools, and when Jenzi switched to a backup.':
    'Tiempo dedicado a las respuestas y herramientas, y cuándo Jenzi usó una alternativa.',
  'Recent errors and whether Jenzi closed normally.':
    'Errores recientes y si Jenzi se cerró con normalidad.',
  'Use Jenzi for a moment, then refresh, or choose a longer time window.':
    'Usa Jenzi un momento y actualiza, o elige un periodo más largo.',
};
const localize = (text: string, locale: string) => locale.startsWith('es') ? spanish[text] ?? text : text;

export function bindObservabilityHooks({ request, describeError, replaceRoute }: Host) {
  const api = createObservabilityApi({ request, workspaceId: observabilityWorkspaceId });
  const { getObservabilityStatus } = createObservabilityStatusPort({ api });
  const statusPort = { getObservabilityStatus };
  const errorPort = createRecentServerErrorsPort({ api, clipboard: createBrowserViewerClipboard() });
  function useCopy() {
    const { locale } = useI18n();
    return { locale, t: useCallback((key: string) => localCopy[key] ? localize(localCopy[key], locale) : translate({ locale, key }), [locale]) };
  }
  return {
    useObservabilityStatusHook() {
      const copy = useCopy();
      const controller = useObservabilityStatus({ ...copy, port: statusPort, describeError });
      const capture = controller.status as (typeof controller.status & { capturing?: boolean });
      return {
        ...controller,
        // The shared Overview already renders a refresh action. Offer it only after a failed read.
        refresh: controller.error ? controller.refresh : undefined,
        t(key: string) {
          // The filter bar's Refresh is always on screen, so it says "Try again" only after a failed read.
          if (key === 'Refresh' && controller.error) return localize('Try again', copy.locale);
          if (capture?.capturing === false && key === 'OpenTelemetry is OFF (the default) — nothing is being recorded.') {
            return localize('Export is off. Durable capture is unavailable.', copy.locale);
          }
          return copy.t(key);
        },
      };
    },
    useRecentServerErrorsHook() {
      const copy = useCopy();
      const view = useRecentServerErrors({ ...copy, port: errorPort, describeError });
      // Only the headline and pill change: the detail and Copy keep the logged text for support.
      const rows = useMemo(() => view.rows.map(row => ({ ...row, ...plainErrorRow(row.message, copy.locale) })),
        [view.rows, copy.locale]);
      return { ...view, rows };
    },
    useRecentErrorItemHook(input: Omit<RecentErrorItemArgs, 'useCopyToClipboardHook'>) {
      return useRecentErrorItem({ ...input, useCopyToClipboardHook: useCopyToClipboard });
    },
    useQueriesTabHook: () => useQueriesTab({ adapter: 'builtin', port: { me: async () => ({}) } }),
    useObservabilityTabHook(input: Pick<ObservabilityTabArgs, 'tabs' | 'tabId'>) {
      return useObservabilityTab({ ...input, useTabbedDialogHook: useTabbedDialog, useAdminKitValuesHook: useAdminKitValues,
        navigate: ({ routePath }) => replaceRoute(routePath) });
    },
    readToolGaps: api.getToolGaps,
  };
}

export type MemoryReading = { snapshot: MemorySnapshot | null; pollIntervalMs: number };
export type StopPreview = (id: string) => Promise<void>;

/** Jini's trap records the opener first; then focus moves into the dialog. */
export function useMemoryDialog() {
  const containerRef = useRef<HTMLDivElement>(null);
  useFocusTrap({ containerRef });
  const focusClose = useCallback(() => containerRef.current?.querySelector<HTMLButtonElement>('.jini-tabbed-dialog-close')?.focus(), []);
  useEffect(focusClose, [focusClose]);
  const { error: stopError, run } = useAsyncAction();

  // jini-first: glue — a stop failure belongs to the named preview in this Memory dialog.
  function stopPreview(stop: StopPreview, id: string, name: string | undefined) {
    focusClose();
    void run({
      action: () => stop(id),
      describeError(error) {
        const code = error instanceof Error && 'code' in error ? error.code : undefined;
        const reference = isErrorCodeToken({ code }) ? code : 'MEMORY_PREVIEW_STOP_FAILED';
        return `Jenzi could not stop ${name ?? 'that phone preview'}. Try again. (${reference})`;
      },
    });
  }

  return { containerRef, stopError, stopPreview };
}

/** One pull hook feeds both views. Only the phone preview's normal teardown can mutate state. */
export function useMemoryChip({ ports, stopPreview }: { ports: ResourceReadingsPorts<MemoryReading>; stopPreview?: StopPreview }) {
  const [open, setOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const pending = useRef<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const reading = useResourceReadings({ panelOpen: open, ports }, { refreshKey: String(refresh) });
  async function stop(id: string) {
    if (!stopPreview || pending.current !== null) return;
    pending.current = id;
    setPendingId(id);
    try { await stopPreview(id); }
    finally {
      setRefresh(value => value + 1);
      pending.current = null;
      setPendingId(null);
    }
  }
  return { open, setOpen, pendingId, stop, snapshot: reading?.snapshot ?? null };
}
