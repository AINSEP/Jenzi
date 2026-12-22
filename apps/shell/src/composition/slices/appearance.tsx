import { Appearance as AppearanceScreen, bootAppearance as boot, useColorModeToggle as useToggle, type AppearancePort } from '@jenzi/appearance/react';
import { PageHeader } from '@jini-ai/admin/react/shell';
import { invoke } from '../../shared/api';

export { getAppearance, useColorMode, usePillNavigation } from '@jenzi/appearance/react';
export type { ColorMode } from '@jenzi/appearance/contract';

const port: AppearancePort = {
  get: () => invoke('appearance.get', {}),
  set: patch => invoke('appearance.set', patch),
  migrateMode: mode => invoke('appearance.migrate_mode', { mode }),
  importTheme: input => invoke('appearance.import', input),
  remove: id => invoke('appearance.remove', { id }),
  fonts: id => invoke('appearance.fonts', { id }),
};

export const bootAppearance = ({ live }: { live: boolean }) => boot({ live, port });
export const useColorModeToggle = () => useToggle(port);
export const Appearance = () => <AppearanceScreen Header={PageHeader} port={port} />;
