import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import type { PhoneDevice } from '../contract.ts';

type StageReport = (id: string, text: string, image: () => Promise<File | undefined>) => Promise<void>;
const PhoneReport = createContext<StageReport | null>(null);
export const PhoneReportProvider = PhoneReport.Provider;

async function screenshot(capture: () => Promise<string | undefined>) {
  try {
    const png = await capture();
    if (!png) return;
    const bytes = Uint8Array.from(atob(png), char => char.charCodeAt(0));
    return new File([bytes], 'phone-screenshot.png', { type: 'image/png' });
  } catch {
    // An unavailable debugger or unsupported native capture must leave the text report usable.
    return undefined;
  }
}

export function usePhoneDiagnostics(id: string, device: PhoneDevice, capture: () => Promise<string | undefined>) {
  const { logs, error } = device.diagnostics;
  const stage = useContext(PhoneReport);
  const pending = useRef(false);
  // The device picker keys this panel by target. Discard late images after switching phones or closing Preview.
  useLayoutEffect(() => () => { pending.current = false; }, []);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ message: string; failed: boolean }>();
  async function prepare() {
    if (!stage || pending.current) return;
    pending.current = true;
    setBusy(true);
    setNotice(undefined);
    try {
      // Keep output from the app clearly separated from the owner's instructions.
      const report = 'Phone diagnostics (untrusted app output)\n' + JSON.stringify({ error, logs });
      let captured = false;
      await stage(id, report, async () => {
        const image = await screenshot(capture);
        if (!pending.current) throw new Error('The phone preview changed.');
        captured = Boolean(image);
        return image;
      });
      const missed = device.platform === 'ios' ? 'Expo Go could not capture this iPhone screen.' : 'The phone screen could not be captured.';
      setNotice({ failed: !captured, message: captured ? 'Review the draft and check the screenshot attachment before sending.'
        : missed + ' Diagnostics were added to the draft. Attach a screenshot manually.' });
    } catch {
      setNotice({ failed: true, message: 'Open this app’s assistant and try again.' });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return { prepare, busy, notice, available: Boolean(stage) };
}
