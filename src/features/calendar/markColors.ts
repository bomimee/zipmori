import { calendarMarks, type CalendarMark } from './calendar';

// S24-D: the calendar's dots, one color per kind. Everyone starts from the same colors and changes their own.
/**
 * The colors there are to choose from. Each reaches 3:1 on the card (`markColors.test.ts`), as a small dot must, and none
 * is purple (the theme). Only the name is stored, so a shade can be adjusted later without losing anyone's choice.
 */
export const markPalette = [
  { id: 'BRICK', name: '벽돌색', hex: '#A84B28' },
  { id: 'ORANGE', name: '주황', hex: '#D86C14' },
  { id: 'MUSTARD', name: '겨자색', hex: '#A97A12' },
  { id: 'GREEN', name: '초록', hex: '#4F7556' },
  { id: 'TEAL', name: '청록', hex: '#1A8C86' },
  { id: 'BLUE', name: '파랑', hex: '#2F6FB0' },
  { id: 'PINK', name: '분홍', hex: '#D2558A' },
  { id: 'RED', name: '빨강', hex: '#C42B38' },
  { id: 'BROWN', name: '밤색', hex: '#3B2A20' },
  { id: 'GRAY', name: '회색', hex: '#7B7B7B' },
] as const;
export type MarkColor = (typeof markPalette)[number]['id'];
export type MarkColors = Record<CalendarMark, MarkColor>;
export const defaultMarkColors: MarkColors = { TASK: 'BRICK', CONSUMABLE: 'GREEN', DEADLINE: 'MUSTARD', BIRTHDAY: 'BROWN' };

const swatchOf = (color: MarkColor) => markPalette.find((swatch) => swatch.id === color) ?? markPalette[0];
export const markHex = (color: MarkColor) => swatchOf(color).hex;
export const markColorName = (color: MarkColor) => swatchOf(color).name;
export const isDefaultMarkColors = (chosen: MarkColors) => calendarMarks.every((mark) => chosen[mark] === defaultMarkColors[mark]);

/**
 * `mark` in `color`. Two kinds in one color could not be told apart, so a color another kind has is swapped with it;
 * `swapped` is that kind.
 */
export function chooseMarkColor(current: MarkColors, mark: CalendarMark, color: MarkColor): { next: MarkColors; swapped: CalendarMark | null } {
  const swapped = calendarMarks.find((other) => other !== mark && current[other] === color) ?? null;
  return { next: { ...current, ...(swapped ? { [swapped]: current[mark] } : {}), [mark]: color }, swapped };
}

/** The stored choice, or null when it is not a color for every kind, each its own (another version's, or damaged). */
export function parseMarkColors(stored: string | null): MarkColors | null {
  if (!stored) return null;
  let value: unknown;
  try {
    value = JSON.parse(stored);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const found = calendarMarks.map((mark) => markPalette.find((swatch) => swatch.id === (value as Record<string, unknown>)[mark])?.id);
  if (found.some((color) => !color) || new Set(found).size < calendarMarks.length) return null;
  return Object.fromEntries(calendarMarks.map((mark, index) => [mark, found[index]])) as MarkColors;
}
