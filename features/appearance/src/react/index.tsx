import { agentHandle, agentHandleSegment } from '@jini-ai/core/agent-handles';
import { RemixIcon, useT } from '@jini-ai/ui';
import { TabBar } from '@jini-ai/ui/tab-strip';
import { Button, IconButton, Notice, TextArea, TextField } from '@jini-ai/ui-kit/react';
import type { ComponentType, ReactNode } from 'react';
import type { AppearancePort } from './ports';
import { fonts, modes, type ColorMode } from '../shared/appearance';
import type { Preview as Colours } from '../shared/theme-package';
import { themeTokens } from '@jini-ai/theming';
import {
  appearanceTabs, modeIcons, useAppearance, useAppearanceTabs, useEffectiveAccent, useGuideDialog, useThemeCards, useThemeGuide,
} from './hooks';
import './appearance.css';

const modeLabels: Record<ColorMode, string> = { light: 'Light', dark: 'Dark', system: 'System' };

/** A miniature of the shell, half light and half dark, painted from the theme's own colours. */
function Preview({ colours }: { colours: Colours }) {
  return <span className="appearance-preview" aria-hidden="true">
    {(['light', 'dark'] as const).map(scheme => {
      const swatch = colours[scheme];
      return <span key={scheme} className="appearance-preview-half" style={{ background: swatch.bg, color: swatch.text }}>
        <span className="appearance-preview-rail" style={{ borderColor: swatch.border }}>
          <i style={{ background: swatch.accent }} /><i style={{ background: swatch.border }} /><i style={{ background: swatch.border }} />
        </span>
        <span className="appearance-preview-card" style={{ background: swatch.surface, borderColor: swatch.border }}>
          <b>Aa</b><i style={{ background: swatch.text }} /><i style={{ background: swatch.border }} />
        </span>
      </span>;
    })}
  </span>;
}

const tokenGroups = [...new Set(themeTokens.map(token => token.group))];
/** Plain-English guide to a theme package, built from the same contract the upload checks. */
function PackageGuide({ open, onClose, onTemplate }: { open: boolean; onClose: () => void; onTemplate: () => void }) {
  const t = useT();
  const guide = useGuideDialog(open, t('What a theme needs'), onClose, t('Close'));
  return <dialog {...guide.props}>
    <header className="appearance-guide-head">
      <h2 id={guide.titleId} className="jini-dialog-title">{guide.title}</h2>
      <IconButton {...guide.closeProps} variant="ghost" label={guide.closeLabel}>
        <RemixIcon name="close-line" size={18} />
      </IconButton>
    </header>
    <div className="appearance-guide-body" ref={guide.bodyRef}>
      <p>{t('A theme is a folder with up to four kinds of file. Jenzi reads it on this computer; nothing runs, and nothing is fetched except Google Fonts named in theme.css.')}</p>
      <dl className="appearance-guide-files">
        <dt><code>manifest.json</code></dt>
        <dd>{t('Include a name (up to 60 characters) and list any font files with their family, weight and style. You can also add a one-line description and card preview colors. If you specify schemes, list both light and dark.')}</dd>
        <dt><code>theme.css</code></dt>
        <dd>{t('Only custom properties, the --tokens below, in three blocks: :root for everything, :root[data-color-scheme="light"] for light-only values, and :root[data-color-scheme="dark"] for dark mode, which every theme needs. Do not use selectors, url() or scripts.')}</dd>
        <dt><code>fonts/</code></dt>
        <dd>{t('Optional WOFF2 files. Name each family in manifest.json and use it in --font-ui or --font-display. A Google Fonts @import at the top of theme.css works too.')}</dd>
        <dt><code>images/</code></dt>
        <dd>{t('Optional pictures behind the whole app: WebP, PNG or JPEG, up to 2 MB each. Name one for light and one for dark in manifest.json, as "backdrop": {"light": "images/day.webp", "dark": "images/night.webp"}. Add "layout": {"navigation": "pill", "topbar": "separate"} for an icon menu and a separate top bar.')}</dd>
      </dl>
      <p>{t('Required tokens are marked and must be set for both light and dark. Put shared values in :root, or set them separately in each mode. Optional tokens fall back to Glide, then to the built-in defaults. You can also define additional custom properties for use in your theme.')}</p>
      {tokenGroups.map(group => <section key={group} className="appearance-guide-group">
        <h3>{t(group)}</h3>
        <ul>
          {themeTokens.filter(token => token.group === group).map(token => <li key={token.name}>
            <code>{token.name}</code>{token.required && <span className="appearance-guide-required">{t('Required')}</span>}
            <span>{t(token.description)}</span>
          </li>)}
        </ul>
      </section>)}
    </div>
    <footer className="appearance-guide-actions">
      <Button variant="secondary" onPress={onTemplate}><RemixIcon name="download-2-line" size={15} /> {t('Download template')}</Button>
    </footer>
  </dialog>;
}

export { useColorMode, useColorModeToggle, usePillNavigation } from './hooks';
export { bootAppearance, getAppearance } from './runtime';
export type { AppearancePort } from './ports';

type Model = ReturnType<typeof useAppearance>;

/** Jini's Notice carries no icon, and colour alone does not mark an error in every theme. */
function ErrorNotice({ children }: { children: ReactNode }) {
  return <Notice tone="danger"><RemixIcon name="error-warning-line" size={16} /><span>{children}</span></Notice>;
}

/** Color mode, accent and font. */
function UiTab({ look, change, changeAccent }: Pick<Model, 'look' | 'change' | 'changeAccent'>) {
  const t = useT();
  const effectiveAccent = useEffectiveAccent();
  const accent = look.accent ?? effectiveAccent;
  return <>
    <div className="appearance-row">
      <section className="appearance-panel">
        <header className="appearance-panel-head"><h2 id="appearance-mode-title">{t('Color mode')}</h2></header>
        <div className="appearance-segments" role="radiogroup" aria-labelledby="appearance-mode-title">
          {modes.map(mode => <label key={mode} className="appearance-segment">
            <input type="radio" name="appearance-mode" value={mode} aria-label={modeLabels[mode]}
              {...agentHandle({ handle: 'appearance-mode-' + mode }, { role: 'field', label: modeLabels[mode] })}
              checked={look.mode === mode} onChange={() => change({ mode })} />
            <RemixIcon name={modeIcons[mode]} size={16} /><span>{t(modeLabels[mode])}</span>
          </label>)}
        </div>
      </section>
      <section className="appearance-panel">
        <header className="appearance-panel-head"><h2 id="appearance-accent-title">{t('Accent color')}</h2></header>
        <div className="appearance-accent">
          <label className="appearance-swatch">
            <input type="color" aria-label="Accent color" value={accent}
              onChange={event => changeAccent(event.currentTarget.value)} />
          </label>
          <span className="appearance-accent-copy">
            <strong>{accent.toUpperCase()}</strong>
            <small>{look.accent ? t('Your accent') : t('The theme’s own accent')}</small>
          </span>
          {look.accent && <Button variant="secondary" onPress={() => change({ accent: null })}>
            <RemixIcon name="arrow-go-back-line" size={15} /> {t('Reset to default accent')}
          </Button>}
        </div>
      </section>
    </div>

    <section className="appearance-panel">
      <header className="appearance-panel-head"><h2 id="appearance-font-title">{t('Font')}</h2></header>
      <div className="appearance-fonts" role="radiogroup" aria-labelledby="appearance-font-title">
        {fonts.map(font => <label key={font.id} className="appearance-option appearance-font">
          <input type="radio" name="appearance-font" value={font.id} aria-label={font.label}
            {...agentHandle({ handle: 'appearance-font-' + font.id }, { role: 'field', label: font.label })}
            checked={look.font === font.id} onChange={() => change({ font: font.id })} />
          <span className="appearance-specimen" aria-hidden="true"
            style={font.family ? { fontFamily: `'${font.family}', system-ui, sans-serif` } : undefined}>Ag</span>
          <span className="appearance-option-copy"><strong>{t(font.label)}</strong></span>
        </label>)}
      </div>
    </section>
  </>;
}

/** Every theme as a card, then adding and exporting a theme folder. */
function ThemesTab({ look, busy, change, importer, packages, onGuide }:
  Pick<Model, 'look' | 'busy' | 'change' | 'importer' | 'packages'> & { onGuide: () => void }) {
  const t = useT();
  const cards = useThemeCards(look);
  // webkitdirectory is not in React's input props; set it on the element.
  const folderInput = (input: HTMLInputElement | null) => { if (input) input.webkitdirectory = true; };
  return <>
    <section className="appearance-panel">
      <header className="appearance-panel-head">
        <h2 id="appearance-theme-title">{t('Themes')}</h2>
        <p>{t('Colors, fonts and shapes for every page and the assistant.')}</p>
      </header>
      <div className="appearance-themes" role="radiogroup" aria-labelledby="appearance-theme-title">
        {cards.map(card => <div className="appearance-theme" key={card.id}>
          <label className="appearance-option">
            <input type="radio" name="appearance-theme" value={card.id} aria-label={card.name}
              {...agentHandle({ handle: 'appearance-theme-' + agentHandleSegment({ value: card.id }) }, { role: 'field', label: 'Select theme' })}
              checked={look.theme === card.id} onChange={() => change({ theme: card.id })} />
            <Preview colours={card.preview} />
            <span className="appearance-option-copy">
              <strong>{card.name}</strong>
              <small>{t(card.description)}</small>
            </span>
          </label>
          {card.custom && <Button variant="ghost" disabled={busy} onPress={() => void importer.remove(card.id)}
            attrs={{ 'aria-label': t('Remove') + ' ' + card.name }}>
            <RemixIcon name="delete-bin-line" size={15} /> {t('Remove')}
          </Button>}
        </div>)}
      </div>
    </section>

    <section className="appearance-panel" aria-labelledby="appearance-add-title">
      <header className="appearance-panel-head">
        <span className="appearance-title-row">
          <h2 id="appearance-add-title">{t('Add a theme')}</h2>
          <IconButton label={t('What a theme needs')} variant="ghost" onPress={onGuide}>
            <RemixIcon name="information-line" size={18} />
          </IconButton>
        </span>
        <p>{t('A theme is a folder that holds your own colors and fonts for light and dark. Upload the folder, or pick its files together.')}</p>
      </header>
      {packages.error && <ErrorNotice>{packages.error}</ErrorNotice>}
      {packages.note && <p className="appearance-note" role="status">{packages.note}</p>}
      <div className="appearance-file-actions">
        <label className="appearance-upload">
          <RemixIcon name="folder-upload-line" size={15} /><span>{t('Upload folder')}</span>
          <input type="file" ref={folderInput} aria-label="Upload theme folder" onChange={event => void packages.upload(event)} disabled={busy} />
        </label>
        <label className="appearance-upload">
          <RemixIcon name="upload-2-line" size={15} /><span>{t('Upload files')}</span>
          <input type="file" multiple accept=".json,.css,.woff2,.webp,.png,.jpg,.jpeg,application/json,text/css,font/woff2,image/webp,image/png,image/jpeg" aria-label="Upload theme files"
            onChange={event => void packages.upload(event)} disabled={busy} />
        </label>
        <Button variant="secondary" onPress={() => void packages.exportDesignSystem()}>
          <RemixIcon name="folder-download-line" size={15} /> {t('Export theme folder')}
        </Button>
      </div>
    </section>
  </>;
}

/** The theme.css editor. Its draft lives in useAppearance, so it outlasts a change of tab. */
function FilesTab({ busy, importer }: Pick<Model, 'busy' | 'importer'>) {
  const t = useT();
  return <section className="appearance-panel">
    <header className="appearance-panel-head">
      <h2 id="appearance-files-title">{t('Theme files')}</h2>
      <p>{t('A theme file (theme.css) holds colors, fonts and shapes. Export or duplicate the current theme to get a starting point.')}</p>
    </header>
    <div className="appearance-file-actions">
      <Button variant="secondary" onPress={importer.exportTheme}><RemixIcon name="download-2-line" size={15} /> {t('Export theme.css')}</Button>
      <Button variant="secondary" onPress={importer.duplicate}><RemixIcon name="file-copy-line" size={15} /> {t('Duplicate')}</Button>
    </div>
    <div className="appearance-import">
      <TextField label={t('Theme name')} value={importer.name} onValueChange={({ value }) => importer.setName(value)}
        placeholder={t('My theme')} disabled={busy} />
      <TextArea label={t('Theme file contents')} className="jini-input appearance-css" rows={8} value={importer.css}
        onValueChange={({ value }) => importer.setCss(value)} placeholder={':root {\n  --surface: #ffffff;\n}'} disabled={busy} />
      {importer.error.detail && <ErrorNotice>
        {importer.error.badFile && <strong>{t('This file can’t be used as a theme.')} </strong>}{importer.error.detail}
      </ErrorNotice>}
      <div className="appearance-import-actions">
        <label className="appearance-upload">
          <RemixIcon name="upload-2-line" size={15} /><span>{t('Upload theme.css')}</span>
          <input type="file" accept=".css,text/css" aria-label="Upload theme.css" onChange={event => void importer.upload(event)} disabled={busy} />
        </label>
        <Button variant="primary" disabled={busy} onPress={importer.importTheme}>{t('Import theme.css')}</Button>
      </div>
    </div>
  </section>;
}

export function Appearance({ Header, port, tab, onTabChange }: {
  Header: ComponentType<{ title: string; description?: string }>;
  port: AppearancePort;
  tab?: string | null;
  onTabChange: (tab: string) => void;
}) {
  const t = useT();
  const model = useAppearance(port);
  const tabs = useAppearanceTabs(tab, onTabChange);
  const guide = useThemeGuide();
  const panels: Record<string, ReactNode> = {
    ui: <UiTab {...model} />,
    themes: <ThemesTab {...model} onGuide={guide.openGuide} />,
    files: <FilesTab {...model} />,
  };
  return <section className="jini-page appearance-page">
    <Header title={t('Appearance')} description={t('How Jenzi looks on this computer. Every change applies at once.')} />
    {model.error && <ErrorNotice>{model.error}</ErrorNotice>}
    <TabBar ariaLabel={t('Appearance sections')} activeId={tabs.tab} onChange={tabs.selectTab}
      tabs={appearanceTabs.map(({ id, label, icon }) => ({ id, handle: 'appearance-tab-' + id, label: t(label), icon: <RemixIcon name={icon} size={16} /> }))}
      renderPanel={id => <div className="appearance-tab">{panels[id]}</div>} />
    <PackageGuide open={guide.guideOpen} onClose={guide.closeGuide} onTemplate={() => void model.packages.downloadTemplate()} />
  </section>;
}
