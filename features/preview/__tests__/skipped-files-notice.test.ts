import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, test, vi } from 'vitest';
import type { PreviewApp, PreviewHost } from '../src/react/host.ts';
import type { WorkspacePreviewInput } from '../src/react/hooks.ts';
import { LivePreviewEntry, useWorkspacePreview } from '../src/react/preview.tsx';

const fixture = vi.hoisted(() => ({
  app: { id: 'app', name: 'Preview notice', platform: 'react' } satisfies PreviewApp,
  preview: {
    artifact: null, reportScope: {}, updating: false,
    skipped: [{ path: 'web/assets/a & b.svg', reason: 'Unsupported filename' }, { path: 'web/assets/photo.jpg', reason: 'Conflicting filename' }],
  },
  face: { kind: 'web', face: 'web' },
}));

vi.mock('../src/react/hooks.ts', () => ({
  useWorkspacePreviewState: () => ({ ...fixture, addFace: {}, repair: {} }),
  usePreviewEntry: () => ({ app: fixture.app }),
  useLivePreviewWindow: () => fixture,
  usePreviewFrame: () => ({}),
  useRunOnDevice: () => ({ open: false, copied: false }),
}));

afterEach(() => vi.unstubAllGlobals());

test.each(['workspace', 'separate window'])('the %s preview lists skipped filenames in a notice', surface => {
  vi.stubGlobal('React', { createElement });
  const host = {} as PreviewHost;
  const input = { ...fixture, host, active: true, previewWindow: {} } as unknown as WorkspacePreviewInput;
  const tree = surface === 'workspace' ? useWorkspacePreview(input).pane : createElement(LivePreviewEntry, { id: fixture.app.id, host });
  const html = renderToStaticMarkup(tree);
  expect(html).toContain('Preview skipped files with unsupported names');
  expect(html).toContain('web/assets/a &amp; b.svg');
  expect(html).toContain('web/assets/photo.jpg');
});
