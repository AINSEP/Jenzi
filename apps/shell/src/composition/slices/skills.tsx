import { bindSkillsHooks, SkillsPanel } from '@jenzi/skills/react';
import { AdminApiError } from '@jini-ai/core/admin-runtime';
import { useT } from '@jini-ai/ui';
import { PluginKit } from './plugin-kit';
import { PageHeader } from '@jini-ai/admin/react/shell';
import { useSkillsTabs } from './skills.hooks';
import { adminRequest } from '../../shared/api';
import { subscribePluginRefresh } from '../../app/hooks';

const isApiError = (error: unknown): error is AdminApiError => error instanceof AdminApiError;
const failureHost = {
  ApiError: AdminApiError, describeApiError: ({ e, fallback }: { e: unknown; fallback: string }) => isApiError(e) ? e.message : fallback,
  redactionOptions: {},
};
const binding = bindSkillsHooks({ request: adminRequest, failureHost, isApiError, useSkillsTabs,
  subscribeChatSettled: subscribePluginRefresh });

export function SkillsPage() {
  const t = useT();
  return <section className="jini-page jenzi-plugins-page jenzi-skills-page">
    <PageHeader kicker={t('Add-ons')} title={t('Skills')} description={t('Instructions for your assistant. Type /sk in chat to use one.')} />
    <PluginKit><SkillsPanel binding={binding} failureHost={failureHost} /></PluginKit>
  </section>;
}
