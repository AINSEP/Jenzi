// Spec web-mobile-both: core/ is shared by the web and phone faces, so it never imports a platform runtime.
// The same rule is in the starter's tsconfig (no DOM), its lint config and both preview bundlers.
export const corePlatformImport = /^(?:react-dom|react-native|expo|@expo|@react-native)(?:[-/]|$)/;

/** Whether a bare import from core/ names react-dom, a React Native package or an Expo package. */
export function isCorePlatformImport(name: string) { return corePlatformImport.test(name); }

/** The build error for a core/ import of a platform package. */
export function coreImportError(name: string) {
  return `core/ cannot import ${name}. Put platform code in web/ or mobile/ and pass it to core through a port.`;
}
