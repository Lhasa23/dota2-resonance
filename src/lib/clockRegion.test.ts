import { describe, expect, it } from 'vitest';
import {
  CLOCK_PAUSE_STABLE_MS,
  ClockFrameMonitor,
  type ClockFrameSignature,
  signaturesDiffer,
} from './clockRegion';

function signature(fill: number, width = 16, height = 8): ClockFrameSignature {
  return { width, height, data: new Uint8Array(width * height).fill(fill) };
}

describe('signaturesDiffer', () => {
  it('treats a clock digit change as a change but ignores tiny capture noise', () => {
    const base = signature(100);
    const noise = signature(100);
    noise.data[0] = 110;
    noise.data[1] = 108;
    expect(signaturesDiffer(base, noise)).toBe(false);

    const ticked = signature(100);
    for (let index = 0; index < 24; index += 1) ticked.data[index] = 20;
    expect(signaturesDiffer(base, ticked)).toBe(true);
  });

  it('treats different shapes as different', () => {
    expect(signaturesDiffer(signature(100, 16, 8), signature(100, 16, 9))).toBe(true);
  });
});

describe('ClockFrameMonitor', () => {
  it('tracks how long the clock picture has been unchanged and resets on a tick', () => {
    const monitor = new ClockFrameMonitor();
    const base = signature(100);
    expect(monitor.update(base, 1000)).toMatchObject({ changed: false, stableMs: 0 });
    expect(monitor.update(base, 2000)).toMatchObject({ changed: false, stableMs: 1000 });
    expect(monitor.update(base, 1000 + CLOCK_PAUSE_STABLE_MS)).toMatchObject({
      changed: false,
      stableMs: CLOCK_PAUSE_STABLE_MS,
    });

    const ticked = signature(100);
    for (let index = 0; index < 24; index += 1) ticked.data[index] = 10;
    expect(monitor.update(ticked, 4000)).toMatchObject({ changed: true, stableMs: 0 });
    expect(monitor.update(ticked, 4500)).toMatchObject({ changed: false, stableMs: 500 });
  });

  it('re-initializes after a reset', () => {
    const monitor = new ClockFrameMonitor();
    monitor.update(signature(100), 1000);
    monitor.reset();
    expect(monitor.update(signature(100), 5000)).toMatchObject({ changed: false, stableMs: 0 });
  });
});
