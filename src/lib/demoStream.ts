import { formatGameClock } from './time';

export interface DemoStreamHandle {
  stream: MediaStream;
  stop: () => void;
}

/**
 * Synthetic 1280x720 "Dota-like" scene used by the demo mode. It paints the
 * live clock into the same top-centre region a real HUD uses, so the demo
 * exercises the actual capture → preprocess → OCR pipeline, not a fake timer.
 */
export function createDemoStream(
  video: HTMLVideoElement,
  startSeconds: number,
  pregameSeconds = 0,
): DemoStreamHandle {
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is unavailable');
  const stream = canvas.captureStream(30);
  const startAt = performance.now();
  let frame = 0;
  let stopped = false;

  const draw = (now: number) => {
    if (stopped) return;
    const elapsed = (now - startAt) / 1000;
    const countdown = Math.max(0, Math.floor(pregameSeconds));
    const seconds =
      countdown > 0 && elapsed < countdown
        ? Math.ceil(countdown - elapsed)
        : startSeconds + Math.floor(elapsed - countdown);
    paintDemoScene(ctx, canvas, seconds, elapsed);
    frame = requestAnimationFrame(draw);
  };

  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  void video.play().catch(() => undefined);
  frame = requestAnimationFrame(draw);

  return {
    stream,
    stop: () => {
      stopped = true;
      cancelAnimationFrame(frame);
      for (const track of stream.getTracks()) track.stop();
    },
  };
}

function hash(n: number): number {
  const value = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function paintDemoScene(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  seconds: number,
  elapsed: number,
): void {
  const { width: w, height: h } = canvas;

  // --- Terrain ---------------------------------------------------------
  const terrain = ctx.createLinearGradient(0, 0, w, h);
  terrain.addColorStop(0, '#243a32');
  terrain.addColorStop(0.46, '#3c4a35');
  terrain.addColorStop(0.55, '#263b43');
  terrain.addColorStop(1, '#3a2b37');
  ctx.fillStyle = terrain;
  ctx.fillRect(0, 0, w, h);

  const glow = ctx.createRadialGradient(w * 0.52, h * 0.48, 20, w * 0.52, h * 0.48, w * 0.62);
  glow.addColorStop(0, 'rgba(112, 180, 150, 0.18)');
  glow.addColorStop(0.55, 'rgba(26, 36, 44, 0.08)');
  glow.addColorStop(1, 'rgba(8, 6, 14, 0.6)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  // Mid lane, diagonal from bottom-left to top-right.
  ctx.save();
  ctx.translate(w * 0.5, h * 0.5);
  ctx.rotate(-Math.PI / 4);
  const lane = ctx.createLinearGradient(-520, 0, 520, 0);
  lane.addColorStop(0, 'rgba(80, 72, 58, 0.25)');
  lane.addColorStop(0.5, 'rgba(150, 128, 91, 0.42)');
  lane.addColorStop(1, 'rgba(80, 72, 58, 0.25)');
  ctx.fillStyle = lane;
  ctx.fillRect(-650, -58, 1300, 116);
  ctx.strokeStyle = 'rgba(214, 185, 124, 0.13)';
  ctx.lineWidth = 2;
  for (const offset of [-42, -14, 14, 42]) {
    ctx.beginPath();
    ctx.moveTo(-650, offset);
    ctx.lineTo(650, offset);
    ctx.stroke();
  }
  ctx.restore();

  // River band crossing the centre.
  ctx.save();
  ctx.translate(w * 0.5, h * 0.5);
  ctx.rotate(Math.PI / 7.5);
  const river = ctx.createLinearGradient(0, -150, 0, 150);
  river.addColorStop(0, 'rgba(45, 100, 112, 0)');
  river.addColorStop(0.22, 'rgba(52, 123, 138, 0.62)');
  river.addColorStop(0.5, 'rgba(102, 183, 188, 0.62)');
  river.addColorStop(0.78, 'rgba(46, 110, 130, 0.62)');
  river.addColorStop(1, 'rgba(45, 100, 112, 0)');
  ctx.fillStyle = river;
  ctx.fillRect(-820, -150, 1640, 300);
  ctx.strokeStyle = 'rgba(187, 238, 235, 0.16)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 6; i += 1) {
    const y = -105 + i * 40 + Math.sin(elapsed * 0.8 + i) * 5;
    ctx.beginPath();
    ctx.moveTo(-800, y);
    for (let x = -800; x <= 800; x += 24) {
      ctx.lineTo(x, y + Math.sin(x * 0.018 + elapsed * 1.3 + i) * 5);
    }
    ctx.stroke();
  }
  ctx.restore();

  // Trees arranged around the lanes.
  for (let i = 0; i < 76; i += 1) {
    const x = 86 + hash(i * 3.1 + 1) * (w - 172);
    const y = 104 + hash(i * 5.7 + 2) * (h - 160);
    const laneDistance = Math.abs((x - y) * Math.SQRT1_2);
    const riverDistance = Math.abs((x + y - w * 0.9) * 0.46);
    if (laneDistance < 82 || riverDistance < 126) continue;
    const radius = 13 + hash(i * 8.3) * 24;
    const green = 62 + Math.floor(hash(i * 2.7) * 44);
    const treeGlow = ctx.createRadialGradient(x - radius * 0.3, y - radius * 0.35, 2, x, y, radius);
    treeGlow.addColorStop(0, `rgba(${green + 45}, ${green + 66}, ${green + 20}, 0.72)`);
    treeGlow.addColorStop(1, 'rgba(15, 31, 27, 0.86)');
    ctx.fillStyle = treeGlow;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(12, 16, 17, 0.34)';
    ctx.beginPath();
    ctx.ellipse(
      x + radius * 0.24,
      y + radius * 0.56,
      radius * 0.96,
      radius * 0.42,
      0,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }

  // Marching lane-creep dots + camp markers.
  const march = (elapsed * 20) % 96;
  for (const [side, color] of [
    [-1, '#f0b66d'],
    [1, '#6fded2'],
  ] as const) {
    for (let i = 0; i < 5; i += 1) {
      const t = (march + i * 19) / 96;
      const px = w * 0.5 + side * (430 - t * 510);
      const py = h * 0.5 + side * (430 - t * 510);
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.86;
      ctx.beginPath();
      ctx.arc(px, py, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(0,0,0,0.48)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
  const camps: Array<[number, number, string]> = [
    [290, 490, '#f0b25f'],
    [960, 268, '#6fded2'],
    [362, 302, '#f0b25f'],
    [908, 486, '#6fded2'],
  ];
  for (const [x, y, color] of camps) {
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 27 + Math.sin(elapsed * 1.8 + x) * 2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.7;
    for (let j = 0; j < 3; j += 1) {
      ctx.beginPath();
      ctx.arc(
        x + Math.cos(j * 2.1 + elapsed * 0.5) * 9,
        y + Math.sin(j * 2.1) * 7,
        4,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Soft vignette keeps the HUD legible.
  const vignette = ctx.createRadialGradient(w / 2, h / 2, h * 0.2, w / 2, h / 2, w * 0.72);
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, 'rgba(4, 3, 10, 0.74)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);

  // --- Top HUD ---------------------------------------------------------
  const bar = ctx.createLinearGradient(0, 0, 0, 72);
  bar.addColorStop(0, 'rgba(15, 18, 27, 0.97)');
  bar.addColorStop(1, 'rgba(15, 18, 27, 0.72)');
  ctx.fillStyle = bar;
  ctx.fillRect(0, 0, w, 74);

  // Team scores and fake hero portraits, kept outside the OCR ROI.
  const paintPortraits = (startX: number, colors: string[], reverse: boolean) => {
    colors.forEach((color, i) => {
      const x = startX + i * 48;
      ctx.fillStyle = 'rgba(240, 232, 216, 0.13)';
      roundedRect(ctx, x, 8, 42, 34, 6);
      ctx.fill();
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.72;
      roundedRect(ctx, x + 5, 12, 32, 26, 5);
      ctx.fill();
      ctx.globalAlpha = 1;
      if (reverse) {
        ctx.fillStyle = 'rgba(0,0,0,0.4)';
        roundedRect(ctx, x, 39, 42, 3, 2);
        ctx.fill();
      }
    });
  };
  paintPortraits(288, ['#bd6a36', '#8d4ab8', '#3f8f6a', '#b64d54', '#b18a45'], false);
  paintPortraits(896, ['#4076b8', '#9e5041', '#708d3e', '#5a4eac', '#b25a7c'], true);

  ctx.fillStyle = 'rgba(244, 236, 220, 0.9)';
  ctx.font = '600 28px Rajdhani, Arial, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText('27', 512, 29);
  ctx.fillText('21', 768, 29);

  const plaque = ctx.createLinearGradient(0, 0, 0, 54);
  plaque.addColorStop(0, 'rgba(28, 31, 46, 0.98)');
  plaque.addColorStop(1, 'rgba(17, 20, 30, 0.92)');
  ctx.fillStyle = plaque;
  ctx.beginPath();
  ctx.moveTo(602, 0);
  ctx.lineTo(678, 0);
  ctx.lineTo(698, 34);
  ctx.lineTo(678, 54);
  ctx.lineTo(602, 54);
  ctx.lineTo(582, 34);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(200, 172, 108, 0.33)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // The clock sits fully inside the default ROI (x 45.5%–54.5%, y 0–5%).
  ctx.fillStyle = '#fff8e9';
  ctx.font = '700 36px Rajdhani, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(formatGameClock(seconds), 640, 36);

  // Dota-Plus-like timer rings below the bar, outside the OCR ROI.
  const rings = ['#b07cf2', '#f1b653', '#5cd6ab', '#f184c4', '#ee9d51'];
  rings.forEach((color, i) => {
    const cx = 550 + i * 45;
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, 99, 15, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.32;
    ctx.beginPath();
    ctx.arc(cx, 99, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  });

  // Bottom scoreboard strip.
  ctx.fillStyle = 'rgba(12, 14, 22, 0.86)';
  roundedRect(ctx, w / 2 - 170, h - 74, 340, 52, 14);
  ctx.fill();
  ctx.strokeStyle = 'rgba(214, 185, 124, 0.18)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = 'rgba(244, 236, 220, 0.82)';
  ctx.font = '600 22px Rajdhani, Arial, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText('RESONANCE  ·  DEMO', w / 2, h - 47);

  // Clear watermark: this is not real game footage.
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(255, 232, 183, 0.62)';
  ctx.font = '600 17px "Microsoft YaHei", "Noto Sans SC", sans-serif';
  ctx.fillText('合成演示画面 · 非真实游戏录制', 30, h - 28);
}
