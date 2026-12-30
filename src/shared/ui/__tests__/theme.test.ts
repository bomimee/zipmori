import { colors } from '../theme';

// Same file reading as Agreement.test.tsx: the app's TypeScript setup carries no Node types.
declare const __dirname: string;
const { readFileSync } = jest.requireActual<{ readFileSync: (file: string, encoding: 'utf8') => string }>('fs');
const { join } = jest.requireActual<{ join: (...parts: string[]) => string }>('path');

// WCAG 2 relative luminance and contrast ratio.
const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const hslToHex = (h: number, s: number, l: number) => {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round((l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255);
  };
  return `#${[0, 8, 4].map((n) => f(n).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
};
const css = readFileSync(join(__dirname, '../../../../global.css'), 'utf8');
const token = (name: string) => {
  const match = new RegExp(`--${name}: (\\d+) (\\d+)% (\\d+)%;`).exec(css);
  if (!match) throw new Error(`missing --${name}`);
  return hslToHex(Number(match[1]), Number(match[2]), Number(match[3]));
};

// Text and its background, as the shared components and the Reusables classes pair them. 4.5:1 is WCAG AA for text.
const textPairs: [string, string, string][] = [
  ['text on background', colors.text, colors.background],
  ['text on surface', colors.text, colors.surface],
  ['muted on background', colors.muted, colors.background],
  ['muted on surface', colors.muted, colors.surface],
  ['primary (links, outline buttons) on background', colors.primary, colors.background],
  ['primary on surface', colors.primary, colors.surface],
  ['button text on primary', colors.surface, colors.primary],
  ['danger on background', colors.danger, colors.background],
  ['danger on surface', colors.danger, colors.surface],
  ['button text on danger', colors.surface, colors.danger],
  ['soft chip text', colors.softText, colors.soft],
  ['primary on soft', colors.primary, colors.soft],
  ['sage tag text', colors.sageText, colors.sage],
  ['warning tag text', colors.warnText, colors.warn],
];

test.each(textPairs)('%s reaches 4.5:1', (_, foreground, background) => {
  expect(contrast(foreground, background)).toBeGreaterThanOrEqual(4.5);
});

test('the decorative accent is not dark enough to carry white text', () => {
  // Guards the comment in theme.ts: if someone darkens accent, it can become the primary instead.
  expect(contrast('#FFFFFF', colors.accent)).toBeLessThan(4.5);
});

test('global.css tokens hold the theme colors', () => {
  // Integer HSL rounds each channel by a few units at most.
  const close = (a: string, b: string) => channels(a).every((v, i) => Math.abs(v - channels(b)[i]) <= 3);
  const pairs: [string, string][] = [
    ['background', colors.background], ['foreground', colors.text], ['card', colors.surface], ['card-foreground', colors.text],
    ['popover', colors.surface], ['primary', colors.primary], ['primary-foreground', '#FFFFFF'], ['secondary', colors.soft],
    ['muted', colors.soft], ['muted-foreground', colors.muted], ['accent', colors.soft], ['destructive', colors.danger],
    ['border', colors.border], ['input', colors.border], ['ring', colors.primary],
  ];
  for (const [name, hex] of pairs) expect({ name, close: close(token(name), hex) }).toEqual({ name, close: true });
  // The CSS pairs the Reusables classes use keep the same contrast as the hex values.
  expect(contrast(token('foreground'), token('background'))).toBeGreaterThanOrEqual(4.5);
  expect(contrast(token('muted-foreground'), token('background'))).toBeGreaterThanOrEqual(4.5);
  expect(contrast(token('primary-foreground'), token('primary'))).toBeGreaterThanOrEqual(4.5);
  expect(contrast(token('destructive-foreground'), token('destructive'))).toBeGreaterThanOrEqual(4.5);
});

test('no purple is left in the tokens', () => {
  // The old theme sat at hue 256–258. Hues between 240 and 300 would bring it back.
  for (const match of css.matchAll(/--[\w-]+: (\d+) (\d+)% \d+%;/g)) {
    const [hue, saturation] = [Number(match[1]), Number(match[2])];
    expect({ token: match[0], purple: saturation > 0 && hue >= 240 && hue <= 300 }).toEqual({ token: match[0], purple: false });
  }
});

test('the app loads only the bold heading weight', () => {
  // The package root requires every weight, and Metro would bundle the unused 8.4MB regular one with it.
  const layout = readFileSync(join(__dirname, '../../../../app/_layout.tsx'), 'utf8');
  expect(layout).toContain("from '@expo-google-fonts/gowun-batang/700Bold'");
  expect(layout).not.toMatch(/from '@expo-google-fonts\/gowun-batang'/);
});

test('the splash and the Android icon sit on the app background, so the first screen follows without a color jump', () => {
  const expo = JSON.parse(readFileSync(join(__dirname, '../../../../app.json'), 'utf8')).expo;
  const splash = expo.plugins.find((plugin: unknown) => Array.isArray(plugin) && plugin[0] === 'expo-splash-screen')?.[1];
  expect(splash?.backgroundColor?.toUpperCase()).toBe(colors.background);
  expect(expo.android.adaptiveIcon.backgroundColor.toUpperCase()).toBe(colors.background);
});
