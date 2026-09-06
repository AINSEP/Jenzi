import { useCreateProjectForm } from './CreateProjectDialog.hooks';
import type { CreateProjectInput, StorageKind } from '../types';

/**
 * The options `storage` can be. **A plain array, not a hardcoded pair of `<label>`s** — a real
 * third provider is one more entry away from working once its backend exists (per the brief: no
 * disabled/greyed-out placeholder for one that doesn't exist yet, which would be the same kind of
 * lie as Studio's Document tab). `sqlite` first and pre-selected: zero-configuration is the
 * default, and its fields never render — see `CreateProjectDialog.hooks.ts`'s `setStorage`.
 */
const STORAGE_OPTIONS: ReadonlyArray<{ kind: StorageKind; label: string }> = [
  { kind: 'sqlite', label: 'SQLite' },
  { kind: 'supabase', label: 'Supabase' },
];

/**
 * The "+ Create website" / "Add project" flow. Per
 * `ADS-project-knowledge/reports/23-onboarding-flow-spec.md` §7, this stays Zana's existing small
 * modal (not Tovu-Runner's full-screen form) — a reasonable divergence the spec itself endorses,
 * since the modal pattern was already built and working and Zana's project count is expected to be
 * smaller per workspace.
 *
 * No elapsed-progress UI here despite creating being "slow" in the brief: per the spec's §4.2/§8,
 * `create()` itself is fast (filesystem-only) regardless of storage choice — the real ~20s cold
 * start happens in `start()`, fired without awaiting it right after this dialog closes, and is
 * already shown as real elapsed time on the project's own card/tab (`ProjectCard.hooks.ts`,
 * `ProjectView.hooks.ts`). Building a second pending-time display here would duplicate that, not
 * cover a gap.
 */
export interface CreateProjectDialogProps {
  readonly onCreate: (input: CreateProjectInput) => Promise<void>;
  readonly onClose: () => void;
}

export function CreateProjectDialog({ onCreate, onClose }: CreateProjectDialogProps) {
  const {
    name, setName, storage, setStorage, supabaseUrl, setSupabaseUrl, supabaseUrlValid,
    tokenInputRef, onTokenChange, canCreate, submitting, error, submit,
  } = useCreateProjectForm(onCreate, onClose);

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <form className="dialog" onClick={(event) => event.stopPropagation()} onSubmit={submit}>
        <h2>Create website</h2>
        <label className="dialog__field">
          <span>Name</span>
          <input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="my-site"
            disabled={submitting}
          />
        </label>

        <fieldset className="dialog__storage" disabled={submitting}>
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
          {storage === 'supabase' && (
            <div className="storage-supabase-fields">
              <label className="dialog__field">
                <span>Project URL</span>
                <input
                  type="url"
                  value={supabaseUrl}
                  onChange={(event) => setSupabaseUrl(event.target.value)}
                  placeholder="https://xyzcompany.supabase.co"
                  disabled={submitting}
                />
                {supabaseUrl.length > 0 && !supabaseUrlValid && (
                  <span className="dialog__hint dialog__hint--error">Must be a full https:// URL.</span>
                )}
              </label>
              <label className="dialog__field">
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
          )}
        </fieldset>

        {error && <p className="dialog__error">{error}</p>}
        <div className="dialog__actions">
          <button type="button" className="btn" onClick={onClose} disabled={submitting}>Cancel</button>
          <button type="submit" className="btn btn--primary" disabled={submitting || !canCreate}>
            {submitting ? 'Creating…' : 'Create'}
          </button>
        </div>
      </form>
    </div>
  );
}
