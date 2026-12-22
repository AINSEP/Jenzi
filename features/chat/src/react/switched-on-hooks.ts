import { useState } from 'react';
import type { ChatInvoke } from '../contract.ts';
import type { SwitchedOn } from '../switched-on.ts';

export function useSwitchOff(invoke: ChatInvoke, { family, id }: SwitchedOn) {
  const [state, setState] = useState<'on' | 'busy' | 'failed' | 'off'>('on');
  return { state, switchOff() {
    setState('busy');
    void invoke(`${family}.disable`, { id }).then(() => setState('off'), () => setState('failed'));
  } };
}
