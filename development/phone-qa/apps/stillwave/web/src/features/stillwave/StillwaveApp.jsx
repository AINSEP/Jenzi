import React from 'react';
import { useStillwave } from './hooks';
import { StillwaveShell } from './views/StillwaveShell.jsx';
import './stillwave.css';

// Orchestrator: wires the Stillwave hook to the views.
export default function StillwaveApp() {
  const model = useStillwave();
  return <StillwaveShell {...model} />;
}
