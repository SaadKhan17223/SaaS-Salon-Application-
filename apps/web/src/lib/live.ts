import { useEffect, useRef, useState } from 'react';

/**
 * Calls `onChange` whenever the server signals a change, and after every reconnect, because
 * something may have been missed while offline. The caller then reloads the current state.
 */
export function useLive(path: string | null, onChange: () => void): boolean {
  const [connected, setConnected] = useState(false);
  const latest = useRef(onChange);
  useEffect(() => { latest.current = onChange; });
  useEffect(() => {
    if (!path) return;
    let source: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let pending: ReturnType<typeof setTimeout> | undefined;
    let first = true;
    // Several changes in quick succession need one reload.
    const refresh = () => { clearTimeout(pending); pending = setTimeout(() => latest.current(), 150); };
    const open = () => {
      source = new EventSource(`/api/v1${path}`);
      source.onmessage = (e) => {
        const { type } = JSON.parse(e.data as string) as { type: string };
        if (type === 'ready') { setConnected(true); if (!first) refresh(); first = false; }
        if (type === 'changed') refresh();
      };
      source.onerror = () => {
        setConnected(false);
        // The browser retries dropped streams itself, but gives up after an error response.
        if (source?.readyState === EventSource.CLOSED) { clearTimeout(retry); retry = setTimeout(open, 10_000); }
      };
    };
    // A hidden tab holds no connection. Coming back counts as a reconnect.
    const visibility = () => {
      if (document.hidden) { source?.close(); source = null; clearTimeout(retry); setConnected(false); }
      else if (!source) open();
    };
    if (!document.hidden) open();
    document.addEventListener('visibilitychange', visibility);
    return () => { document.removeEventListener('visibilitychange', visibility); source?.close(); clearTimeout(retry); clearTimeout(pending); };
  }, [path]);
  return connected;
}
