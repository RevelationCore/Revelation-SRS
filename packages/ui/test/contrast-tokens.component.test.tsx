/**
 * BL-318: the colour tokens that carry text or a control's boundary keep
 * their WCAG contrast. Text (1.4.3) needs 4.5:1, a control's boundary
 * (1.4.11) 3:1, on every background they sit on. The Tailwind preset and
 * theme/tokens.ts must agree, since screens use the one and code the other.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import preset from '../tailwind-preset.js';
import { colors } from '../src/theme/tokens.js';

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

type Palette = Record<string, Record<number, string>>;
const tw = (preset as { theme: { extend: { colors: Palette } } }).theme.extend.colors;
const tokens = colors as unknown as Palette;
const PAGE = ['#ffffff', tw['neutral']![50]!, tw['neutral']![100]!];

describe('colour tokens keep their contrast (BL-318)', () => {
  it.each(['success', 'warning', 'danger'])('%s-600 text is 4.5:1 on white, the page backgrounds and its own 50 tint', (tone) => {
    for (const bg of [...PAGE, tw[tone]![50]!]) expect(contrast(tw[tone]![600]!, bg), `${tone}-600 on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });

  it('neutral-500 (placeholders, secondary text) is 4.5:1 on white and neutral-50', () => {
    for (const bg of PAGE.slice(0, 2)) expect(contrast(tw['neutral']![500]!, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it('white text on primary-600 and primary-700 (buttons and their hover) is 4.5:1', () => {
    for (const shade of [600, 700]) expect(contrast('#ffffff', tw['primary']![shade]!)).toBeGreaterThanOrEqual(4.5);
  });

  it('form-control borders are 3:1 against white and the page, and the components use them', () => {
    for (const bg of PAGE) {
      expect(contrast(tw['neutral']![500]!, bg)).toBeGreaterThanOrEqual(3);
      expect(contrast(tw['danger']![600]!, bg)).toBeGreaterThanOrEqual(3);
    }
    for (const file of ['../src/components/Input.tsx', '../src/form/Field.tsx']) {
      const source = readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8');
      expect(source, file).not.toMatch(/border-neutral-(200|300|400)\b|border-danger-(300|400)\b|placeholder:text-neutral-(300|400)\b/);
    }
  });

  it('the Tailwind preset and theme/tokens.ts agree', () => {
    for (const tone of ['primary', 'neutral', 'success', 'warning', 'danger']) {
      expect(Object.fromEntries(Object.entries(tokens[tone]!).map(([k, v]) => [k, v.toLowerCase()])), tone)
        .toEqual(Object.fromEntries(Object.entries(tw[tone]!).map(([k, v]) => [k, v.toLowerCase()])));
    }
  });
});
