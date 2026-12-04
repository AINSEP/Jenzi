import type { DetailedHTMLProps, HTMLAttributes } from 'react';

/**
 * @file Lets `../components/ProjectFrame.tsx` write `<webview>` as JSX. Electron's `<webview>` is a
 * real custom element the Chromium renderer registers at runtime, but neither the DOM lib nor
 * `electron`'s own type package declares it as a JSX intrinsic (`electron.d.ts` types
 * `Electron.WebviewTag`'s *methods*, never the tag itself) — without this file, `<webview>` is a
 * plain type error.
 *
 * Augmented on `declare module 'react'` rather than `declare global { namespace JSX {...} } }`:
 * React 19 moved the `JSX` namespace off the global scope and onto the `react` module itself
 * (`node_modules/@types/react/index.d.ts`, re-exported by `react/jsx-runtime`), so a global
 * augmentation would land on a namespace nothing reads anymore.
 *
 * `HTMLWebViewElement` (used below as the element/ref type) is declared, empty, by
 * `@types/react/global.d.ts` for non-DOM projects. `ProjectFrame.hooks.ts` casts to
 * `Electron.WebviewTag` at the one point it needs real methods (`reload()`, `getURL()`, …) — this
 * file only has to describe the tag for JSX's purposes.
 */
declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      webview: DetailedHTMLProps<
        HTMLAttributes<HTMLWebViewElement> & {
          src?: string;
          /** Isolates the guest's cookies/storage per project *and* app (admin/vibecoding) —
           *  see `ProjectFrame.tsx`'s own doc for why. */
          partition?: string;
          /** Allows `target="_blank"` to reach the main-process window-open policy, which denies
           * the popup and opens approved loopback destinations in the system browser. */
          allowpopups?: boolean;
        },
        HTMLWebViewElement
      >;
    }
  }
}
