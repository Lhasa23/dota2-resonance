import { describe, expect, it, vi } from 'vitest';
import { recognizeClockVariants } from './ocr';

const canvases = {
  binary: { variant: 'binary' } as unknown as HTMLCanvasElement,
  gray: { variant: 'gray' } as unknown as HTMLCanvasElement,
};

function renderer() {
  return vi.fn((variant: string) => (variant === 'binary' ? canvases.binary : canvases.gray));
}

describe('recognizeClockVariants', () => {
  it('returns a high-confidence binary reading without running the grayscale pass', async () => {
    const render = renderer();
    const recognize = vi.fn(async () => ({ text: '05:36', confidence: 80 }));
    const result = await recognizeClockVariants(['binary', 'gray'], render, recognize);
    expect(result).toMatchObject({ seconds: 336, variant: 'binary', confidence: 80 });
    expect(render).toHaveBeenCalledTimes(1);
    expect(recognize).toHaveBeenCalledTimes(1);
  });

  it('treats an explicit-separator clock as trustworthy even when Tesseract confidence is low', async () => {
    const render = renderer();
    const recognize = vi.fn(async () => ({ text: '05:36', confidence: 0 }));
    const result = await recognizeClockVariants(['binary', 'gray'], render, recognize);
    expect(result).toMatchObject({ seconds: 336, variant: 'binary', confidence: 35 });
    expect(render).toHaveBeenCalledTimes(1);
    expect(recognize).toHaveBeenCalledTimes(1);
  });

  it('tries grayscale when a low-confidence reading has no explicit separator', async () => {
    const render = renderer();
    const recognize = vi.fn(async (canvas: HTMLCanvasElement) =>
      canvas === canvases.binary
        ? { text: '536', confidence: 20 }
        : { text: '05:37', confidence: 88 },
    );
    const result = await recognizeClockVariants(['binary', 'gray'], render, recognize);
    expect(result).toMatchObject({ seconds: 337, variant: 'gray', confidence: 88 });
    expect(render).toHaveBeenCalledTimes(2);
    expect(recognize).toHaveBeenCalledTimes(2);
  });

  it('keeps the higher-confidence valid reading when both passes are low or one is invalid', async () => {
    const first = await recognizeClockVariants(
      ['binary', 'gray'],
      renderer(),
      vi.fn(async (canvas: HTMLCanvasElement) =>
        canvas === canvases.binary
          ? { text: '536', confidence: 20 }
          : { text: 'not a clock', confidence: 0 },
      ),
    );
    expect(first).toMatchObject({ seconds: 336, variant: 'binary', confidence: 20 });

    const second = await recognizeClockVariants(
      ['binary', 'gray'],
      renderer(),
      vi.fn(async (canvas: HTMLCanvasElement) =>
        canvas === canvases.binary
          ? { text: '536', confidence: 30 }
          : { text: '537', confidence: 10 },
      ),
    );
    expect(second).toMatchObject({ seconds: 336, variant: 'binary', confidence: 30 });
  });

  it('falls back to grayscale when binary has no parseable clock', async () => {
    const recognize = vi.fn(async (canvas: HTMLCanvasElement) =>
      canvas === canvases.binary
        ? { text: 'not a clock', confidence: 90 }
        : { text: '1:05:36', confidence: 70 },
    );
    const result = await recognizeClockVariants(['binary', 'gray'], renderer(), recognize);
    expect(result).toMatchObject({ seconds: 3936, variant: 'gray', confidence: 70 });
    expect(recognize).toHaveBeenCalledTimes(2);
  });

  it('stops early when a variant cannot be rendered and returns no reading', async () => {
    const recognize = vi.fn(async () => ({ text: '05:36', confidence: 90 }));
    const render = vi.fn(() => null);
    await expect(recognizeClockVariants(['binary', 'gray'], render, recognize)).resolves.toBeNull();
    expect(recognize).not.toHaveBeenCalled();
  });
});
