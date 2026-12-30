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

  it('recovers a colon-less clock from the digit tokens nearest the frame centre, not the scores', async () => {
    const recognize = vi.fn(async () => ({
      text: '4 1 42 9',
      confidence: 60,
      tokens: [
        { text: '4', confidence: 95, centerXRatio: 0.2 },
        { text: '1', confidence: 75, centerXRatio: 0.45 },
        { text: '42', confidence: 75, centerXRatio: 0.56 },
        { text: '9', confidence: 95, centerXRatio: 0.8 },
      ],
    }));
    const result = await recognizeClockVariants(['binary', 'gray'], renderer(), recognize, 35, {
      expectedCenterXRatio: 0.5,
    });
    expect(result).toMatchObject({ seconds: 102, variant: 'binary' });
    expect(recognize).toHaveBeenCalledTimes(1);
  });

  it('prefers a centred explicit clock token over higher-confidence scores', async () => {
    const recognize = vi.fn(async () => ({
      text: '4 1:42 9',
      confidence: 70,
      tokens: [
        { text: '4', confidence: 95, centerXRatio: 0.2 },
        { text: '1:42', confidence: 0, centerXRatio: 0.5 },
        { text: '9', confidence: 95, centerXRatio: 0.8 },
      ],
    }));
    const result = await recognizeClockVariants(['binary', 'gray'], renderer(), recognize, 35, {
      expectedCenterXRatio: 0.5,
    });
    expect(result).toMatchObject({ seconds: 102, variant: 'binary', confidence: 35 });
  });

  it('does not parse an ambiguous two-group fragment when the colon is missing', async () => {
    const recognize = vi.fn(async () => ({ text: '2 20', confidence: 90 }));
    const result = await recognizeClockVariants(['binary', 'gray'], renderer(), recognize);
    expect(result).toBeNull();
    expect(recognize).toHaveBeenCalledTimes(2);
  });

  it('ignores far-away score digits when the clock itself is unreadable', async () => {
    const recognize = vi.fn(async () => ({
      text: '17 3',
      confidence: 80,
      tokens: [
        { text: '17', confidence: 80, centerXRatio: 0.2 },
        { text: '3', confidence: 80, centerXRatio: 0.8 },
      ],
    }));
    const result = await recognizeClockVariants(['binary', 'gray'], renderer(), recognize, 35, {
      expectedCenterXRatio: 0.5,
    });
    expect(result).toBeNull();
  });

  it('reads a clock when the colon became its own token between the digits', async () => {
    const recognize = vi.fn(async () => ({
      text: '4 : 54',
      confidence: 60,
      tokens: [
        { text: '4', confidence: 75, centerXRatio: 0.46 },
        { text: ':', confidence: 60, centerXRatio: 0.5 },
        { text: '54', confidence: 75, centerXRatio: 0.54 },
      ],
    }));
    const result = await recognizeClockVariants(['binary', 'gray'], renderer(), recognize, 35, {
      expectedCenterXRatio: 0.5,
    });
    expect(result).toMatchObject({ seconds: 294, variant: 'binary' });
  });

  it('stops early when a variant cannot be rendered and returns no reading', async () => {
    const recognize = vi.fn(async () => ({ text: '05:36', confidence: 90 }));
    const render = vi.fn(() => null);
    await expect(recognizeClockVariants(['binary', 'gray'], render, recognize)).resolves.toBeNull();
    expect(recognize).not.toHaveBeenCalled();
  });
});
