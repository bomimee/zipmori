import * as SecureStore from 'expo-secure-store';
import { colors } from '@/shared/ui/theme';
import { calendarMarks } from '../calendar';
import { chooseMarkColor, defaultMarkColors, isDefaultMarkColors, markColorName, markHex, markPalette, parseMarkColors, type MarkColors } from '../markColors';
import { readStoredMarkColors, writeStoredMarkColors } from '../markColorStorage';

jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const hue = (hex: string) => {
  const [r, g, b] = channels(hex);
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  if (max === min) return null;
  const sector = max === r ? ((g - b) / (max - min) + 6) % 6 : max === g ? (b - r) / (max - min) + 2 : (r - g) / (max - min) + 4;
  return sector * 60;
};

test.each(markPalette.map((swatch) => [swatch.name, swatch.hex] as const))('S24-D %s shows as a small dot on the card, takes a white check, and is not purple', (_, hex) => {
  // 3:1 is WCAG AA for a graphic; the check is drawn on the swatch and the chosen day's dots on the primary.
  expect(contrast(hex, colors.surface)).toBeGreaterThanOrEqual(3);
  expect(contrast(hex, '#FFFFFF')).toBeGreaterThanOrEqual(3);
  const at = hue(hex);
  expect(at !== null && at >= 240 && at <= 300).toBe(false);
});

test('S24-D the palette has one of each name and color, and every kind starts with its own', () => {
  for (const key of ['id', 'name', 'hex'] as const) expect(new Set(markPalette.map((swatch) => swatch[key])).size).toBe(markPalette.length);
  expect(new Set(Object.values(defaultMarkColors)).size).toBe(calendarMarks.length);
  expect(calendarMarks.map((mark) => markColorName(defaultMarkColors[mark]))).toEqual(['벽돌색', '초록', '겨자색', '밤색']);
  expect(markHex('BLUE')).toBe('#2F6FB0');
  expect(isDefaultMarkColors({ ...defaultMarkColors })).toBe(true);
  expect(isDefaultMarkColors({ ...defaultMarkColors, BIRTHDAY: 'PINK' })).toBe(false);
});

test('S24-D a color nobody has is taken; a color another kind has is swapped with it, so no two are the same', () => {
  expect(chooseMarkColor(defaultMarkColors, 'TASK', 'BLUE')).toEqual({ next: { ...defaultMarkColors, TASK: 'BLUE' }, swapped: null });
  expect(chooseMarkColor(defaultMarkColors, 'TASK', 'GREEN')).toEqual({ next: { ...defaultMarkColors, TASK: 'GREEN', CONSUMABLE: 'BRICK' }, swapped: 'CONSUMABLE' });
  // The one it has already changes nothing.
  expect(chooseMarkColor(defaultMarkColors, 'TASK', 'BRICK')).toEqual({ next: defaultMarkColors, swapped: null });
});

test('S24-D only a stored color for every kind, each its own, is used', () => {
  const chosen: MarkColors = { TASK: 'BLUE', CONSUMABLE: 'GREEN', DEADLINE: 'RED', BIRTHDAY: 'PINK' };
  expect(parseMarkColors(JSON.stringify(chosen))).toEqual(chosen);
  expect(parseMarkColors(JSON.stringify({ ...chosen, MORE: 'TEAL' }))).toEqual(chosen);
  for (const stored of [null, '', 'not json', 'null', '"BLUE"', '[]', JSON.stringify({ TASK: 'BLUE' }), JSON.stringify({ ...chosen, TASK: 'PURPLE' }),
    JSON.stringify({ ...chosen, TASK: 'GREEN' })]) expect(parseMarkColors(stored)).toBeNull();
});

test('S24-D the choice is kept on the device under the account, and the app\'s own colors leave nothing behind', async () => {
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue('stored');
  await expect(readStoredMarkColors('me')).resolves.toBe('stored');
  expect(SecureStore.getItemAsync).toHaveBeenCalledWith('zipmori.calendar-colors.me');
  await writeStoredMarkColors('me', 'value');
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith('zipmori.calendar-colors.me', 'value');
  expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
  await writeStoredMarkColors('me', null);
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('zipmori.calendar-colors.me');
});
