import { useCallback } from 'react';
import { createSkillsApi } from '@jini-ai/agentic/react/skills/api';
import { useSkillsTranslator } from '@jini-ai/admin/screens/skills/Skills.hooks';
import { useSkillFiles, useSkillFilesModal } from '@jini-ai/agentic/react/skills/use-skill-files.hooks';
import { useSkillInstall } from '@jini-ai/agentic/react/skills/use-skill-install.hooks';
import { useSkills } from '@jini-ai/agentic/react/skills/use-skills.hooks';
import { prepareSkillUpload } from '@jini-ai/admin/screens/skills/skill-upload';
import { skillFailure } from '@jini-ai/admin/screens/skills/skill-failure';
import { useSkillConfirmation } from '@jini-ai/admin/screens/skills/use-skill-confirmation.hooks';
import type { SkillFailureHost, SkillsScreenHooks } from '@jini-ai/admin/screens/skills/skills-screen.types';
import { createPluginRules } from '@jini-ai/admin/screens/plugins/rules';
import type { PackageFilesModalProps } from '@jini-ai/admin/screens/plugins/PackageFilesModal';
import { isProviderSettingRequired } from '@jini-ai/plugins/host';
import { useFetchQuery, useFetchMutation, useCachedLoader, useInvalidate } from '@jini-ai/ui/fetch-query';
import { ErrorNotice } from '@jini-ai/ui/panel-kit';
import { skillsWorkspaceId } from '../scope.ts';

/** Jenzi uses tool discovery, without Tovu's optional /sk composer picker. */
export function useTranslator({ locale }: { locale: string }) {
  const t = useSkillsTranslator({ locale });
  return useCallback((key: string) => {
    if (key === 'Instructions for your assistant. Type /sk in chat to use one.') return t('Instructions for your assistant.');
    if (key === "Skills work with Claude Code, Codex and BYOK. Aider, Gemini CLI and Pi can't use them.") return t('Enabled skills are available to the assistant in chat.');
    return t(key);
  }, [t]);
}

export type SkillsRequest = Parameters<typeof createSkillsApi>[0]['request'];
export type SkillsHooksBinding = Pick<SkillsScreenHooks<PackageFilesModalProps>, 'useSkills' | 'useSkillFilesModal'>
  & { rules: ReturnType<typeof createPluginRules> };

export function bindSkillsHooks({ request, failureHost, subscribeChatSettled, useSkillsTabs, isApiError }: {
  request: SkillsRequest;
  failureHost: SkillFailureHost;
  isApiError: Parameters<typeof createPluginRules>[0]['isApiError'];
  subscribeChatSettled: (listener: () => void) => () => void;
  useSkillsTabs: Parameters<typeof useSkills>[0]['useSkillsTabsHook'];
}): SkillsHooksBinding {
  const changed = 'jenzi:skills-changed';
  const api = createSkillsApi({
    request, workspaceId: skillsWorkspaceId, notifyChanged: () => window.dispatchEvent(new Event(changed)),
    formatDraft: ({ skillName, guidance }) => `Use the "${skillName}" skill for this task.\n\n${guidance}\n\nTask: `,
    invalidGuidanceError: () => new Error('Could not load this skill. Try again.'),
  });
  const rules = createPluginRules({
    productName: 'Jenzi', translate: ({ key }) => key, isProviderSettingRequired, isApiError,
    describeApiError: failureHost.describeApiError,
  });
  const { packageFilesRead, packageFilesViewState } = rules;
  const queryHooks = { useFetchQuery, useFetchMutation, useCachedLoader, useInvalidate };
  const describeFailure: Parameters<typeof useSkillInstall>[0]['describeFailure'] =
    input => skillFailure({ ...failureHost, ...input });
  function subscribeChanged(listener: () => void) {
    const releaseChat = subscribeChatSettled(listener);
    window.addEventListener(changed, listener);
    return () => { releaseChat(); window.removeEventListener(changed, listener); };
  }
  function useBoundInstall(_required: Record<string, never>, optional: Parameters<typeof useSkillInstall>[1]) {
    return useSkillInstall({ installSkill: payload => api.installSkill({ payload }), prepareSkillUpload, describeFailure }, optional);
  }
  function useBoundFiles(input: Pick<Parameters<typeof useSkillFiles>[0], 'toolId' | 'read' | 't'>) {
    return useSkillFiles({ ...input, useFetchQueryHook: useFetchQuery, packageFilesRead, packageFilesViewState, describeFailure });
  }
  return {
    rules,
    useSkills({ t }: Pick<Parameters<typeof useSkills>[0], 't'>) {
      return useSkills({ port: api, t, queryHooks, subscribeChanged, useSkillInstallHook: useBoundInstall,
        useSkillConfirmationHook: useSkillConfirmation, useSkillsTabsHook: useSkillsTabs, describeFailure });
    },
    useSkillFilesModal(input: Pick<Parameters<typeof useSkillFilesModal>[0], 'skill' | 'onClose'>,
      optional: Parameters<typeof useSkillFilesModal>[1]) {
      return useSkillFilesModal({ ...input, read: api.listSkillFiles, useSkillFilesHook: useBoundFiles, FailureNotice: ErrorNotice }, optional);
    },
  };
}
