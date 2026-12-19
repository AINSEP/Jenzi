import { ProbeApp } from './probe/ProbeApp';
import { screens } from './probe/screens';

export default function App() {
  return <ProbeApp title="Capability probe (through Jenzi)" screens={screens} />;
}
