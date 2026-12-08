import '@jini-ai/ui/tabbed-dialog.css';
import '@jini-ai/ui/settings-dialog.css';
import '@jini-ai/admin/screens/skills/skills.css';
import '@jini-ai/admin/shell/components/InstallTabCard/install-tab-card.css';
import { useCallback } from 'react';
import './skills-host.css';
import { useI18n } from '@jini-ai/ui';
import { FetchQueryProvider } from '@jini-ai/ui/fetch-query';
import { Skills as SkillsScreen } from '@jini-ai/admin/screens/skills/Skills';
import { useSkillsTranslator } from '@jini-ai/admin/screens/skills/Skills.hooks';
import { useSkillInstallConfirmation } from '@jini-ai/admin/screens/skills/use-skill-confirmation.hooks';
import type { SkillsScreenClassNames, SkillFailureHost } from '@jini-ai/admin/screens/skills/skills-screen.types';
import { PlainTextBlocks } from '@jini-ai/admin/shell/components/PlainTextBlocks';
import { InstallTabCard, InstallTabFieldRow, InstallTabOption } from '@jini-ai/admin/shell/components/InstallTabCard/InstallTabCard';
import { PackageFilesModal } from '@jini-ai/admin/screens/plugins/PackageFilesModal';
import { PluginRulesProvider } from '@jini-ai/admin/screens/plugins/rules-context';
import { bindSkillsHooks } from './hooks.ts';
export { bindSkillsHooks, type SkillsRequest } from './hooks.ts';

const components = { PlainTextBlocks, PackageFilesModal, InstallTabCard, InstallTabFieldRow, InstallTabOption };
// Tovu's skill-install-confirmation-host class bindings, using Jenzi's existing page and row tokens.
const classNames: SkillsScreenClassNames = {
  page: 'jini-page', section: 'settings-ui-section', notice: 'notice', card: 'card', emptyState: 'empty-state',
  pageDescription: 'page-description', rows: 'agent-plugin-rows', fieldHint: 'field-hint',
  dialogBackdrop: 'settings-dialog-backdrop', dialog: 'settings-dialog', noticeError: 'notice error', editorActions: 'editor-actions',
  buttonPrimary: 'btn-primary', buttonSecondary: 'btn-secondary', buttonDanger: 'btn-danger',
  row: 'jini-agent-plugin-row', rowMain: 'jini-agent-plugin-row-main', rowSummary: 'jini-agent-plugin-row-summary', rowGlyph: 'jini-agent-plugin-row-glyph',
  rowText: 'jini-agent-plugin-row-text', rowHeading: 'jini-agent-plugin-row-heading', rowName: 'jini-agent-plugin-row-name', rowDesc: 'jini-agent-plugin-row-desc',
  iconButton: 'jini-agent-plugin-icon-btn', rowActions: 'jini-agent-plugin-row-actions', state: 'jini-agent-plugin-state', switch: 'jini-agent-plugin-switch',
  switchKnob: 'jini-agent-plugin-switch-knob', rowDetail: 'jini-agent-plugin-row-detail', detailDescription: 'jini-agent-plugin-detail-description',
};

function useLocale() { return useI18n().locale; }
function useTranslator({ locale }: { locale: string }) {
  const t = useSkillsTranslator({ locale });
  return useCallback((key: string) => {
    // Jenzi uses tool discovery, without Tovu's optional /sk composer picker.
    if (key === 'Instructions for your assistant. Type /sk in chat to use one.') return t('Instructions for your assistant.');
    if (key === "Skills work with Claude Code, Codex and BYOK. Aider, Gemini CLI and Pi can't use them.") return t('Enabled skills are available to the assistant in chat.');
    return t(key);
  }, [t]);
}

export function SkillsPanel({ binding, failureHost }: { binding: ReturnType<typeof bindSkillsHooks>; failureHost: SkillFailureHost }) {
  return <FetchQueryProvider><PluginRulesProvider rules={binding.rules}>
    <SkillsScreen classNames={classNames} components={components} failureHost={failureHost} hooks={{
      useLocale, useAdminThemeBoundary: () => ({}), useSkillsTranslator: useTranslator,
      useSkillInstallConfirmation, useSkills: binding.useSkills, useSkillFilesModal: binding.useSkillFilesModal,
    }} />
  </PluginRulesProvider></FetchQueryProvider>;
}
