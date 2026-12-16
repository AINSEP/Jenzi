import { ProbeApp } from '../probe/ProbeApp';
import { screens } from '../probe/screens';
import { blocked } from '../blocked/screens';

export default function Index() {
  return <ProbeApp title="Capability probe (plain Expo, no Jenzi)" screens={[...blocked, ...screens]} />;
}
