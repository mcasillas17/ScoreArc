// A deadline ends a stuck request while the view is still open. The caller's
// own signal stays distinct so closing/switching a view never shows an error.
export async function foregroundRead<T>(caller: AbortSignal, read: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const request = new AbortController();
  const stop = () => request.abort();
  if (caller.aborted) stop();
  caller.addEventListener('abort', stop);
  const timeout = setTimeout(stop, 30_000);
  try {
    return await read(request.signal);
  } finally {
    clearTimeout(timeout);
    caller.removeEventListener('abort', stop);
  }
}
