import { readFileSync, existsSync } from 'node:fs';
import { expect, it } from 'vitest';

const css = readFileSync('src/styles/design-tokens.css', 'utf8');
const luminance = (hex: string) => [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
  const v = parseInt(hex.slice(i * 2 + 1, i * 2 + 3), 16) / 255;
  return sum + weight * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
}, 0);

it('ships one HSR palette with AA text contrast on action and supporting surfaces', () => {
  expect(existsSync('public/styles/design-tokens.css')).toBe(false);
  for (const [key, value] of Object.entries({
    'bg-app': '#ffffff', 'color-action': '#c2410c', 'color-action-hover': '#9a3412',
    'hsr-brand-green': '#047857', 'hero-sky': '#e4effa', 'color-slate-900': '#0f172a',
    'color-navy-950': '#050b18', 'hsr-surface-subtle': '#f8fafc',
  })) expect(css.split('--' + key + ':')[1].trim().split(';')[0]).toBe(value);
  expect(css).toContain('--hsr-brand-green: #5ce6a0;');
  expect(css).toContain('--hero-sky: #172e4c;');
  for (const [light, dark] of [
    ['#ffffff', '#c2410c'], ['#ffffff', '#9a3412'], ['#ffffff', '#047857'],
    ['#e4effa', '#047857'], ['#f8fafc', '#0f172a'], ['#5ce6a0', '#172e4c'],
    ['#f8fafc', '#050b18'],
  ]) expect((luminance(light) + 0.05) / (luminance(dark) + 0.05)).toBeGreaterThanOrEqual(4.5);
});
