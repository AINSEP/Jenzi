import type { ReactNode } from 'react';
import { DataTable } from '@jini-ai/admin/react';
import { AdminKitProvider, type AdminKit } from '@jini-ai/admin/react/kit';
import { createDraftRowIdCounter, KEYS } from '@jini-ai/admin/screens/collections/rules';
import { useContentRefreshSubscription } from '@jini-ai/admin/shell/hooks/use-content-refresh-subscription.hooks';
import type { CollectionsHostKit } from '@jini-ai/admin/screens/collections/collections-host-kit';
import { useCollectionEntries } from '@jini-ai/admin/screens/collections/hooks/use-collection-entries.hooks';
import { useCollectionEntryEditor, type CollectionEntryBodyEditor } from '@jini-ai/admin/screens/collections/hooks/use-collection-entry-editor.hooks';
import { useJsonFieldControl } from '@jini-ai/admin/screens/collections/hooks/use-json-field-control.hooks';
import { slugRedirectPath } from '@jini-ai/admin/shell/lib/slug-redirect-path';
import { CollectionEntryEditor } from '@jini-ai/cms/react/collections/CollectionEntryEditor';
import { embedMarkerSnippet } from '@jini-ai/cms/widgets/markers';
import { agentHandle } from '@jini-ai/core/agent-handles';
import { formatTimestamp } from '@jini-ai/core/text';
import { useI18n } from '@jini-ai/ui';
import { LoadFailureNotice } from '@jini-ai/ui/panel-kit';
import '@jini-ai/ui/load-failure.css';
import { FetchQueryProvider, useCachedLoader, useFetchMutation, useFetchQuery, useFetchQueryScope, useInvalidate } from '@jini-ai/ui/fetch-query';
import { Badge, ConfirmDialog, Notice } from '@jini-ai/ui-kit/react';
import type { AdminRequest } from './hooks';
import type { Header, RecordsNavigation } from './index';
import { RecordRequestError, useRecordPorts } from './records-hooks';
import './records.css';

const key = 'records';
const translate = ({ key }: { key: string }) => key === "Update this entry's title, fields, and body." ? 'Update the title and fields for this record.' : key;
const kit = { query: { useFetchQuery, useFetchMutation, useInvalidate, useCachedLoader, useFetchQueryScope } } satisfies Pick<AdminKit, 'query'>;
const rules: CollectionsHostKit = { translate, isApiError: (error): error is RecordRequestError => error instanceof RecordRequestError,
  describeApiError: ({ e, fallback }) => e instanceof RecordRequestError ? e.message : fallback,
  isVersionConflict: ({ error }) => error instanceof RecordRequestError && error.code === 'VERSION_CONFLICT',
  embedMarkerSnippet, nextDraftRowId: createDraftRowIdCounter(),
};
const noBodyOrTerms = () => null;
// The packaged hook requires this port to admit saves. This collection has no rich text or taxonomy.
const scalarOnly: CollectionEntryBodyEditor = { getJSON: () => undefined, commands: { setContent: () => undefined } };
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

const RecordStatus = ({ value }: { value: string }) =>
  <Badge className={`jini-status jini-status-${value}`} tone={value === 'published' ? 'success' : 'info'}>{value}</Badge>;

function RecordList({ signOut, port, href, Header }: {
  signOut: ReactNode; port: ReturnType<typeof useRecordPorts>['list']; href: RecordsNavigation['href']; Header: Header;
}) {
  const { locale } = useI18n();
  const invalidate = useInvalidate();
  useContentRefreshSubscription({ resource: href(), onRefresh: () => invalidate({ key: KEYS.entries({ contentTypeKey: key }) }) });
  const list = useCollectionEntries({ contentTypeKey: key, port, locale, t: translate, kit: rules });
  if (list.error) return list.reload
    ? <LoadFailureNotice message="Could not load records." detail={list.error}
        onRetry={list.reload} retryLabel="Try again" retryingLabel="Trying again…" />
    : <Notice tone="danger">{list.error}</Notice>;
  if (!list.entries || list.contentType === undefined) return <Notice>Loading records…</Notice>;
  if (!list.contentType) return <Notice tone="danger">Records are unavailable.</Notice>;
  // Same Jini table and controller as CollectionEntries. The bundled screen's /admin/collections
  // links have no host slot, so only the Jenzi hrefs and header are bound here.
  return <div className="jini-page">
    <Header kicker="Content" title={list.contentType.label} description="Records stored privately for this app."
      actions={<div className="jini-page-actions"><a href={href('')} className="jini-btn-primary"
        {...agentHandle({ handle: 'collection-entries-new' }, { role: 'link', label: 'Create a new record' })}>New entry</a>{signOut}</div>} />
    <DataTable rows={list.entries} rowKey={record => record.id} empty={<Notice>No entries yet in Records.</Notice>} columns={[
      { key: 'title', header: 'Title', cell: record => <a className="record-title-link" href={href(record.slug)}>{record.title}</a> },
      { key: 'slug', header: 'Slug', cell: record => record.slug },
      { key: 'status', header: 'Status', cell: record => <RecordStatus value={record.status} /> },
      { key: 'updated', header: 'Updated', cell: record => formatTimestamp({ iso: record.updatedAt }, { viewerTimeZone: zone }) },
    ]} />
  </div>;
}

function RecordEditor({ record, signOut, navigate, port, href }: RecordsNavigation & {
  record: string; signOut: ReactNode; port: ReturnType<typeof useRecordPorts>['editor'];
}) {
  const { locale } = useI18n();
  return <><div className="jini-page-actions">{signOut}</div><CollectionEntryEditor contentTypeKey={key} entryId={record || null}
    useCollectionEntryEditorHook={props => useCollectionEntryEditor({ props, port, locale, t: translate, kit: rules,
      useBodyEditor: () => scalarOnly, slugRedirectPath, versionConflictMessage: 'This record changed. Reload before saving.',
      entryLifecycleFailureMessage: ({ op }) => `Could not ${op} the record.`,
      navigate: path => { if (path.startsWith(`/collections/${key}/`)) navigate(href(path.slice(`/collections/${key}/`.length))); },
    })}
    BodyEditor={noBodyOrTerms} EntryTerms={noBodyOrTerms} ServerLabel={RecordStatus} useJsonFieldControlHook={useJsonFieldControl}
    entryListHref={() => href()} readStoredField={({ fieldsJson, name }) => {
      const fields = fieldsJson as { ext?: { site?: Record<string, unknown> } } | null;
      return fields?.ext?.site?.[name];
    }} /></>;
}

export function RecordAdminPane({ appId, record, signOut, navigate, request, href, Header }: RecordsNavigation & {
  appId: string; record?: string; signOut: ReactNode; request: AdminRequest; Header: Header;
}) {
  const ports = useRecordPorts(request);
  return <FetchQueryProvider key={appId}><AdminKitProvider kit={kit as unknown as AdminKit}>
    <section className="owner-collections">
      {record === undefined ? <RecordList href={href} Header={Header} port={ports.list} signOut={signOut} />
        : <RecordEditor href={href} record={record} port={ports.editor} signOut={signOut} navigate={navigate} />}
      {ports.question && <ConfirmDialog open title={ports.question} confirmLabel="Confirm" cancelLabel="Cancel"
        tone="warning" agentMayConfirm={false} actionAccessibleNames={{ confirm: 'Confirm', cancel: 'Cancel' }}
        onConfirm={() => ports.answer(true)} onCancel={() => ports.answer(false)} />}
    </section>
  </AdminKitProvider></FetchQueryProvider>;
}
