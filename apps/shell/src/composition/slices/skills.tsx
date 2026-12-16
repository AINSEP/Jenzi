import { bindSkillsHooks, SkillsPanel } from '@jenzi/skills/react';
import { AdminApiError } from '@jini-ai/core/admin-runtime';
import { PluginKit } from './plugin-kit';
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
  return <PluginKit><SkillsPanel binding={binding} failureHost={failureHost} /></PluginKit>;
}
