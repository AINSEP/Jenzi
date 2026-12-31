import { Component, useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

export type ProbeScreen = { id: string; title: string; pkg: string; load: () => { default: () => ReactNode } };
type Result = { state: 'running' } | { state: 'ok'; detail: string } | { state: 'failed'; detail: string; accessibilityLabel?: string };

const message = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 300);

/** Runs one capability check after mount and shows OK or FAILED with a testID Maestro reads. */
export function useCheck(run: () => Promise<string> | string, deps: unknown[] = []) {
  const [result, setResult] = useState<Result>({ state: 'running' });
  useEffect(() => {
    let live = true;
    Promise.resolve().then(run)
      .then((detail) => { if (live) setResult({ state: 'ok', detail }); })
      .catch((error) => { if (live) setResult({ state: 'failed', detail: message(error) }); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return result;
}

export function Status({ result, failures }: { result: Result; failures?: string[] }) {
  if (result.state === 'running') return <Text style={styles.running}>Checking...</Text>;
  const label = result.state === 'failed' ? result.accessibilityLabel : undefined;
  const ok = result.state === 'ok';
  return (
    <View testID={ok ? 'probe-ok' : 'probe-error'} style={[styles.status, ok ? styles.ok : styles.failed]}>
      <Text accessibilityLabel={label && failures?.length ? label + '. ' + failures.join(' | ') : label} style={styles.statusText}>{ok ? 'OK: ' : 'FAILED: '}{result.detail}</Text>
    </View>
  );
}

export function Checked({ run, children }: { run: () => Promise<string> | string; children?: ReactNode }) {
  const result = useCheck(run);
  return <View style={styles.body}><Status result={result} />{children}</View>;
}

export class Boundary extends Component<{ children: ReactNode }, { error?: string }> {
  state: { error?: string } = {};
  static getDerivedStateFromError(error: unknown) { return { error: message(error) }; }
  render() {
    if (this.state.error) {
      return <View testID="probe-error" style={[styles.status, styles.failed]}><Text style={styles.statusText}>FAILED: {this.state.error}</Text></View>;
    }
    return this.props.children;
  }
}

export const styles = StyleSheet.create({
  body: { gap: 12, padding: 16 },
  running: { color: '#666', padding: 16 },
  status: { borderRadius: 10, padding: 10, margin: 16 },
  ok: { backgroundColor: '#d8f5dc' },
  failed: { backgroundColor: '#ffd9d6' },
  statusText: { color: '#111', fontSize: 14 },
});
