import { useEffect, useState } from 'react';
import type { ChatInvoke } from '../contract.ts';
import { isStillOn, type SwitchedOn } from '../switched-on.ts';

export function useSwitchOff(invoke: ChatInvoke, { family, id }: SwitchedOn) {
  const [state, setState] = useState<'checking' | 'on' | 'busy' | 'failed' | 'off'>('checking');
  // A saved reply can be reopened after the plugin was switched off, so ask before offering the button.
  useEffect(() => {
    void invoke(`${family}.list`, {}).then(
      listed => setState(now => now === 'checking' ? (isStillOn(listed, id) ? 'on' : 'off') : now),
      () => setState(now => now === 'checking' ? 'on' : now));
  }, [invoke, family, id]);
  return { state, switchOff() {
    setState('busy');
    void invoke(`${family}.disable`, { id }).then(() => setState('off'), () => setState('failed'));
  } };
}
