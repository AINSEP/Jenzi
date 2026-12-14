/**
 * Every engine event proves the stream is alive, even an empty or signature-only thinking delta or a usage
 * report. The inactivity watchdog must measure stream silence, so it is told about each event, not only text.
 */
export function withStreamLiveness<E>(onProgress: () => void, record: (event: E) => void): (event: E) => void {
  return event => {
    try { onProgress(); } catch { /* a dead watchdog must not lose the event */ }
    record(event);
  };
}
