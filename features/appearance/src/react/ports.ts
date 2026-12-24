import type { AppearanceSettings, AppearanceState, ColorMode } from '../shared/appearance';
import type { ThemePackageUpload } from '../shared/theme-package';

export interface AppearancePort {
  get(): Promise<AppearanceState>;
  set(patch: Partial<AppearanceSettings>): Promise<AppearanceState>;
  migrateMode(mode: ColorMode): Promise<AppearanceState>;
  importTheme(input: { name?: string; css: string } | { package: ThemePackageUpload }): Promise<AppearanceState>;
  remove(id: string): Promise<AppearanceState>;
  fonts(id: string): Promise<{ fonts: { family: string; weight: string; style: 'normal' | 'italic'; data: string }[] }>;
  /** A package's own pictures as data URLs; empty when it has none. */
  backdrop(id: string): Promise<{ backdrop?: { light: string; dark: string } }>;
}
