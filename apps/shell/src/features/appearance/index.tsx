import { RemixIcon, useT } from '@jini-ai/ui';
import { Button, Notice, TextArea, TextField } from '@jini-ai/ui-kit/react';
import { PageHeader } from '../../shared/PageHeader';
import { defaultTheme, fonts, isBuiltInTheme, modes, type BuiltInThemeId, type ColorMode } from '../../shared/appearance';
import { themePackages } from '../../themes';
import { useAppearance } from './hooks';
import './appearance.css';

const modeLabels: Record<ColorMode, string> = { light: 'Light', dark: 'Dark', system: 'System' };
const modeIcons: Record<ColorMode, string> = { light: 'sun-line', dark: 'moon-line', system: 'computer-line' };
// One request loads every specimen so the font list shows each face in its own type.
const specimenFonts = 'https://fonts.googleapis.com/css2?' + fonts.filter(font => font.family)
  .map(font => 'family=' + font.family.replace(/ /g, '+') + ':wght@300;500').join('&') + '&display=swap';

/** A miniature of the shell, half light and half dark, painted from the theme's manifest. */
function Preview({ base }: { base: BuiltInThemeId }) {
  const { preview } = themePackages[base].manifest;
  return <span className="appearance-preview" aria-hidden="true">
    {(['light', 'dark'] as const).map(scheme => {
      const swatch = preview[scheme];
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

export function Appearance() {
  const t = useT();
  const { look, error, busy, change, changeAccent, importer } = useAppearance();
  const ownAccent = themePackages[isBuiltInTheme(look.theme) ? look.theme
    : look.imported.find(theme => theme.id === look.theme)?.base ?? defaultTheme].manifest.preview.light.accent;
  return <section className="jini-page appearance-page">
    <link rel="stylesheet" href={specimenFonts} precedence="jenzi-font-specimens" />
    <PageHeader title={t('Appearance')} description={t('How Jenzi looks on this computer. Every change applies at once.')} />
    {error && <Notice tone="danger">{error}</Notice>}

    <section className="appearance-panel">
      <header className="appearance-panel-head">
        <h2 id="appearance-theme-title">{t('Design system')}</h2>
        <p>{t('Colours, type and shape for every page, the assistant and Jini components.')}</p>
      </header>
      <div className="appearance-themes" role="radiogroup" aria-labelledby="appearance-theme-title">
        {look.themes.map(theme => {
          const custom = look.imported.find(item => item.id === theme.id);
          const base = custom?.base ?? (isBuiltInTheme(theme.id) ? theme.id : defaultTheme);
          return <div className="appearance-theme" key={theme.id}>
            <label className="appearance-option">
              <input type="radio" name="appearance-theme" value={theme.id} aria-label={theme.name}
                checked={look.theme === theme.id} onChange={() => change({ theme: theme.id })} />
              <Preview base={base} />
              <span className="appearance-option-copy">
                <strong>{theme.name}</strong>
                <small>{custom ? t('Imported theme.css, layered on') + ' ' + themePackages[base].manifest.name
                  : t(themePackages[base].manifest.description)}</small>
              </span>
            </label>
            {custom && <Button variant="ghost" disabled={busy} onPress={() => void importer.remove(custom.id)}
              attrs={{ 'aria-label': t('Remove') + ' ' + custom.name }}>
              <RemixIcon name="delete-bin-line" size={15} /> {t('Remove')}
            </Button>}
          </div>;
        })}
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
            <input type="color" aria-label="Accent colour" value={look.accent ?? ownAccent}
              onChange={event => changeAccent(event.currentTarget.value)} />
          </label>
          <span className="appearance-accent-copy">
            <strong>{(look.accent ?? ownAccent).toUpperCase()}</strong>
            <small>{look.accent ? t('Your accent') : t('The design system’s own accent')}</small>
          </span>
          {look.accent && <Button variant="secondary" onPress={() => change({ accent: null })}>{t('Reset accent')}</Button>}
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
