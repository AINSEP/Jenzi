import { useCreateProjectForm, type UseCreateProjectFormResult } from './CreateProjectForm.hooks';
import type { CreateProjectInput, StorageKind } from '../types';

/**
 * The options `storage` can be. **A plain array, not a hardcoded pair of `<label>`s** — a real
 * third provider is one more entry away from working once its backend exists (per the brief: no
 * disabled/greyed-out placeholder for one that doesn't exist yet, which would be the same kind of
 * lie as Vibecoding's Document tab). `sqlite` first and pre-selected: zero-configuration is the
 * default, and its fields never render — see `CreateProjectForm.hooks.ts`'s `setStorage`.
 */
const STORAGE_OPTIONS: ReadonlyArray<{ kind: StorageKind; label: string }> = [
  { kind: 'sqlite', label: 'SQLite' },
  { kind: 'supabase', label: 'Supabase' },
];

/**
 * The "New Website" tab's own content — the create-website form, rendered inline in `../App.tsx`
 * exactly where the "All" tab renders `ProjectsGrid`.
 *
 * This used to be `CreateProjectDialog`, a modal `../App.tsx` popped over whatever tab was already
 * showing, per `ADS-memory/reports/23-onboarding-flow-spec.md` §7. The user overrode
 * that directly — "I wanted that to be the form to create a new site — it just brings up a modal"
 * — so the spec's §7 modal call is no longer this build's answer: "New Website" is now a real,
 * selectable, non-closeable tab (`TabStrip.tsx`) and this component is that tab's body, not an
 * overlay. The header's "+ Create website" button and the dashed "Add project" card
 * (`ProjectsGrid.tsx`, `CreateProjectCard.tsx`) still funnel into the exact same place — one create
 * entry point behind three affordances, same as before, just by selecting a tab now instead of
 * opening a dialog.
 *
 * No elapsed-progress UI here despite creating being "slow" in the brief: per the spec's §4.2/§8,
 * `create()` itself is fast (filesystem-only) regardless of storage choice — the real ~20s cold
 * start happens in `start()`, fired without awaiting it right after this component's own `onCreate`
 * resolves, and is already shown as real elapsed time on the project's own card/tab
 * (`ProjectCard.hooks.ts`, `ProjectView.hooks.ts`). Building a second pending-time display here
 * would duplicate that, not cover a gap.
 */
export interface CreateProjectFormProps {
  readonly onCreate: (input: CreateProjectInput) => Promise<void>;
}

export function CreateProjectForm({ onCreate }: CreateProjectFormProps) {
  const state = useCreateProjectForm(onCreate);
  const { name, setName, canCreate, submitting, error, submit } = state;

  return (
    <div className="create-project-view">
      {/* Page furniture, not card furniture. Reusing the old `.dialog` card here left a 360px
          shadowed panel floating in the corner of an empty page — it still read as a dialog someone
          had forgotten to close. `.create-form` takes the same frame `.projects-view` takes. */}
      <form className="create-form" onSubmit={submit}>
        <h1>Create website</h1>
        <p className="create-form__intro">A site of its own — its own port, its own database, its own git repo.</p>
        <label className="create-form__field">
          <span>Name</span>
          <input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="my-site"
            disabled={submitting}
          />
        </label>

        <StoragePicker state={state} />

        {error && <p className="create-form__error">{error}</p>}
        <div className="create-form__actions">
          <button type="submit" className="btn btn--primary" disabled={submitting || !canCreate}>
            {submitting ? 'Creating…' : 'Create'}
          </button>
        </div>
      </form>
    </div>
  );
}

function StoragePicker({ state }: { state: UseCreateProjectFormResult }) {
  const { storage, setStorage, submitting } = state;
  return (
    <fieldset className="create-form__storage" disabled={submitting}>
      <legend>Database</legend>
      <div className="storage-options">
        {STORAGE_OPTIONS.map((option) => (
          <label key={option.kind} className="storage-option">
            <input
              type="radio"
              name="storage-kind"
              value={option.kind}
              checked={storage === option.kind}
              onChange={() => setStorage(option.kind)}
            />
            {option.label}
          </label>
        ))}
      </div>

      {/* Only Supabase reveals fields — sqlite is genuinely zero-configuration, so showing an
          always-visible token field for it would make the easy path look harder than it is. */}
      {storage === 'supabase' && <SupabaseFields state={state} />}
    </fieldset>
  );
}

function SupabaseFields({ state }: { state: UseCreateProjectFormResult }) {
  const { supabaseUrl, setSupabaseUrl, supabaseUrlValid, tokenInputRef, onTokenChange, submitting } = state;
  return (
    <div className="storage-supabase-fields">
      <label className="create-form__field">
        <span>Project URL</span>
        <input
          type="url"
          value={supabaseUrl}
          onChange={(event) => setSupabaseUrl(event.target.value)}
          placeholder="https://xyzcompany.supabase.co"
          disabled={submitting}
        />
        {supabaseUrl.length > 0 && !supabaseUrlValid && (
          <span className="create-form__hint create-form__hint--error">Must be a full https:// URL.</span>
        )}
      </label>
      <label className="create-form__field">
        <span>API token</span>
        {/* Uncontrolled — deliberately not a React-state value. See `.hooks.ts`'s header for
            why: the DOM must never hold this any longer than it takes to read it once. */}
        <input
          ref={tokenInputRef}
          type="password"
          onChange={onTokenChange}
          placeholder="service-role key"
          autoComplete="off"
          disabled={submitting}
        />
      </label>
    </div>
  );
}
