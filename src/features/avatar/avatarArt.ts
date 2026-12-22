import type { AvatarStyle } from './avatarOptions';

/**
 * S22-B: the character drawing, as plain shapes on a 40×40 face clipped to a circle: big shining eyes, bangs over the
 * forehead and a sailor-style collar, in the warm cottage colors. No imports beyond types, so a Node script can draw
 * the same shapes for a review sheet, and the app renders them with react-native-svg (Avatar.tsx).
 */
export type AvatarPalette = { hair: string; skin: string; outfit: string; tint: string; iris: string };
type Paint = { fill?: string; stroke?: string; strokeWidth?: number; opacity?: number };
export type AvatarShape =
  | ({ tag: 'path'; d: string } & Paint)
  | ({ tag: 'circle'; cx: number; cy: number; r: number } & Paint)
  | ({ tag: 'ellipse'; cx: number; cy: number; rx: number; ry: number } & Paint);

const ink = '#3B2A20';
/** Eyes follow the hair: dark brown for dark hair, grey-blue for ash, amber for ginger. */
export const irisColors: Record<AvatarStyle['hair_color'], string> = {
  black: '#3E2F2A', brown: '#5E3B2B', chestnut: '#7E4A2E', ash: '#56707C', ginger: '#A9652A',
};
const white = '#FFFDF8';

/** `hex` moved toward black (negative) or white (positive) by `amount` (0..1). */
export function shade(hex: string, amount: number) {
  const value = parseInt(hex.slice(1), 16);
  const target = amount < 0 ? 0 : 255;
  const mix = (channel: number) => Math.round(channel + (target - channel) * Math.abs(amount));
  const [r, g, b] = [(value >> 16) & 255, (value >> 8) & 255, value & 255].map(mix);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1).toUpperCase()}`;
}

const path = (d: string, paint: Paint): AvatarShape => ({ tag: 'path', d, ...paint });
const circle = (cx: number, cy: number, r: number, paint: Paint): AvatarShape => ({ tag: 'circle', cx, cy, r, ...paint });
const ellipse = (cx: number, cy: number, rx: number, ry: number, paint: Paint): AvatarShape => ({ tag: 'ellipse', cx, cy, rx, ry, ...paint });

// Hair behind the head, then the bangs and locks in front of the face.
const backHair: Record<AvatarStyle['hair'], string> = {
  short: 'M9.2 22.5 C8.4 11 13.4 6.4 20 6.4 C26.6 6.4 31.6 11 30.8 22.5 C30.2 24.2 29 24.2 28.6 22.5 L11.4 22.5 C11 24.2 9.8 24.2 9.2 22.5Z',
  long: 'M8.4 21 C7.8 10.4 13 6.2 20 6.2 C27 6.2 32.2 10.4 31.6 21 L33 37.5 C30.4 39 27.8 38.6 26.6 37 L26.8 23 L13.2 23 L13.4 37 C12.2 38.6 9.6 39 7 37.5Z',
  bun: 'M9.2 22 C8.4 11 13.4 6.6 20 6.6 C26.6 6.6 31.6 11 30.8 22 C30.2 23.6 29 23.6 28.6 22 L11.4 22 C11 23.6 9.8 23.6 9.2 22Z',
  spiky: 'M9 22 L7.4 15.4 L10.4 13.6 L8.6 9.2 L13 9.4 L13.2 4.6 L17.2 7 L20 2.8 L22.8 7 L26.8 4.6 L27 9.4 L31.4 9.2 L29.6 13.6 L32.6 15.4 L31 22Z',
  bob: 'M8.8 26 C7.6 11 13 6.6 20 6.6 C27 6.6 32.4 11 31.2 26 C29.4 27.6 27.6 27.4 27 25.8 L27 21 L13 21 L13 25.8 C12.4 27.4 10.6 27.6 8.8 26Z',
};
const frontHair: Record<AvatarStyle['hair'], string> = {
  // Soft pointed bangs across the forehead.
  short: 'M10.2 20 C9.8 12.2 14 8.2 20 8.2 C26 8.2 30.2 12.2 29.8 20 Q29.2 16.6 27.8 15.2 Q27.2 17.2 26 17.6 Q25.4 14.8 23.8 13.8 Q23.4 16.6 21.8 17.4 Q21 14.6 19.4 14 Q18.8 16.8 17 17.4 Q16.6 14.8 15.2 14.2 Q14.6 16.6 13 17.4 Q12.6 15.6 12 15.2 Q11 17 10.2 20Z',
  // Bangs parted to the side, with long locks down past the shoulders.
  long: 'M10 22 C9.4 12 13.8 8 20 8 C26.2 8 30.6 12 30 22 Q29.4 17 27.6 15 Q26.2 17.6 24 17.8 Q25 15.6 24.6 13.4 Q21.6 16.8 17.2 17.4 Q18.8 15.6 19 13.6 Q15.6 16.8 12.4 17.2 Q11 18.6 10 22Z M10 18.6 C9.2 26 10.4 31.6 9 38 L12.8 37.4 C12.2 31 12.8 25.4 13.4 19.4Z M30 18.6 C30.8 26 29.6 31.6 31 38 L27.2 37.4 C27.8 31 27.2 25.4 26.6 19.4Z',
  // Side-swept bangs under a top knot.
  bun: 'M10.2 20 C9.8 12.2 14 8.4 20 8.4 C26 8.4 30.2 12.2 29.8 20 Q29.4 16.4 28 14.6 Q26.4 17.2 23.8 17.4 Q25 15.4 24.8 13 Q21.4 16.6 16.6 17.2 Q18.6 15.2 18.8 13 Q15.4 16.4 12 16.8 Q10.8 18 10.2 20Z',
  // Big pointed spikes.
  spiky: 'M10 20.5 C9.6 12 14 8 20 8 C26 8 30.4 12 30 20.5 L28.6 15 L27.4 18 L25.6 13.4 L23.8 17.4 L21.6 12.8 L19.4 17.4 L17.2 13 L15.6 17.6 L13.8 13.6 L12.6 17.8 L11.2 15.4Z',
  // Straight blunt bangs and locks to the chin.
  bob: 'M10.2 21 C9.8 12 14 8.2 20 8.2 C26 8.2 30.2 12 29.8 21 L28.6 16.4 C25.2 17 14.8 17 11.4 16.4Z M10.2 17 C9.6 22 10.4 25.6 11.6 27.6 L13.6 27 C12.8 23.6 12.8 20.4 13.2 17Z M29.8 17 C30.4 22 29.6 25.6 28.4 27.6 L26.4 27 C27.2 23.6 27.2 20.4 26.8 17Z',
};
// The shine on the hair, a curve along the top left of the head.
const shine: Record<AvatarStyle['hair'], string> = {
  short: 'M13.2 12.2 Q15.6 9.8 19 9.6',
  long: 'M13 12 Q15.4 9.6 18.8 9.4',
  bun: 'M13.2 12.2 Q15.6 9.8 19 9.6 M18 2.6 Q19.4 1.8 21 2.2',
  spiky: 'M13.4 12 Q15.6 9.8 18.6 9.6',
  bob: 'M13 12.2 Q15.4 9.8 18.8 9.6',
};

function eye(cx: number, outer: -1 | 1, iris: string): AvatarShape[] {
  const top = 21.2;
  return [
    // A tall iris, darker under the lashes and glowing below, with two shines.
    ellipse(cx, top + 0.4, 2.2, 2.9, { fill: iris }),
    ellipse(cx, top - 0.7, 2.1, 1.5, { fill: shade(iris, -0.45), opacity: 0.7 }),
    ellipse(cx, top + 1.9, 1.3, 0.9, { fill: shade(iris, 0.5), opacity: 0.6 }),
    ellipse(cx, top + 0.3, 0.9, 1.3, { fill: shade(iris, -0.6) }),
    circle(cx - 0.8, top - 0.9, 0.9, { fill: white }),
    circle(cx + 0.8, top + 1.6, 0.45, { fill: white }),
    // The upper lash line, thicker at the outer corner, with a small flick.
    path(`M${cx - 2.6} ${top - 1.5} Q${cx} ${top - 3.7} ${cx + 2.6} ${top - 1.5}`, { stroke: ink, strokeWidth: 1.2 }),
    path(`M${cx + 2.4 * outer} ${top - 1.8} L${cx + 3.3 * outer} ${top - 2.6}`, { stroke: ink, strokeWidth: 0.8 }),
  ];
}

function accessory(kind: AvatarStyle['accessory'], outfit: string): AvatarShape[] {
  if (kind === 'ribbon') return [
    path('M26.4 9 Q29.6 4.6 32 7 Q32.6 10.2 26.4 9Z M26.4 9 Q23.4 4.2 21 6.4 Q20.2 9.8 26.4 9Z', { fill: '#E9798C' }),
    path('M25.8 9.4 L24.6 13 L26.2 12.2Z M27 9.4 L28.6 12.6 L27.2 12.4Z', { fill: '#D55E73' }),
    circle(26.4, 9, 1.3, { fill: '#D55E73' }),
  ];
  if (kind === 'glasses') return [
    circle(15.6, 21.6, 3.3, { fill: white, opacity: 0.2 }),
    circle(24.4, 21.6, 3.3, { fill: white, opacity: 0.2 }),
    circle(15.6, 21.6, 3.3, { stroke: '#6B4232', strokeWidth: 0.8 }),
    circle(24.4, 21.6, 3.3, { stroke: '#6B4232', strokeWidth: 0.8 }),
    path('M18.9 21.2 Q20 20.4 21.1 21.2', { stroke: '#6B4232', strokeWidth: 0.8 }),
  ];
  if (kind === 'cap') return [
    path('M9.4 16.6 C9.2 8.6 14 5.6 20 5.6 C26 5.6 30.8 8.6 30.6 16.6 Q20 13.8 9.4 16.6Z', { fill: outfit }),
    path('M17.6 15.4 Q27.4 12.8 35 16.8 Q27.4 16 18.2 17.6Z', { fill: shade(outfit, -0.25) }),
    path('M20 5.8 L20 14.6', { stroke: shade(outfit, -0.2), strokeWidth: 0.6 }),
    circle(20, 5.8, 1.1, { fill: shade(outfit, -0.25) }),
  ];
  if (kind === 'flower') return [
    ...[[11.6, 9.4], [14.2, 10.4], [13.6, 13.2], [10.8, 13.4], [9.8, 10.8]].map(([x, y]) => circle(x, y, 1.8, { fill: '#F2A07E' })),
    circle(12, 11.4, 1.3, { fill: '#F3C25A' }),
  ];
  return [];
}

/** The shapes of a character, back to front. */
export function avatarShapes(style: AvatarStyle, color: AvatarPalette): AvatarShape[] {
  const hairShade = shade(color.hair, -0.25);
  const skinShade = shade(color.skin, -0.12);
  const long = style.hair === 'long';
  return [
    // The top knot is its own circle: in one path its opposite winding would cut a gap where it meets the head.
    ...(style.hair === 'bun' ? [circle(20, 5.2, 4.6, { fill: hairShade })] : []),
    path(backHair[style.hair], { fill: hairShade }),
    // Body with a white sailor collar and a small tie.
    path('M5.6 42 C5.6 35 11 32.2 20 32.2 C29 32.2 34.4 35 34.4 42Z', { fill: color.outfit }),
    path('M14.4 32.8 L20 37.6 L25.6 32.8 C23.6 32.2 16.4 32.2 14.4 32.8Z', { fill: white }),
    path('M18.8 35.4 L20 38.6 L21.2 35.4 L20 36.4Z', { fill: shade(color.outfit, -0.25) }),
    path('M17.6 27.6 L22.4 27.6 L22.4 32.4 Q20 34 17.6 32.4Z', { fill: color.skin }),
    path('M17.6 28.6 Q20 30.6 22.4 28.6 L22.4 30 Q20 31.6 17.6 30Z', { fill: skinShade }),
    ...(long ? [] : [ellipse(10.4, 21, 1.4, 2, { fill: color.skin }), ellipse(29.6, 21, 1.4, 2, { fill: color.skin })]),
    // A round face with soft cheeks and a small chin.
    path('M10.6 18.4 C10.6 25 14 29.4 20 30 C26 29.4 29.4 25 29.4 18.4 C29.4 11.8 25.4 8.6 20 8.6 C14.6 8.6 10.6 11.8 10.6 18.4Z', { fill: color.skin }),
    path('M16.2 17.6 Q17.2 17 18 17.4 M22 17.4 Q22.8 17 23.8 17.6', { stroke: shade(color.hair, -0.1), strokeWidth: 0.6 }),
    ...eye(15.6, -1, color.iris),
    ...eye(24.4, 1, color.iris),
    ellipse(13, 24.6, 1.9, 1.1, { fill: '#F2959A', opacity: 0.45 }),
    ellipse(27, 24.6, 1.9, 1.1, { fill: '#F2959A', opacity: 0.45 }),
    path('M19.7 24.2 L20.2 24.6', { stroke: skinShade, strokeWidth: 0.6 }),
    path('M18.6 26 Q20 27.8 21.4 26Z', { fill: '#B4545E' }),
    path('M19.2 26.9 Q20 27.4 20.8 26.9 Q20 27.6 19.2 26.9Z', { fill: '#E98A8F' }),
    path(frontHair[style.hair], { fill: color.hair }),
    path(shine[style.hair], { stroke: shade(color.hair, 0.4), strokeWidth: 0.9, opacity: 0.7 }),
    ...(style.hair === 'bun' ? [path('M17.4 8.2 Q20 7.4 22.6 8.2 L22.4 9.5 Q20 8.9 17.6 9.5Z', { fill: shade(color.outfit, 0.15) })] : []),
    ...accessory(style.accessory, color.outfit),
  ];
}
