import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ACCENT_HEX } from '../data/rules';
import { LIGHT_THEME } from '../lib/theme';
import { Brand } from './Brand';
import { Landing } from './Landing';

function hexToNumber(hex: string): [number, number, number] {
  const normalized = hex.replace('#', '');
  return [
    Number.parseInt(normalized.slice(0, 2), 16),
    Number.parseInt(normalized.slice(2, 4), 16),
    Number.parseInt(normalized.slice(4, 6), 16),
  ];
}

function luminance(hex: string): number {
  const channels = hexToNumber(hex).map((value) => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(first: string, second: string): number {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function styleColorToHex(value: string): string | null {
  const match = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!match) return /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null;
  return `#${[match[1], match[2], match[3]]
    .map((channel) => Number(channel).toString(16).padStart(2, '0'))
    .join('')}`;
}

describe('light theme component contracts', () => {
  it('draws the brand mark from semantic tokens instead of dark-theme golds', () => {
    const { container } = render(<Brand />);
    const stops = Array.from(container.querySelectorAll('stop'));
    expect(stops.length).toBeGreaterThan(0);
    for (const stop of stops) {
      expect(stop.getAttribute('stop-color')).toMatch(/^var\(--color-/);
    }
    expect(container.innerHTML).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it('uses the recalibrated AA event accents for the landing mock', () => {
    const { container } = render(
      <Landing
        onStart={() => undefined}
        busy={false}
        notice={null}
        onDismissNotice={() => undefined}
      />,
    );
    const dots = Array.from(container.querySelectorAll<HTMLElement>('.mock-event i'));
    expect(dots).toHaveLength(5);
    const allowedAccents = new Set(Object.values(ACCENT_HEX));
    for (const dot of dots) {
      const color = styleColorToHex(dot.style.backgroundColor);
      expect(color).not.toBeNull();
      expect(allowedAccents.has(color as string)).toBe(true);
      expect(contrast(color as string, LIGHT_THEME.surface)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
