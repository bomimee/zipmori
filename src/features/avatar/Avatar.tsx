import { View } from 'react-native';
import Svg, { Circle, ClipPath, Defs, G, Path, Rect } from 'react-native-svg';
import type { AvatarStyle } from './avatarOptions';
import { avatarColors } from './avatars';

const ink = '#3B2A20';
// Hair shapes on a 40×40 face; the bun adds a knot on top of the short cut.
const short = 'M10 20 Q10 9.5 20 9.5 Q30 9.5 30 20 Q27 14.5 20 15 Q13 14.5 10 20Z';
const hairPaths: Record<AvatarStyle['hair'], string> = {
  short,
  bun: `${short} M20 3.5 a4.5 4.5 0 1 0 0.01 0Z`,
  bob: 'M9.5 25 Q8 9 20 9 Q32 9 30.5 25 L28 25 Q28.5 15.5 20 15.5 Q11.5 15.5 12 25Z',
  long: 'M9 33 Q7 9 20 8.5 Q33 9 31 33 L28 33 Q29 16 20 15.5 Q11 16 12 33Z',
  spiky: 'M10 20 L11.5 10.5 L15 13 L17.5 7.5 L21 12 L24.5 8 L26.5 13 L30 20 Q26.5 15 20 15 Q13.5 15 10 20Z',
};
const petals: [number, number][] = [[26.5, 8.8], [28.6, 10.3], [27.8, 12.8], [25.2, 12.8], [24.4, 10.3]];

function Accessory({ kind, outfit }: { kind: AvatarStyle['accessory']; outfit: string }) {
  if (kind === 'ribbon') return <G><Path d="M25 10 L29.5 7 L29.5 13Z M25 10 L20.5 7 L20.5 13Z" fill="#E07A8B" /><Circle cx={25} cy={10} r={1.3} fill="#C85A6C" /></G>;
  if (kind === 'glasses') return <G stroke={ink} strokeWidth={1.1} fill="none"><Circle cx={16.5} cy={21} r={2.8} /><Circle cx={23.5} cy={21} r={2.8} /><Path d="M19.3 21 H20.7" /></G>;
  if (kind === 'cap') return <G><Path d="M9.5 17 Q10 8 20 8 Q30 8 30.5 17Z" fill={outfit} /><Path d="M20 17 H33 Q33 19.2 30 19.2 H20Z" fill={outfit} /><Circle cx={20} cy={8.4} r={1.2} fill={ink} opacity={0.35} /></G>;
  if (kind === 'flower') return <G>{petals.map(([x, y]) => <Circle key={`${x}-${y}`} cx={x} cy={y} r={1.8} fill="#F0997A" />)}<Circle cx={26.5} cy={10.9} r={1.2} fill="#F3C25A" /></G>;
  return null;
}

/**
 * S21-B: a member's character, drawn from their avatar style. With `label` it is announced as an image; without, it
 * is decoration next to a name that is read already.
 */
export function Avatar({ style, size = 40, label }: { style: AvatarStyle; size?: number; label?: string }) {
  const color = avatarColors(style);
  return <View accessible={!!label} accessibilityRole={label ? 'image' : undefined} accessibilityLabel={label}
    importantForAccessibility={label ? 'yes' : 'no-hide-descendants'} accessibilityElementsHidden={!label} aria-hidden={!label}
    style={{ width: size, height: size }}>
    {/* The size as a style too: on the web a Reusables button shrinks the SVGs inside it to 16px unless an inline size wins. */}
    <Svg width={size} height={size} style={{ width: size, height: size }} viewBox="0 0 40 40">
      <Defs><ClipPath id="zipmori-avatar-circle"><Circle cx={20} cy={20} r={20} /></ClipPath></Defs>
      <Circle cx={20} cy={20} r={20} fill={color.tint} />
      <G clipPath="url(#zipmori-avatar-circle)">
        <Path d="M5 42 Q5 31 20 31 Q35 31 35 42Z" fill={color.outfit} />
        <Rect x={17.5} y={27} width={5} height={5} fill={color.skin} />
        <Circle cx={20} cy={20.5} r={9.5} fill={color.skin} />
        <Path d={hairPaths[style.hair]} fill={color.hair} />
        <Circle cx={16.5} cy={21} r={1.3} fill={ink} />
        <Circle cx={23.5} cy={21} r={1.3} fill={ink} />
        <Circle cx={14.5} cy={24.2} r={1.6} fill="#E8A08A" opacity={0.6} />
        <Circle cx={25.5} cy={24.2} r={1.6} fill="#E8A08A" opacity={0.6} />
        <Path d="M17.5 25.2 Q20 27.2 22.5 25.2" stroke={ink} strokeWidth={1.2} fill="none" strokeLinecap="round" />
        <Accessory kind={style.accessory} outfit={color.outfit} />
      </G>
    </Svg>
  </View>;
}
