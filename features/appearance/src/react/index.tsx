import { RemixIcon, useT } from '@jini-ai/ui';
import { Button, IconButton, Notice, TextArea, TextField } from '@jini-ai/ui-kit/react';
import type { ComponentType } from 'react';
import type { AppearancePort } from './ports';
import { fonts, modes, type ColorMode } from '../shared/appearance';
import type { Preview as Colours } from '../shared/theme-package';
import { themeTokens } from '../themes/contract';
import { modeIcons, useAddDesignSystem, useAppearance, useCarousel, useEffectiveAccent, useGuideDialog, useThemeCards } from './hooks';
import './appearance.css';

const modeLabels: Record<ColorMode, string> = { light: 'Light', dark: 'Dark', system: 'System' };
// One request loads every specimen so the font list shows each face in its own type.
const specimenFonts = 'https://fonts.googleapis.com/css2?' + fonts.filter(font => font.family)
  .map(font => 'family=' + font.family.replace(/ /g, '+') + ':wght@300;500').join('&') + '&display=swap';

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
/** Plain-English guide to a design-system package, built from the same contract the upload checks. */
function PackageGuide({ open, onClose, onTemplate }: { open: boolean; onClose: () => void; onTemplate: () => void }) {
  const t = useT();
  const guide = useGuideDialog(open, t('What a design system needs'), onClose, t('Close'));
  return <dialog {...guide.props}>
    <header className="appearance-guide-head">
      <h2 id={guide.titleId} className="jini-dialog-title">{guide.title}</h2>
      <IconButton {...guide.closeProps} variant="ghost" label={guide.closeLabel}>
        <RemixIcon name="close-line" size={18} />
      </IconButton>
    </header>
    <div className="appearance-guide-body" ref={guide.bodyRef}>
      <p>{t('A design system is a folder with up to three kinds of file. Jenzi reads it on this computer; nothing runs, and nothing is fetched except Google Fonts named in theme.css.')}</p>
      <dl className="appearance-guide-files">
        <dt><code>manifest.json</code></dt>
        <dd>{t('Up to 16 KB. Include a name (up to 60 characters) and list any font files with their family, weight and style. You can also add a one-line description and card preview colours. If you specify schemes, list both light and dark.')}</dd>
        <dt><code>theme.css</code></dt>
        <dd>{t('Only custom properties, the --tokens below, in three blocks: :root for everything, :root[data-color-scheme="light"] for light-only values, and :root[data-color-scheme="dark"] for dark mode, which every design system needs. Up to 32 KB; no selectors, url() or scripts.')}</dd>
        <dt><code>fonts/</code></dt>
        <dd>{t('Optional WOFF2 files, up to 8 and 300 KB together. Name each family in manifest.json and use it in --font-ui or --font-display. A Google Fonts @import at the top of theme.css works too.')}</dd>
      </dl>
      <p>{t('Required tokens are marked and must be set for both light and dark. Put shared values in :root, or set them separately in each mode. Optional tokens fall back to Glide, then to Jini. You can also define additional custom properties for use in your theme.')}</p>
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

export { useColorMode, useColorModeToggle } from './hooks';
export { bootAppearance, getAppearance } from './runtime';
export type { AppearancePort } from './ports';

export function Appearance({ Header, port }: { Header: ComponentType<{ title: string; description?: string }>; port: AppearancePort }) {
  const t = useT();
  const { look, error, busy, change, changeAccent, importer, packages } = useAppearance(port);
  const effectiveAccent = useEffectiveAccent();
  const accent = look.accent ?? effectiveAccent;
  const cards = useThemeCards(look);
  const carousel = useCarousel(cards.length);
  const add = useAddDesignSystem();
  // webkitdirectory is not in React's input props; set it on the element.
  const folderInput = (input: HTMLInputElement | null) => { if (input) input.webkitdirectory = true; };
  return <section className="jini-page appearance-page">
    <link rel="stylesheet" href={specimenFonts} precedence="jenzi-font-specimens" />
    <Header title={t('Appearance')} description={t('How Jenzi looks on this computer. Every change applies at once.')} />
    {error && <Notice tone="danger">{error}</Notice>}

    <section className="appearance-panel">
      <header className="appearance-panel-head appearance-panel-head-row">
        <span>
          <h2 id="appearance-theme-title">{t('Design system')}</h2>
          <p>{t('Colours, type and shape for every page, the assistant and Jini components.')}</p>
        </span>
        <span className="appearance-carousel-controls" hidden={carousel.start && carousel.end}>
          <IconButton label={t('Previous design systems')} variant="ghost" disabled={carousel.start} onPress={() => carousel.step(-1)}>
            <RemixIcon name="arrow-left-s-line" size={18} />
          </IconButton>
          <IconButton label={t('Next design systems')} variant="ghost" disabled={carousel.end} onPress={() => carousel.step(1)}>
            <RemixIcon name="arrow-right-s-line" size={18} />
          </IconButton>
        </span>
      </header>
      <div className="appearance-themes" role="radiogroup" aria-labelledby="appearance-theme-title" ref={carousel.ref}>
        {cards.map(card => <div className="appearance-theme" key={card.id}>
          <label className="appearance-option">
            <input type="radio" name="appearance-theme" value={card.id} aria-label={card.name}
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
        <div className="appearance-theme">
          <button type="button" className="appearance-add-card" onClick={add.focusAdd}>
            <RemixIcon name="add-line" size={22} />
            <strong>{t('Add design system')}</strong>
            <small>{t('Upload a folder with manifest.json and theme.css.')}</small>
          </button>
        </div>
      </div>
    </section>

    <div className="appearance-row">
      <section className="appearance-panel">
        <header className="appearance-panel-head"><h2 id="appearance-mode-title">{t('Color mode')}</h2></header>
        <div className="appearance-segments" role="radiogroup" aria-labelledby="appearance-mode-title">
          {modes.map(mode => <label key={mode} className="appearance-segment">
            <input type="radio" name="appearance-mode" value={mode} aria-label={modeLabels[mode]}
              checked={look.mode === mode} onChange={() => change({ mode })} />
            <RemixIcon name={modeIcons[mode]} size={16} /><span>{t(modeLabels[mode])}</span>
          </label>)}
        </div>
      </section>
      <section className="appearance-panel">
        <header className="appearance-panel-head"><h2 id="appearance-accent-title">{t('Accent colour')}</h2></header>
        <div className="appearance-accent">
          <label className="appearance-swatch">
            <input type="color" aria-label="Accent colour" value={accent}
              onChange={event => changeAccent(event.currentTarget.value)} />
          </label>
          <span className="appearance-accent-copy">
            <strong>{accent.toUpperCase()}</strong>
            <small>{look.accent ? t('Your accent') : t('The design system’s own accent')}</small>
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
            checked={look.font === font.id} onChange={() => change({ font: font.id })} />
          <span className="appearance-specimen" aria-hidden="true"
            style={font.family ? { fontFamily: `'${font.family}', system-ui, sans-serif` } : undefined}>Ag</span>
          <span className="appearance-option-copy"><strong>{t(font.label)}</strong></span>
        </label>)}
      </div>
    </section>

    <section className="appearance-panel" id="appearance-add" aria-labelledby="appearance-add-title">
      <header className="appearance-panel-head">
        <span className="appearance-title-row">
          <h2 id="appearance-add-title" tabIndex={-1}>{t('Add a design system')}</h2>
          <IconButton label={t('What a design system needs')} variant="ghost" onPress={add.openGuide}>
            <RemixIcon name="information-line" size={18} />
          </IconButton>
        </span>
        <p>{t('A design system is a folder with manifest.json, theme.css with light and dark tokens, and optional WOFF2 fonts. Upload the folder, or pick its files together.')}</p>
      </header>
      {packages.error && <Notice tone="danger">{packages.error}</Notice>}
      {packages.note && <p className="appearance-note" role="status">{packages.note}</p>}
      <div className="appearance-file-actions">
        <label className="appearance-upload">
          <RemixIcon name="folder-upload-line" size={15} /><span>{t('Upload folder')}</span>
          <input type="file" ref={folderInput} aria-label="Upload design system folder" onChange={event => void packages.upload(event)} disabled={busy} />
        </label>
        <label className="appearance-upload">
          <RemixIcon name="upload-2-line" size={15} /><span>{t('Upload files')}</span>
          <input type="file" multiple accept=".json,.css,.woff2,application/json,text/css,font/woff2" aria-label="Upload design system files"
            onChange={event => void packages.upload(event)} disabled={busy} />
        </label>
        <Button variant="secondary" onPress={() => void packages.exportDesignSystem()}>
          <RemixIcon name="folder-download-line" size={15} /> {t('Export design system')}
        </Button>
      </div>
    </section>
    <PackageGuide open={add.guideOpen} onClose={add.closeGuide} onTemplate={() => void packages.downloadTemplate()} />

    <section className="appearance-panel">
      <header className="appearance-panel-head">
        <h2 id="appearance-files-title">{t('Theme files')}</h2>
        <p>{t('A theme.css sets only custom properties (--tokens) in :root blocks. Export or duplicate the current theme to start one.')}</p>
      </header>
      <div className="appearance-file-actions">
        <Button variant="secondary" onPress={importer.exportTheme}><RemixIcon name="download-2-line" size={15} /> {t('Export theme.css')}</Button>
        <Button variant="secondary" onPress={importer.duplicate}><RemixIcon name="file-copy-line" size={15} /> {t('Duplicate')}</Button>
      </div>
      <div className="appearance-import">
        <TextField label={t('Theme name')} value={importer.name} onValueChange={({ value }) => importer.setName(value)}
          placeholder={t('My theme')} disabled={busy} />
        <TextArea label={t('Theme CSS')} className="appearance-css" rows={8} value={importer.css}
          onValueChange={({ value }) => importer.setCss(value)} placeholder={':root {\n  --surface: #ffffff;\n}'} disabled={busy} />
        {importer.error && <Notice tone="danger">{importer.error}</Notice>}
        <div className="appearance-import-actions">
          <label className="appearance-upload">
            <RemixIcon name="upload-2-line" size={15} /><span>{t('Upload theme.css')}</span>
            <input type="file" accept=".css,text/css" aria-label="Upload theme.css" onChange={event => void importer.upload(event)} disabled={busy} />
          </label>
          <Button variant="primary" disabled={busy} onPress={importer.importTheme}>{t('Import theme.css')}</Button>
        </div>
      </div>
    </section>
  </section>;
}
