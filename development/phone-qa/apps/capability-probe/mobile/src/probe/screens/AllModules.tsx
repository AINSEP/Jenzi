import { ScrollView, Text } from 'react-native';
import { Status } from '../kit';
import { modules } from './modules.generated';

/** Requires every module the probe was built with, one by one, and lists the ones that throw on load. */
export default function AllModules() {
  const failed: string[] = [];
  for (const [name, load] of modules) {
    try { load(); } catch (error) { failed.push(`${name}: ${(error instanceof Error ? error.message : String(error)).slice(0, 120)}`); }
  }
  return (
    <ScrollView>
      <Status result={failed.length ? { state: 'failed', detail: `${failed.length} of ${modules.length} modules threw on load` } : { state: 'ok', detail: `all ${modules.length} modules loaded` }} />
      {failed.map((line) => <Text key={line} style={{ paddingHorizontal: 16, paddingVertical: 4, fontSize: 12 }}>{line}</Text>)}
    </ScrollView>
  );
}
