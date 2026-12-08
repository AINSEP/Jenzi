import { useCallback, useSyncExternalStore } from 'react';
import { bindSkillsHooks, SkillsPanel } from '@jenzi/skills/react';
import { resolveActiveTabId } from '@jini-ai/core/text';
import { AdminApiError } from '@jini-ai/core/admin-runtime';
import { PluginKit } from './plugin-kit';
import { adminRequest } from '../../shared/api';
import { navigation, subscribePluginRefresh } from '../../app/hooks';
import { pagePaths } from '../../shared/shell-pages';

const tabs = ['skills', 'add'] as const;
const base = '';
const subscribeRoute = (onChange: () => void) => navigation.subscribe({ base, onChange });
const readRoute = () => navigation.readRoute({ base });

/** Jini's Skills tab controller with the shell's base and history instead of Tovu's fixed /admin. */
function useSkillsTabs() {
  const route = useSyncExternalStore(subscribeRoute, readRoute);
  const requestedTab = new URLSearchParams(route.split('?')[1]).get('tab');
  const activeTabId = resolveActiveTabId({ tabId: requestedTab, validIds: tabs, defaultId: 'skills' });
  const onTabChange = useCallback((tabId: string) => {
    const next = resolveActiveTabId({ tabId, validIds: tabs, defaultId: 'skills' });
    navigation.navigate({ base, routePath: pagePaths.skills + '?tab=' + next }, { replace: true });
  }, []);
  const onShowSkills = useCallback(() => onTabChange('skills'), [onTabChange]);
  const onShowAdd = useCallback(() => onTabChange('add'), [onTabChange]);
  return { activeTabId, onTabChange, onShowSkills, onShowAdd };
}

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
