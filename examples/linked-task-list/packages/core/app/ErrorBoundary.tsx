import { Component, type ErrorInfo, type ReactNode } from 'react';
import type { Telemetry } from '../orchestrator.ts';

type Props = {
  errors: Telemetry['errors'];
  fallback: (reset: () => void) => ReactNode;
  children: ReactNode;
};

/** Catch rendering failures without coupling the app to an error vendor. */
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } { return { failed: true }; }
  componentDidCatch(error: Error, info: ErrorInfo): void {
    try {
      this.props.errors.capture(error, { operation: 'app.render', componentStack: info.componentStack ?? undefined });
    } catch { /* A reporting adapter cannot mask the recovery screen. */ }
  }
  render(): ReactNode {
    if (this.state.failed) return this.props.fallback(() => this.setState({ failed: false }));
    return this.props.children;
  }
}
