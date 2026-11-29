/** Refresh a visible live surface. Slow reads share a single in-flight slot
 *  across interval and visibility ticks. Release their network work on unmount. */
export function pollWhileVisible(tick: (signal: AbortSignal) => void | Promise<void>, ms: number): () => void {
  let current: AbortController | null = null;
  const run = async () => {
    if (document.hidden || current) return;
    current = new AbortController();
    const timeout = setTimeout(() => current?.abort(), 30_000);
    try {
      const read = tick(current.signal);
      if (read) await read;
    } finally {
      clearTimeout(timeout);
      current = null;
    }
  };
  const id = setInterval(run, ms);
  document.addEventListener('visibilitychange', run);
  return () => {
    clearInterval(id);
    document.removeEventListener('visibilitychange', run);
    current?.abort();
  };
}
