import { avatarShapes, irisColors, shade } from '../avatarArt';
import { avatarParts, type AvatarStyle } from '../avatarOptions';
import { avatarColors } from '../avatars';

// S22-B: the new drawing keeps the five stored parts (no data change) and draws every choice.
const base: AvatarStyle = { hair: 'short', hair_color: 'brown', skin: 'light', outfit: 'terracotta', accessory: 'none' };
const numbers = (shapes: ReturnType<typeof avatarShapes>) => shapes.flatMap((shape) => Object.values(shape).filter((value) => typeof value === 'number'));

test('every choice of every part draws, with finite numbers, and each hair and accessory looks different', () => {
  const drawn = new Map<string, string>();
  for (const part of Object.keys(avatarParts) as (keyof typeof avatarParts)[]) {
    for (const option of avatarParts[part]) {
      const style = { ...base, [part]: option.value } as AvatarStyle;
      const shapes = avatarShapes(style, avatarColors(style));
      expect(shapes.length).toBeGreaterThan(20);
      expect(numbers(shapes).every(Number.isFinite)).toBe(true);
      if (part === 'hair' || part === 'accessory') drawn.set(`${part}:${option.value}`, JSON.stringify(shapes));
    }
  }
  for (const part of ['hair', 'accessory']) {
    const own = [...drawn].filter(([key]) => key.startsWith(`${part}:`)).map(([, value]) => value);
    expect(new Set(own).size).toBe(own.length);
  }
});

test('colors follow the choices: eyes by hair color, shades stay valid colors', () => {
  expect(avatarColors({ ...base, hair_color: 'ash' }).iris).toBe(irisColors.ash);
  expect(Object.keys(irisColors).sort()).toEqual(avatarParts.hair_color.map((option) => option.value).sort());
  expect(shade('#808080', -0.5)).toBe('#404040');
  expect(shade('#808080', 0.5)).toBe('#C0C0C0');
  const shapes = avatarShapes({ ...base, outfit: 'sage' }, avatarColors({ ...base, outfit: 'sage' }));
  expect(shapes.some((shape) => shape.fill === '#7A9A7E')).toBe(true);
});
