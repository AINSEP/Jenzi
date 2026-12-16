import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import type { PhoneDiagnostics } from '../phone-diagnostics.ts';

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

export function usePhoneDiagnostics(id: string, { logs, error }: PhoneDiagnostics, capture: () => Promise<string | undefined>) {
  const stage = useContext(PhoneReport);
  const pending = useRef(false);
  // The device picker keys this panel by target. Discard late images after switching phones or closing Preview.
  useLayoutEffect(() => () => { pending.current = false; }, []);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  async function prepare() {
    if (!stage || pending.current) return;
    pending.current = true;
    setBusy(true);
    setNotice('');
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
      setNotice(captured ? 'Review the draft and check the screenshot attachment before sending.'
        : 'Phone diagnostics added to the draft. Capture was unavailable. Attach a screenshot manually.');
    } catch {
      setNotice('Open this app’s assistant and try again.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return { prepare, busy, notice, available: Boolean(stage) };
}
