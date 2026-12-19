import { useCallback, useSyncExternalStore } from 'react';
import { resolveActiveTabId } from '@jini-ai/core/text';
import { navigation } from '../../app/hooks';
import { pagePaths } from '../../shared/shell-pages';

const tabs = ['skills', 'add'] as const;
const base = '';
const subscribeRoute = (onChange: () => void) => navigation.subscribe({ base, onChange });
const readRoute = () => navigation.readRoute({ base });

/** Jini's Skills tab controller with the shell's base and history instead of Tovu's fixed /admin. */
export function useSkillsTabs() {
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
