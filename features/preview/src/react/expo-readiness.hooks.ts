import { useEffect, useRef, useState } from 'react';
import { expoReadiness, inspectProfile, type ExpoProfile } from '../expo-readiness.ts';
import type { PreviewHost } from './host.ts';

export function useExpoChecks(id: string, host: PreviewHost) {
  const [state, setState] = useState<ReturnType<typeof expoReadiness>>();
  const [message, setMessage] = useState('Checking saved app settings…');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setState(undefined);
    setMessage('Checking saved app settings…');
    void host.expoFiles(id, signal).then(files => {
      if (signal.aborted) return;
      const checks = expoReadiness(files);
      setState(checks);
      setMessage(checks ? '' : 'No readable Expo app.json yet. Save the mobile app in the workspace first.');
    }, () => {
      if (!signal.aborted) setMessage('Could not read the saved app. Check the workspace and try again.');
    });
    return () => controller.abort();
  }, [attempt, host, id]);
  return { state, message, refresh: () => setAttempt(value => value + 1) };
}

export function useProfileReview(profile: ExpoProfile) {
  const [message, setMessage] = useState('');
  const revision = useRef(0);
  const review = async (file?: File) => {
    const current = ++revision.current;
    if (!file) return setMessage('');
    if (file.size > 128 * 1024) return setMessage('Choose an eas.json file up to 128 KB.');
    setMessage('Reading the selected file…');
    try {
      const text = await file.text();
      if (revision.current === current) setMessage(inspectProfile(text, profile));
    } catch {
      if (revision.current === current) setMessage('Could not read this file. Choose it again.');
    }
  };
  return { message, review };
}
