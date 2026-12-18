import type { ReactNode } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';
import type { StickerId } from './stickerCatalog';

// S21-C: the sticker drawings on a 48×48 grid. A locked sticker is the same shape in two flat sand tones, so the
// family can see what is coming without the colors.
type Paint = (color: string) => string;
const ink = '#3B2A20';
const wood = '#8A5A3B';
const lightWood = '#A9714B';
const terracotta = '#C8643B';
const sage = '#7A9A7E';
const mustard = '#D9A441';
const sky = '#7FA8BF';
const plum = '#9B6B8F';
const cream = '#FFFDF8';

const drawings: Record<StickerId, (p: Paint) => ReactNode> = {
  plant: (p) => <G>
    <Ellipse cx={18} cy={18} rx={6} ry={10} fill={p(sage)} transform="rotate(-25 18 18)" />
    <Ellipse cx={30} cy={18} rx={6} ry={10} fill={p(sage)} transform="rotate(25 30 18)" />
    <Ellipse cx={24} cy={14} rx={5} ry={11} fill={p('#5E8A62')} />
    <Path d="M14 28 H34 L31 43 H17Z" fill={p(terracotta)} />
    <Rect x={12} y={26} width={24} height={5} rx={2} fill={p('#B5652F')} />
  </G>,
  frame: (p) => <G>
    <Rect x={8} y={9} width={32} height={30} rx={3} fill={p(wood)} />
    <Rect x={12} y={13} width={24} height={22} fill={p('#F6E6BF')} />
    <Path d="M12 35 L20 24 L26 31 L30 27 L36 35Z" fill={p(sage)} />
    <Circle cx={30} cy={19} r={3} fill={p(mustard)} />
  </G>,
  lamp: (p) => <G>
    <Path d="M15 20 L19 6 H29 L33 20Z" fill={p(mustard)} />
    <Rect x={23} y={20} width={2.5} height={19} fill={p(ink)} />
    <Ellipse cx={24} cy={41} rx={9} ry={3} fill={p(wood)} />
  </G>,
  sofa: (p) => <G>
    <Rect x={9} y={14} width={30} height={16} rx={5} fill={p(terracotta)} />
    <Rect x={5} y={22} width={38} height={12} rx={4} fill={p('#B5652F')} />
    <Rect x={12} y={24} width={11} height={6} rx={2} fill={p('#E08A63')} />
    <Rect x={25} y={24} width={11} height={6} rx={2} fill={p('#E08A63')} />
    <Rect x={8} y={34} width={3} height={5} fill={p(wood)} />
    <Rect x={37} y={34} width={3} height={5} fill={p(wood)} />
  </G>,
  bookshelf: (p) => <G>
    <Rect x={10} y={5} width={28} height={38} rx={2} fill={p(wood)} />
    <Rect x={13} y={8} width={22} height={9} fill={p('#5C3A26')} />
    <Rect x={13} y={20} width={22} height={9} fill={p('#5C3A26')} />
    <Rect x={13} y={32} width={22} height={8} fill={p('#5C3A26')} />
    <Rect x={14} y={9} width={4} height={8} fill={p(sage)} />
    <Rect x={19} y={10} width={3} height={7} fill={p(mustard)} />
    <Rect x={23} y={9} width={4} height={8} fill={p(sky)} />
    <Rect x={15} y={21} width={3} height={8} fill={p(plum)} />
    <Rect x={19} y={22} width={5} height={7} fill={p(terracotta)} />
    <Rect x={28} y={33} width={5} height={7} fill={p(sage)} />
  </G>,
  cat: (p) => <G>
    <Path d="M34 38 Q44 36 40 26" stroke={p('#D98B4E')} strokeWidth={3} fill="none" strokeLinecap="round" />
    <Ellipse cx={25} cy={33} rx={11} ry={9} fill={p('#D98B4E')} />
    <Path d="M13 14 L15 5 L20 11Z M31 14 L29 5 L24 11Z" fill={p('#D98B4E')} />
    <Circle cx={22} cy={18} r={9} fill={p('#E3A066')} />
    <Circle cx={19} cy={17} r={1.3} fill={p(ink)} />
    <Circle cx={25} cy={17} r={1.3} fill={p(ink)} />
    <Path d="M20.5 21 Q22 22.5 23.5 21" stroke={p(ink)} strokeWidth={1} fill="none" />
  </G>,
  drawer: (p) => <G>
    <Rect x={9} y={9} width={30} height={31} rx={3} fill={p(lightWood)} />
    <Rect x={12} y={12} width={24} height={7} rx={1.5} fill={p('#C08A60')} />
    <Rect x={12} y={21} width={24} height={7} rx={1.5} fill={p('#C08A60')} />
    <Rect x={12} y={30} width={24} height={7} rx={1.5} fill={p('#C08A60')} />
    <Circle cx={24} cy={15.5} r={1.4} fill={p(ink)} />
    <Circle cx={24} cy={24.5} r={1.4} fill={p(ink)} />
    <Circle cx={24} cy={33.5} r={1.4} fill={p(ink)} />
    <Rect x={11} y={40} width={3} height={4} fill={p(wood)} />
    <Rect x={34} y={40} width={3} height={4} fill={p(wood)} />
  </G>,
  rug: (p) => <G>
    <Ellipse cx={24} cy={26} rx={20} ry={12} fill={p(plum)} />
    <Ellipse cx={24} cy={26} rx={15} ry={8} fill={p('#EBDCE6')} />
    <Ellipse cx={24} cy={26} rx={8} ry={4} fill={p(plum)} />
    <Path d="M4 26 H1 M47 26 H44" stroke={p(plum)} strokeWidth={2} strokeLinecap="round" />
  </G>,
  clock: (p) => <G>
    <Circle cx={24} cy={24} r={17} fill={p(wood)} />
    <Circle cx={24} cy={24} r={13.5} fill={p(cream)} />
    <Path d="M24 24 V15 M24 24 L30 27" stroke={p(ink)} strokeWidth={2} strokeLinecap="round" />
    <Circle cx={24} cy={24} r={1.6} fill={p(terracotta)} />
  </G>,
  table: (p) => <G>
    <Path d="M22 18 Q20 10 24 7 Q28 10 26 18Z" fill={p(sky)} />
    <Rect x={6} y={18} width={36} height={6} rx={2} fill={p(lightWood)} />
    <Rect x={9} y={24} width={3.5} height={18} fill={p(wood)} />
    <Rect x={35.5} y={24} width={3.5} height={18} fill={p(wood)} />
  </G>,
  fireplace: (p) => <G>
    <Rect x={6} y={8} width={36} height={6} rx={1.5} fill={p(wood)} />
    <Rect x={9} y={14} width={30} height={28} fill={p('#B5652F')} />
    <Path d="M15 42 V28 Q15 22 24 22 Q33 22 33 28 V42Z" fill={p(ink)} />
    <Path d="M24 40 Q17 36 21 29 Q22 33 24 31 Q24 26 27 25 Q32 32 24 40Z" fill={p('#F0997A')} />
    <Path d="M24 40 Q21 37 23 34 Q24 36 25.5 35 Q27 38 24 40Z" fill={p('#F3C25A')} />
  </G>,
  tree: (p) => <G>
    <Path d="M24 6 L36 22 H12Z" fill={p('#5E8A62')} />
    <Path d="M24 14 L39 34 H9Z" fill={p('#4F7A54')} />
    <Rect x={21} y={34} width={6} height={8} fill={p(wood)} />
    <Circle cx={24} cy={6} r={2.6} fill={p(mustard)} />
    <Circle cx={19} cy={27} r={1.8} fill={p(terracotta)} />
    <Circle cx={29} cy={24} r={1.8} fill={p(sky)} />
    <Circle cx={27} cy={31} r={1.8} fill={p(mustard)} />
  </G>,
};

const lockedFill = '#E6D6C2';
const lockedInk = '#D4BFA6';
// Dark parts (ink, wood) keep a slightly darker sand so the shape stays readable.
const darkColors = new Set([ink, wood, '#5C3A26']);

/**
 * One sticker's picture. Decoration only: the name and status next to it are what is read. `fill` draws it at the size
 * of its parent (a sticker in the room) instead of `size`.
 */
export function StickerArt({ id, size = 56, locked = false, fill = false }: { id: StickerId; size?: number; locked?: boolean; fill?: boolean }) {
  const paint: Paint = (color) => (locked ? (darkColors.has(color) ? lockedInk : lockedFill) : color);
  const extent = fill ? '100%' : size;
  return <View accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden aria-hidden
    style={{ width: extent, height: extent }}>
    <Svg width={extent} height={extent} viewBox="0 0 48 48">{drawings[id](paint)}</Svg>
  </View>;
}
