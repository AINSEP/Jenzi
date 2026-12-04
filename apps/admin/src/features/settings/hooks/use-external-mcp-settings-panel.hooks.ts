import { useEffect, useState } from "react";
import {
  useWiredSourceConfigAddForm,
  useWiredSourceConfigList,
  type SourceConfigDependencies,
  type SourceConfigItem,
} from "@jini-ai/ui";

import {
  buildExternalMcpCardHandles,
  buildExternalMcpFieldSpecs,
  resolveExternalMcpEffectiveAuthMode,
  resolveExternalMcpEffectiveTransport,
} from "../rules";

/**
 * Jenzi port note (feature-slicing pass): all of `ExternalMcpSettingsPanel.tsx`'s own state and
 * effects — the add-form open/closed toggle, the transport/auth-mode "smart default" guesses, and
 * the two effects that keep them in sync — lived directly in that component before this move.
 * Extracted verbatim (no behavior change) so the panel's own `.tsx` is a thin render layer and this
 * state is unit-testable without mounting it, matching this codebase's own `use-*.hooks.ts`
 * convention (e.g. `use-composio-key-field.hooks.ts` next to `ComposioKeyField.tsx`).
 */
export function useExternalMcpSettingsPanel({ dependencies }: { dependencies: SourceConfigDependencies<SourceConfigItem> }) {
  const [formOpen, setFormOpen] = useState(false);
  const list = useWiredSourceConfigList<SourceConfigItem>({ dependencies });

  const [transportGuess, setTransportGuess] = useState<string>("stdio");
  const [authModeGuess, setAuthModeGuess] = useState<string>("static_env");
  const addFormFieldSpecs = buildExternalMcpFieldSpecs({ transport: transportGuess, authMode: authModeGuess });

  const addForm = useWiredSourceConfigAddForm<SourceConfigItem>({
    dependencies,
    fieldSpecs: addFormFieldSpecs,
    onAdded: (source) => {
      list.addSourceToList(source);
      setFormOpen(false);
    },
  });

  // Pre-select sensible defaults the instant the form opens, so the two `select` fields never show
  // Jini's placeholder "Select…" state for a choice Tovu already has a real default for (matching
  // the server's own default-to-stdio/static_env behavior — see `rules.ts`'s
  // `resolveExternalMcpEffective*`). Guarded on "still blank" so it only ever runs on a fresh draft.
  useEffect(() => {
    if (!formOpen) return;
    if (addForm.values.transport === "") addForm.setField("transport", "stdio");
    if (addForm.values.authMode === "") addForm.setField("authMode", "static_env");
  }, [formOpen, addForm.values.transport, addForm.values.authMode, addForm.setField]);

  // The lagged sync this file's header describes.
  useEffect(() => {
    const nextTransport = resolveExternalMcpEffectiveTransport(addForm.values);
    const nextAuthMode = resolveExternalMcpEffectiveAuthMode(addForm.values);
    if (nextTransport !== transportGuess) setTransportGuess(nextTransport);
    if (nextAuthMode !== authModeGuess) setAuthModeGuess(nextAuthMode);
  }, [addForm.values, transportGuess, authModeGuess]);

  const banner = list.error;
  // Not `useMemo`d: an O(n) pass (see `buildAgentListHandles`'s own `@complexity` doc, which this
  // wraps) over one workspace's own configured external MCP servers — small and cheap enough next
  // to the render it feeds that memoizing it was not judged worth the added indirection.
  const cardHandles = buildExternalMcpCardHandles(list.sources.map((source) => source.id));

  return { formOpen, setFormOpen, list, addFormFieldSpecs, addForm, banner, cardHandles };
}
