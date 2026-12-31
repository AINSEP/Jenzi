import { ScrollView, Text } from 'react-native';
import { Status } from '../kit';
import { modules } from './modules.generated';

/** Requires every module the probe was built with, one by one, and lists the ones that throw on load. */
export default function AllModules() {
  const failed: string[] = [];
  // Metro reports a module that throws while loading to the global handler instead of throwing from require, which
  // raises a full-screen error over this list. Take those errors here, so each one is counted and named.
  const handler = ErrorUtils.getGlobalHandler();
  let thrown: unknown;
  ErrorUtils.setGlobalHandler((error: unknown) => { thrown = error; });
  try {
    for (const [name, load] of modules) {
      thrown = undefined;
      try { load(); } catch (error) { thrown = error; }
      if (thrown) failed.push(`${name}: ${(thrown instanceof Error ? thrown.message : String(thrown)).slice(0, 120)}`);
    }
  } finally { ErrorUtils.setGlobalHandler(handler); }
  return (
    <ScrollView>
      <Status failures={failed} result={failed.length ? { state: 'failed', detail: `${failed.length} of ${modules.length} modules threw on load` } : { state: 'ok', detail: `all ${modules.length} modules loaded` }} />
      {failed.map((line) => <Text key={line} style={{ paddingHorizontal: 16, paddingVertical: 4, fontSize: 12 }}>{line}</Text>)}
    </ScrollView>
  );
}
