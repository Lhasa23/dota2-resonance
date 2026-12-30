import { describe, expect, it } from 'vitest';
import { ACCENT_HEX, ACCENT_KEYS } from '../data/rules';
import styles from '../styles.css?inline';
import { LIGHT_THEME } from './theme';

function kebabCase(value: string): string {
  return value.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

function parseVariables(block: string): Map<string, string> {
  const variables = new Map<string, string>();
  for (const match of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    variables.set(match[1], match[2].trim());
  }
  return variables;
}

function rootBlock(): string {
  const match = styles.match(/:root\s*\{([\s\S]*?)\n\}/);
  if (!match) throw new Error('styles.css is missing a :root token block');
  return match[1];
}

function hexToRgb(hex: string): [number, number, number] {
  const normalized = hex.trim().replace('#', '');
  if (!/^[0-9a-f]{6}$/i.test(normalized))
    throw new Error(`expected a 6-digit hex color, got ${hex}`);
  return [
    Number.parseInt(normalized.slice(0, 2), 16),
    Number.parseInt(normalized.slice(2, 4), 16),
    Number.parseInt(normalized.slice(4, 6), 16),
  ];
}

function rgbToHex(rgb: [number, number, number]): string {
  return `#${rgb.map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join('')}`;
}

function mixHex(base: string, overlay: string, amount: number): string {
  const a = hexToRgb(base);
  const b = hexToRgb(overlay);
  return rgbToHex([
    a[0] * (1 - amount) + b[0] * amount,
    a[1] * (1 - amount) + b[1] * amount,
    a[2] * (1 - amount) + b[2] * amount,
  ]);
}

function luminance(hex: string): number {
  const channels = hexToRgb(hex).map((value) => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(foreground: string, background: string): number {
  const first = luminance(foreground);
  const second = luminance(background);
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return (lighter + 0.05) / (darker + 0.05);
}

function expectAA(foreground: string, background: string, minimum = 4.5): void {
  expect(
    contrast(foreground, background),
    `${foreground} on ${background} must reach ${minimum}:1`,
  ).toBeGreaterThanOrEqual(minimum);
}

describe('light theme token contract', () => {
  it('defines every LIGHT_THEME color as a matching :root custom property', () => {
    const variables = parseVariables(rootBlock());
    for (const [key, value] of Object.entries(LIGHT_THEME)) {
      expect(variables.get(`--color-${kebabCase(key)}`), key).toBe(value);
    }
  });

  it('meets WCAG AA for body, muted, accent, status and control text', () => {
    const theme = LIGHT_THEME;
    const surfaces = [theme.background, theme.backgroundRaised, theme.surface, theme.surfaceRaised];
    for (const foreground of [
      theme.text,
      theme.textStrong,
      theme.muted,
      theme.subtle,
      theme.accent,
    ]) {
      for (const background of surfaces) expectAA(foreground, background);
    }
    for (const background of [theme.surface, theme.surfaceSoft]) {
      expectAA(theme.muted, background);
      expectAA(theme.subtle, background);
      expectAA(theme.accent, background);
    }
    expectAA(theme.accent, theme.accentSoft);
    expectAA(theme.accentStrong, theme.accentSoft);
    expectAA(theme.muted, theme.accentSoft);

    for (const role of ['success', 'warning', 'danger', 'info'] as const) {
      expectAA(theme[role], theme[`${role}Soft`]);
      expectAA(theme.onAccent, theme[role]);
      expectAA(theme[role], theme.surface);
    }
    expectAA(theme.onAccent, theme.accent);
    expectAA(theme.onAccent, theme.accentStrong);
    expectAA(theme.lineStrong, theme.surface, 3);
  });

  it('keeps the focus ring visible on every light surface', () => {
    for (const background of [
      LIGHT_THEME.background,
      LIGHT_THEME.surface,
      LIGHT_THEME.surfaceRaised,
      LIGHT_THEME.surfaceSoft,
      LIGHT_THEME.accentSoft,
      LIGHT_THEME.successSoft,
      LIGHT_THEME.dangerSoft,
    ]) {
      expectAA(LIGHT_THEME.focus, background, 3);
    }
  });

  it('recalibrates all eight event accents and mirrors them into CSS', () => {
    expect(ACCENT_KEYS).toHaveLength(8);
    expect(new Set(Object.values(ACCENT_HEX)).size).toBe(8);
    for (const key of ACCENT_KEYS) {
      const accent = ACCENT_HEX[key];
      for (const background of [
        LIGHT_THEME.background,
        LIGHT_THEME.surface,
        LIGHT_THEME.surfaceRaised,
        LIGHT_THEME.surfaceSoft,
        mixHex(LIGHT_THEME.surface, accent, 0.14),
      ]) {
        expectAA(accent, background);
      }
      const classBlock = styles.match(new RegExp(`\\.accent-${key}\\s*\\{[\\s\\S]*?\\n?\\}`))?.[0];
      expect(classBlock, `.accent-${key} is missing`).toBeDefined();
      const accentValue = classBlock?.match(/--accent\s*:\s*([^;]+);/)?.[1]?.trim();
      const variable = accentValue?.match(/^var\((--[a-z0-9-]+)\)$/)?.[1];
      expect(variable, `.accent-${key} must reference a semantic token`).toBe(
        `--color-event-${key}`,
      );
      expect(parseVariables(rootBlock()).get(variable as string), `--color-event-${key}`).toBe(
        accent,
      );
    }
  });

  it('centralizes raw colors in :root and keeps only the video letterbox dark', () => {
    const outsideRoot = styles.replace(/:root\s*\{[\s\S]*?\n\}/, '');
    expect(outsideRoot.match(/#[0-9a-f]{3,8}\b/gi) ?? []).toEqual([]);
    expect(outsideRoot.match(/\brgba?\(/gi) ?? []).toEqual([]);
    expect(styles).not.toMatch(/color-scheme\s*:\s*dark/i);
    expect(luminance(LIGHT_THEME.video)).toBeLessThan(0.05);
    expect(styles).toMatch(/\.video-frame\s*\{[\s\S]*?background:\s*var\(--color-video\)/);
    expect(styles).toMatch(/\.capture-video\s*\{[\s\S]*?background:\s*var\(--color-video\)/);
  });
});
