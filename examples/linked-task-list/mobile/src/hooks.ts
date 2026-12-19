import { useEffect, useMemo, type ComponentProps } from 'react';
import { useNativeState, type Text, type UniversalStyle } from '@expo/ui';
import type { Theme } from '../../core/theme/tokens.ts';

/**
 * The New task field keeps its text in Expo UI native state. This keeps that text in step with the
 * board's draft, so the field empties after a task is added.
 */
export function useDraftField({ draft }: { draft: string }) {
  const field = useNativeState(draft);
  useEffect(() => { if (field.get() !== draft) field.set(draft); }, [field, draft]);
  return field;
}

type Box = UniversalStyle;
type Type = NonNullable<ComponentProps<typeof Text>['textStyle']>;

/** Phone styles from the shared theme tokens, in the shapes Expo UI's universal components take. */
export function usePhoneStyles({ theme }: { theme: Theme }) {
  return useMemo(() => {
    const c = theme.colors;
    const corner = Math.max(4, theme.radius * .55);
    const card: Box = { backgroundColor: theme.card, borderColor: c.border, borderWidth: theme.outline, borderRadius: theme.radius, padding: 10 };
    return {
      safe: { flex: 1, backgroundColor: c.bg },
      host: { flex: 1 },
      header: { paddingHorizontal: 16, paddingVertical: 12, backgroundColor: c.bg } satisfies Box,
      logo: { width: 26, height: 26, borderRadius: 6, backgroundColor: theme.soft } satisfies Box,
      logoText: { color: c.primary, fontSize: 17, fontWeight: '700', textAlign: 'center' } satisfies Type,
      brand: { color: c.text, fontSize: 17, fontWeight: '700', letterSpacing: -.3 } satisfies Type,
      tag: { color: c.muted, fontSize: 12 } satisfies Type,
      body: { padding: 16, paddingBottom: 24 } satisfies Box,
      hero: { padding: 16, borderRadius: theme.radius, backgroundColor: theme.hero, borderColor: c.border, borderWidth: theme.outline, width: '100%' } satisfies Box,
      title: { color: c.text, fontSize: 32, lineHeight: 37, letterSpacing: -1.2, fontWeight: '700' } satisfies Type,
      muted: { color: c.muted, fontSize: 14, lineHeight: 20 } satisfies Type,
      strong: { color: c.text, fontSize: 12, fontWeight: '600' } satisfies Type,
      track: { width: '100%', height: 5, borderRadius: 4, backgroundColor: c.border } satisfies Box,
      bar: (progress: number): Box => ({ width: `${progress}%`, height: 5, borderRadius: 4, backgroundColor: c.primary }),
      section: { color: c.text, fontSize: 20, letterSpacing: -.4, fontWeight: '700' } satisfies Type,
      label: { color: c.text, fontSize: 13, fontWeight: '600' } satisfies Type,
      field: { paddingHorizontal: 10, height: 48, borderColor: c.border, borderWidth: theme.outline, borderRadius: corner, backgroundColor: theme.card } satisfies Box,
      fieldText: { color: c.text, fontSize: 16 } satisfies Type,
      task: { ...card, borderRadius: Math.max(5, theme.radius * .65), width: '100%' } satisfies Box,
      taskLabel: { color: c.muted, fontSize: 11, fontWeight: '600' } satisfies Type,
      state: { ...card, width: '100%' } satisfies Box,
      stateText: { color: c.text, fontSize: 13, fontWeight: '700', textAlign: 'center' } satisfies Type,
      error: { color: c.danger, fontSize: 13, fontWeight: '700', textAlign: 'center' } satisfies Type,
      footer: { paddingTop: 12 } satisfies Box,
    };
  }, [theme]);
}
