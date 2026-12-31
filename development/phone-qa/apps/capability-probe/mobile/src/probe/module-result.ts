export function moduleResult(total: number, failed: string[]) {
  if (!failed.length) return { state: 'ok' as const, detail: `all ${total} modules loaded` };
  const detail = `${failed.length} of ${total} modules threw on load`;
  const names = failed.map(line => line.split(':', 1)[0]).join(', ');
  return { state: 'failed' as const, detail, accessibilityLabel: `FAILED: ${detail} (${names})` };
}
