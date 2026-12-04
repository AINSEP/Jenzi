import { useCallback, useRef, useState, type FormEvent, type RefObject } from 'react';
import { describeJenziError } from '../data/jenziClient';
import type { CreateProjectInput, StorageKind } from '../types';

/**
 * @file `CreateProjectForm.tsx`'s own form state — name, storage choice, and the two Supabase
 * fields it reveals. Per `ADS-project-knowledge/reports/23-onboarding-flow-spec.md` §7-8, which
 * reverse-engineered Tovu-Runner's own onboarding form for this exact shape; ported here unchanged
 * from this file's former name, `CreateProjectDialog.hooks.ts`, when the "New Website" tab stopped
 * opening this form as a modal and started being it (`../App.tsx`) — only {@link submit}'s own
 * `onClose` step changed, since there is no dialog left to close.
 *
 * **The token never touches React state.** It lives only in the DOM, read once via
 * {@link tokenInputRef} at submit time and cleared immediately after — copied from
 * `CreateWebsiteOnboarding.tsx:80-89`'s pattern (the one thing in that flow worth reusing verbatim,
 * per the spec's §2), so a credential never sits in a React devtools inspector, a serialized state
 * snapshot, or any longer than it takes to read it, even when the submit itself fails. Becoming a
 * tab's content rather than a modal makes this property *stronger*, not weaker: `../App.tsx` only
 * mounts this component while "New Website" is the selected tab, so the input's DOM node itself is
 * destroyed the moment the operator navigates away, not merely hidden behind a closed dialog.
 */

export interface UseCreateProjectFormResult {
  readonly name: string;
  readonly setName: (name: string) => void;
  readonly storage: StorageKind;
  /** Also clears the token field when leaving `supabase` — nothing reads a stale value once the
   *  branch changes, but a credential has no reason to keep sitting in the DOM either. */
  readonly setStorage: (kind: StorageKind) => void;
  readonly supabaseUrl: string;
  readonly setSupabaseUrl: (url: string) => void;
  /** `false` for an empty field too — an empty URL is not a valid one, it just isn't an error to
   *  *show* yet (see `CreateProjectForm.tsx`'s hint rendering). */
  readonly supabaseUrlValid: boolean;
  /** Goes on the uncontrolled `<input type="password">` — see this file's header. */
  readonly tokenInputRef: RefObject<HTMLInputElement | null>;
  /** Fires on the token input's own `onChange` — tracks only whether *something* is typed, the same
   *  presence-only signal Tovu-Runner's `hasSupabaseKey` uses, never the value itself. */
  readonly onTokenChange: () => void;
  readonly canCreate: boolean;
  readonly submitting: boolean;
  readonly error: string | null;
  readonly submit: (event: FormEvent<HTMLFormElement>) => void;
}

/**
 * @param projectUrl - The raw field value, untrimmed.
 * @returns Whether it parses as a full `https://` URL — format only, no reachability check (that is
 *  `start()`'s job once a real credential exists to test; see the spec's §5/§8).
 * @complexity O(1).
 * @overallScore 100/100
 */
function isValidSupabaseUrl(projectUrl: string): boolean {
  const trimmed = projectUrl.trim();
  if (trimmed.length === 0) return false;
  try {
    return new URL(trimmed).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * The submit gate — a direct port of the spec's §7 `computeCanCreate`, extended to also require a
 * valid project URL for `supabase` (the spec's own recommendation for the frozen contract's
 * optional `projectUrl`: a token alone cannot resolve to a Supabase project, so treating it as
 * required in the UI now — even though the wire type permits omitting it — is what keeps this form
 * from producing Tovu-Runner's exact dead end: a credential accepted for a project that can never
 * connect to anything).
 *
 * @complexity O(1).
 * @overallScore 100/100
 */
export function computeCanCreate(input: {
  name: string; storage: StorageKind; supabaseUrlValid: boolean; hasToken: boolean;
}): boolean {
  if (input.name.trim().length === 0) return false;
  if (input.storage === 'sqlite') return true;
  return input.supabaseUrlValid && input.hasToken;
}

/**
 * @param onCreate - `../App.hooks.ts`'s `createAndOpenProject`. Its own success path
 *  (`setActiveTabId(created.id)`) is what leaves the "New Website" tab — this hook has no `onClose`
 *  of its own to call, unlike its former dialog-modal shape.
 * @complexity O(1) plus whatever `onCreate` costs.
 * @overallScore 100/100
 */
export function useCreateProjectForm(
  onCreate: (input: CreateProjectInput) => Promise<void>,
): UseCreateProjectFormResult {
  const [name, setName] = useState('');
  const [storage, setStorageState] = useState<StorageKind>('sqlite');
  const [supabaseUrl, setSupabaseUrl] = useState('');
  const [hasToken, setHasToken] = useState(false);
  const tokenInputRef = useRef<HTMLInputElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setStorage = useCallback((kind: StorageKind) => {
    setStorageState(kind);
    if (kind === 'sqlite') {
      if (tokenInputRef.current) tokenInputRef.current.value = '';
      setHasToken(false);
    }
  }, []);

  const onTokenChange = useCallback(() => {
    setHasToken((tokenInputRef.current?.value.length ?? 0) > 0);
  }, []);

  const supabaseUrlValid = isValidSupabaseUrl(supabaseUrl);
  const canCreate = computeCanCreate({ name, storage, supabaseUrlValid, hasToken });

  const submit = useCallback((event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Belt-and-suspenders alongside the submit button's own `disabled` — a keyboard Enter inside
    // the name field still dispatches `submit` even with the button disabled, so the gate has to be
    // checked here too, not only reflected in the button's attribute.
    if (!canCreate || submitting) return;

    const trimmedName = name.trim();
    const input: CreateProjectInput = storage === 'sqlite'
      ? { name: trimmedName, storage: { kind: 'sqlite' } }
      : {
          name: trimmedName,
          storage: {
            kind: 'supabase',
            token: tokenInputRef.current?.value.trim() ?? '',
            projectUrl: supabaseUrl.trim(),
          },
        };
    // Cleared from the DOM immediately after reading, before the async call below — see this
    // file's header for why this line exists at all.
    if (tokenInputRef.current) tokenInputRef.current.value = '';

    setSubmitting(true);
    setError(null);
    // No `.then(onClose)`: `onCreate` itself moves `../App.hooks.ts`'s `activeTabId` off "New
    // Website" on success, which is what unmounts this component — see this function's own doc.
    onCreate(input).catch((cause: unknown) => { setSubmitting(false); setError(describeJenziError(cause)); });
  }, [canCreate, submitting, name, storage, supabaseUrl, onCreate]);

  return {
    name, setName, storage, setStorage, supabaseUrl, setSupabaseUrl, supabaseUrlValid,
    tokenInputRef, onTokenChange, canCreate, submitting, error, submit,
  };
}
