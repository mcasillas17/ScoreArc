// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pollWhileVisible } from './pollWhileVisible';

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('pollWhileVisible', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    setHidden(false);
    vi.useRealTimers();
  });

  it('ticks on the interval while the tab is visible', () => {
    const tick = vi.fn();
    const stop = pollWhileVisible(tick, 1000);
    vi.advanceTimersByTime(3000);
    expect(tick).toHaveBeenCalledTimes(3);
    stop();
  });

  it('is silent while hidden and catches up once on return', () => {
    const tick = vi.fn();
    const stop = pollWhileVisible(tick, 1000);
    setHidden(true);
    vi.advanceTimersByTime(60_000);
    expect(tick).not.toHaveBeenCalled();
    setHidden(false);
    expect(tick).toHaveBeenCalledTimes(1);
    stop();
  });

  it('coalesces visibility and interval ticks while a slow read is in flight', async () => {
    let complete!: () => void;
    const tick = vi.fn(() => new Promise<void>(resolve => { complete = resolve; }));
    const stop = pollWhileVisible(tick, 1000);
    vi.advanceTimersByTime(1000);
    setHidden(true);
    setHidden(false);
    vi.advanceTimersByTime(3000);
    expect(tick).toHaveBeenCalledTimes(1);
    complete();
    await vi.advanceTimersByTimeAsync(1000);
    expect(tick).toHaveBeenCalledTimes(2);
    stop();
  });

  it('aborts slow reads at their deadline and releases an active read on cleanup', async () => {
    const calls: AbortSignal[] = [];
    const stop = pollWhileVisible(signal => new Promise<void>(resolve => {
      calls.push(signal);
      signal.addEventListener('abort', () => resolve());
    }), 1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(calls[0].aborted).toBe(true);
    expect(calls).toHaveLength(2);
    stop();
    expect(calls[1].aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(2);
  });

  it('stops for good on cleanup', () => {
    const tick = vi.fn();
    pollWhileVisible(tick, 1000)();
    vi.advanceTimersByTime(5000);
    setHidden(false);
    expect(tick).not.toHaveBeenCalled();
  });
});
