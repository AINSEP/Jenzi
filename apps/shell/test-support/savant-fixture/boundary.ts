// The generated shared core must stay portable. This is the narrow import boundary the
// starter's existing oxlint override does not cover for node:* builtins.

const forbidden = [
  { label: 'a Node builtin', pattern: /(?:\bfrom\s*|\bimport\s*\(?\s*)['"]node:/ },
  { label: 'React DOM', pattern: /(?:\bfrom\s*|\bimport\s*\(?\s*)['"]react-dom(?:\/[^'"]*)?['"]/ },
  { label: 'React Native', pattern: /(?:\bfrom\s*|\bimport\s*\(?\s*)['"]react-native(?:-[^'"]*)?(?:\/[^'"]*)?['"]/ },
  { label: 'Expo', pattern: /(?:\bfrom\s*|\bimport\s*\(?\s*)['"](?:expo|@expo\/[^'"]*|expo-[^'"]*)(?:\/[^'"]*)?['"]/ },
];

/** Check only core/ sources, so faces keep their platform imports.
 * @param files - Generated app files by path.
 * @returns One readable finding per forbidden import.
 */
export function findForbiddenCoreImports(files: Readonly<Record<string, string>>): string[] {
  const findings: string[] = [];
  for (const [path, source] of Object.entries(files)) {
    if (!path.startsWith('core/')) continue;
    for (const { label, pattern } of forbidden) if (pattern.test(source)) findings.push(`${path} imports ${label}`);
  }
  return findings;
}
