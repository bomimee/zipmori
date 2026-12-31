import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';
import { Emoji } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';
import { foodPicture, type FoodDrawing } from './foodPictures';
import type { FridgePlace } from './fridge';

/** As the pictures of the tab bar (S22-J): soft outlines and plain colors. */
const line = { stroke: colors.softText, strokeWidth: 1.4, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
const thin = { ...line, fill: 'none', strokeWidth: 1.1 };
const white = '#FFFDF8';
const cream = '#FFF3DC';
const [deep, green, light, pale] = ['#4F8A4C', '#7FB069', '#A9CF8C', '#CFE3A6'];
const [honey, tan, brown] = ['#F2C14E', '#DDB57A', '#B98258'];

/** A line as thick as a stem or a sausage, with the outline of the others. */
const Thick = ({ d, color, width }: { d: string; color: string; width: number }) => <>
  <Path d={d} fill="none" {...line} strokeWidth={width + 2.6} />
  <Path d={d} fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
</>;
/** Leaves that stand on a root. */
const Top = ({ color = green }: { color?: string }) => <>
  <Path d="M15 11 C9.5 10.5 6.5 6.5 7 2.5 C12 3 15 6.5 15 11 Z" fill={color} {...line} />
  <Path d="M17 11 C22.5 10.5 25.5 6.5 25 2.5 C20 3 17 6.5 17 11 Z" fill={color} {...line} />
</>;
const Block = ({ top, left, right }: { top: string; left: string; right: string }) => <>
  <Path d="M16 6 L29 11.5 L16 17.5 L3 11.5 Z" fill={top} {...line} />
  <Path d="M3 11.5 V21 L16 27.5 V17.5 Z" fill={left} {...line} />
  <Path d="M29 11.5 V21 L16 27.5 V17.5 Z" fill={right} {...line} />
</>;
const Jar = ({ color, lid }: { color: string; lid: string }) => <>
  <Path d="M8 10 H24 C26 12 26.5 14 26.5 16 V25 C26.5 27.5 25 29 22.5 29 H9.5 C7 29 5.5 27.5 5.5 25 V16 C5.5 14 6 12 8 10 Z" fill={color} {...line} />
  <Rect x={6.5} y={4} width={19} height={6} rx={1.8} fill={lid} {...line} />
  <Rect x={9.5} y={16} width={13} height={8} rx={1.5} fill={cream} {...line} />
</>;
const Bottle = ({ color, cap }: { color: string; cap: string }) => <>
  <Path d="M13 8 H19 V11.5 C22.5 13 23.5 15 23.5 18 V26.5 C23.5 28.5 22.5 29.5 20.5 29.5 H11.5 C9.5 29.5 8.5 28.5 8.5 26.5 V18 C8.5 15 9.5 13 13 11.5 Z" fill={color} {...line} />
  <Rect x={12.2} y={2.5} width={7.6} height={5.5} rx={1.4} fill={cap} {...line} />
  <Rect x={8.5} y={18.5} width={15} height={6.5} fill={cream} {...line} />
</>;

function Drawing({ name }: { name: FoodDrawing }) {
  switch (name) {
    case 'spinach': return <G>
      <Thick d="M16 26 C13 22 11 19 9.5 16 M16 26 C19 22 21 19 22.5 16 M16 26 V13" color={light} width={1.6} />
      <Path d="M10.5 18.5 C3.5 18.5 1 11 5 5.5 C10.5 7 13.5 13 10.5 18.5 Z" fill={deep} {...line} />
      <Path d="M21.5 18.5 C28.5 18.5 31 11 27 5.5 C21.5 7 18.5 13 21.5 18.5 Z" fill={deep} {...line} />
      <Path d="M16 17 C9.5 13.5 10.5 5.5 16 2 C21.5 5.5 22.5 13.5 16 17 Z" fill={green} {...line} />
      <Path d="M16 6 V14" {...thin} />
      <Path d="M13.2 25 H18.8 L16 30.5 Z" fill="#E58C9A" {...line} />
    </G>;
    case 'scallion': return <G transform="rotate(20 16 16)">
      <Path d="M14 17 C12 11 9.5 7 6.5 3.5 C11 4 14 7.5 16 13 Z" fill={green} {...line} />
      <Path d="M18 17 C20 11 22.5 7 25.5 3.5 C21 4 18 7.5 16 13 Z" fill={green} {...line} />
      <Path d="M13.4 18 L14 1.8 H18 L18.6 18 Z" fill={light} {...line} />
      <Path d="M13.2 17 H18.8 V26 C18.8 28.8 13.2 28.8 13.2 26 Z" fill={white} {...line} />
      <Path d="M14.4 28.4 L13.6 31 M16 28.6 V31.2 M17.6 28.4 L18.4 31" {...thin} />
    </G>;
    case 'radish': return <G>
      <Top />
      <Path d="M8 15 C8 10.5 11.5 9.5 16 9.5 C20.5 9.5 24 10.5 24 15 V21 C24 27 19.5 30 16 30 C12.5 30 8 27 8 21 Z" fill={white} {...line} />
      <Path d="M8 15 C8 10.5 11.5 9.5 16 9.5 C20.5 9.5 24 10.5 24 15 C21 17.5 11 17.5 8 15 Z" fill={pale} {...line} />
      <Path d="M11 21.5 H14 M18 24.5 H21" {...thin} />
    </G>;
    case 'napa': return <G>
      <Path d="M16 2 C22.5 2 27 8 26 16.5 C25.2 24 21.5 30 16 30 C10.5 30 6.8 24 6 16.5 C5 8 9.5 2 16 2 Z" fill={light} {...line} />
      <Path d="M11 9 C9.5 14 10 23 12 28.6 M21 9 C22.5 14 22 23 20 28.6" {...thin} />
      <Path d="M16 9.5 C20 14 21 22 19.5 29 C17.5 30.2 14.5 30.2 12.5 29 C11 22 12 14 16 9.5 Z" fill={white} {...line} />
      <Path d="M16 15 V28" {...thin} />
    </G>;
    case 'cabbage': return <G>
      <Circle cx={16} cy={16.5} r={13} fill={light} {...line} />
      <Path d="M16 3.5 C9 9 8 20 12 28.8 C6 27 3 22 3 16.5 C3 9.5 8.5 3.5 16 3.5 Z" fill={green} {...line} />
      <Path d="M16 3.5 C22 8 24.5 18 21 28.4 M16 3.5 C17 10 17 20 16 29.5 M17 14 L21.5 10.5 M16.8 21 L22.4 17" {...thin} />
    </G>;
    case 'sprouts': return <G>
      <Thick d="M8.5 9 C9 16 13 20 9.5 28.5 M23.5 9 C23 16 19 20 22.5 28.5 M16 8 C17.5 15 14.5 21 16 29" color={white} width={2} />
      <Ellipse cx={8} cy={7.5} rx={4.6} ry={3.4} fill={honey} {...line} />
      <Ellipse cx={24} cy={7.5} rx={4.6} ry={3.4} fill={honey} {...line} />
      <Ellipse cx={16} cy={5.5} rx={4.6} ry={3.4} fill={honey} {...line} />
      <Path d="M8 4.4 V10.4 M24 4.4 V10.4 M16 2.4 V8.4" {...thin} />
    </G>;
    case 'zucchini': return <G transform="rotate(-40 16 16)">
      <Rect x={26} y={13.8} width={4.6} height={4.6} rx={1} fill={deep} {...line} />
      <Rect x={1.5} y={10} width={25.5} height={12} rx={6} fill={light} {...line} />
      <Path d="M6 14 H12 M15 13.4 H23 M7 18.4 H15 M18.5 18 H23.5" {...thin} stroke={deep} />
    </G>;
    case 'chives': return <G>
      <Path d="M12 30 C11 20 8 10 4.5 4.5 M20 30 C21 20 24 10 27.5 4.5 M16 30 V2.5" fill="none" stroke={deep} strokeWidth={2.4} strokeLinecap="round" />
      <Path d="M14 30 C13.4 19 12 9 10 3 M18 30 C18.6 19 20 9 22 3" fill="none" stroke={green} strokeWidth={2.4} strokeLinecap="round" />
      <Rect x={9.5} y={19.5} width={13} height={4.6} rx={1.6} fill={tan} {...line} />
    </G>;
    case 'perilla': return <G>
      <Path d="M16 24 V31" {...line} strokeWidth={2.2} />
      <Path d="M16 2 L18.4 5 L21.6 5.4 L22.8 8.6 L26 10.4 L25.8 13.8 L28 16.6 L25.8 19.4 L25 22.6 L21.4 23.4 L18.8 26 L16 25 L13.2 26 L10.6 23.4 L7 22.6 L6.2 19.4 L4 16.6 L6.2 13.8 L6 10.4 L9.2 8.6 L10.4 5.4 L13.6 5 Z" fill={green} {...line} />
      <Path d="M16 6 V24 M16 12 L11.5 9.5 M16 12 L20.5 9.5 M16 18 L9.5 14.6 M16 18 L22.5 14.6 M16 23 L10.6 20 M16 23 L21.4 20" {...thin} />
    </G>;
    case 'pumpkin': return <G>
      <Path d="M14 9 L13 3.5 H18 L18 9 Z" fill={tan} {...line} />
      <Ellipse cx={16} cy={18.5} rx={13.5} ry={10.5} fill={deep} {...line} />
      <Path d="M16 8 C10 12 10 25 16 29 C22 25 22 12 16 8 Z" fill={green} {...line} />
      <Path d="M9 10.2 C4.5 14 4.5 23 9 26.8 M23 10.2 C27.5 14 27.5 23 23 26.8" {...thin} />
    </G>;
    case 'mushroom': return <G>
      <Path d="M12 16 H20 L21 26.5 C21 30 11 30 11 26.5 Z" fill={cream} {...line} />
      <Path d="M2.5 16.5 C2.5 8 8.5 3 16 3 C23.5 3 29.5 8 29.5 16.5 C29.5 19.8 2.5 19.8 2.5 16.5 Z" fill={brown} {...line} />
      <Path d="M7.5 12 C8.5 9 11 7 13.5 6.4" fill="none" stroke={tan} strokeWidth={2} strokeLinecap="round" />
    </G>;
    case 'ginger': return <G>
      <Path d="M5.5 21 C2.5 17 5.5 12.5 9.5 13.5 C9 8.5 12.5 5 15.5 7.5 C17.5 9 17.2 11.5 17 13 C20 9 26 8.5 28 12.5 C30 16.5 27 20 23 20 C24.5 24.5 20.5 28 17 26 C14.8 24.8 14.4 23.2 14.4 22.4 C11.5 25 7.5 24.5 5.5 21 Z" fill={tan} {...line} />
      <Path d="M9 16.5 C10 17.5 10.5 19 10.2 20.5 M20.5 13.5 C21.5 14.5 22 16 21.6 17.2 M13 11 C14 11.4 15 11.4 16 11" {...thin} />
    </G>;
    case 'pea': return <G transform="rotate(-30 16 16)">
      <Path d="M1.5 16 C8 7.5 24 7.5 30.5 16 C24 24.5 8 24.5 1.5 16 Z" fill={green} {...line} />
      <Circle cx={9.5} cy={16} r={3} fill={pale} {...line} />
      <Circle cx={16} cy={16} r={3.4} fill={pale} {...line} />
      <Circle cx={22.5} cy={16} r={3} fill={pale} {...line} />
    </G>;
    case 'beet': return <G>
      <Top />
      <Path d="M16 10 C23.5 10 26.5 14.5 26 18.5 C25.5 23.5 20 26 16.6 31 C16 31 16 31 15.4 31 C12 26 6.5 23.5 6 18.5 C5.5 14.5 8.5 10 16 10 Z" fill="#B0405A" {...line} />
      <Path d="M10 17 C10.5 15 12 13.8 14 13.4" fill="none" stroke="#E08A9A" strokeWidth={1.8} strokeLinecap="round" />
    </G>;
    case 'root': return <G transform="rotate(-42 16 16)">
      <Path d="M-2 16 C6 12.6 16 11 26 11 C32.5 11 32.5 20.5 26 20.5 C16 20.5 6 19 -2 16 Z" fill={brown} {...line} />
      <Path d="M9 14.6 V16.6 M15 16.5 V18.6 M20 13 V15.4 M25 16.4 V18.6" {...thin} />
    </G>;
    case 'lotus': return <G>
      <Circle cx={16} cy={16} r={13} fill={cream} {...line} />
      {[0, 60, 120, 180, 240, 300].map((turn) => <Ellipse key={turn} cx={16} cy={8.6} rx={2.4} ry={3} fill={tan} {...line} strokeWidth={1.1} transform={`rotate(${turn} 16 16)`} />)}
      <Circle cx={16} cy={16} r={1.8} fill={tan} {...line} strokeWidth={1.1} />
    </G>;
    case 'asparagus': return <G>
      {[[-14, deep], [14, deep], [0, green]].map(([turn, color]) => <G key={turn} transform={`rotate(${turn} 16 31)`}>
        <Path d="M13.6 30 V11 C13.6 7 14.6 4 16 2 C17.4 4 18.4 7 18.4 11 V30 Z" fill={String(color)} {...line} />
        <Path d="M13.8 10 L16 7.4 L18.2 10 M14 18.4 L16 16.4 L18 18.4" {...thin} />
      </G>)}
    </G>;
    case 'celery': return <G>
      <Path d="M7 9 C3.5 7 4.5 2.5 8.5 3.5 C10 0.8 14 1.2 14.5 4 C16.5 1 20.5 1.4 21 4 C25 2 28 5.5 25 9 C22 12.5 10 12.5 7 9 Z" fill={green} {...line} />
      <Path d="M9 10 L11 30 H21 L23 10 C20 12 12 12 9 10 Z" fill={pale} {...line} />
      <Path d="M13.4 12 L14.2 30 M18.6 12 L17.8 30" {...thin} />
    </G>;
    case 'pear': return <G>
      <Path d="M16 7 C16 5 17 3 19 2" {...line} fill="none" strokeWidth={2.2} />
      <Path d="M16 6.5 C24 4.5 29 10.5 29 17.5 C29 24.5 23.5 29.5 16 29.5 C8.5 29.5 3 24.5 3 17.5 C3 10.5 8 4.5 16 6.5 Z" fill="#DDAE5E" {...line} />
      <Path d="M9 13 H9.1 M13 20 H13.1 M20 12.5 H20.1 M23.5 19 H23.6 M18 25 H18.1 M8.5 21.5 H8.6" stroke={cream} strokeWidth={1.8} strokeLinecap="round" />
    </G>;
    case 'persimmon': return <G>
      <Path d="M16 8 C25 5.5 30 11.5 29.5 18 C29 25.5 23 29.5 16 29.5 C9 29.5 3 25.5 2.5 18 C2 11.5 7 5.5 16 8 Z" fill="#EE8A3A" {...line} />
      <Path d="M16 10.5 C12.5 13.5 9 12.5 7.5 9 C10.5 7.5 13.5 7.4 16 8.4 C18.5 7.4 21.5 7.5 24.5 9 C23 12.5 19.5 13.5 16 10.5 Z" fill={deep} {...line} />
      <Path d="M16 9 V4" {...line} strokeWidth={2.2} />
    </G>;
    case 'chamoe': return <G transform="rotate(-35 16 16)">
      <Ellipse cx={16} cy={16} rx={14} ry={9.6} fill={honey} {...line} />
      <Path d="M3 14.4 C9 10.4 23 10.4 29 14.4 M2.6 17.4 C9 17 23 17 29.4 17.4 M5.4 21 C11 23.4 21 23.4 26.6 21" fill="none" stroke={white} strokeWidth={1.9} strokeLinecap="round" />
      <Ellipse cx={16} cy={16} rx={14} ry={9.6} fill="none" {...line} />
    </G>;
    case 'pomegranate': return <G>
      <Path d="M12 8 L10.5 2.5 L14 4.6 L16 2 L18 4.6 L21.5 2.5 L20 8 Z" fill="#D9503A" {...line} />
      <Circle cx={16} cy={18.5} r={11.5} fill="#C93B3B" {...line} />
      <Path d="M10 16 C10.6 13.6 12 12 14 11.4" fill="none" stroke="#F0A090" strokeWidth={2} strokeLinecap="round" />
    </G>;
    case 'fig': return <G>
      <Path d="M16 2.5 C17.5 8 28 12.5 27 21 C26.3 27 21.5 29.5 16 29.5 C10.5 29.5 5.7 27 5 21 C4 12.5 14.5 8 16 2.5 Z" fill="#8A4A55" {...line} />
      <Path d="M16 8 C13 13 10.5 18 11 25 M16 8 C19 13 21.5 18 21 25" {...thin} stroke="#C98A92" />
    </G>;
    case 'kimchi': return <G>
      <Path d="M4.5 16 C4 9.5 9 8 11 10.4 C12 5.4 17.5 5 19 8.8 C23 6.4 28.5 9.5 27.5 16 Z" fill="#D9502F" {...line} />
      <Path d="M9 15 C9.6 12.8 10.6 12 12 11.6 M15.4 15 C15 11.6 16 9.6 17.4 8.8 M22 15 C22 12.6 23 11.6 24.4 11.2" fill="none" stroke={cream} strokeWidth={1.9} strokeLinecap="round" />
      <Path d="M3 15.5 H29 C29 24 24 29 16 29 C8 29 3 24 3 15.5 Z" fill={white} {...line} />
      <Path d="M4.4 20 H27.6" fill="none" stroke="#9DBB95" strokeWidth={2} />
    </G>;
    case 'tofu': return <Block top={white} left="#F3E4C6" right={cream} />;
    case 'friedTofu': return <Block top="#EBBE6E" left="#C98F45" right="#DBA658" />;
    case 'jelly': return <Block top="#B08A6A" left="#80604A" right="#977358" />;
    case 'yogurt': return <G>
      <Path d="M7.5 11 H24.5 L22.5 29 H9.5 Z" fill={white} {...line} />
      <Path d="M8.2 16.5 H23.8 L23.2 23.5 H8.9 Z" fill="#F2A3AE" {...line} />
      <Rect x={5.5} y={6} width={21} height={5} rx={1.8} fill="#9DBB95" {...line} />
    </G>;
    case 'sausage': return <G>
      <Thick d="M6 10 C7 19 14 26 25 26" color="#C9573B" width={7} />
      <Path d="M9 12.5 C10.5 17 14 20.8 18.5 22.6" fill="none" stroke="#EBA088" strokeWidth={1.7} strokeLinecap="round" />
      <Path d="M5.6 5 L4 2.6 M5.6 5 L8 3 M30 26.4 L31.6 24.4 M30 26.4 L31.4 28.6" {...line} />
    </G>;
    case 'ham': return <G>
      <Path d="M3 17 C3 9 10 4.5 18 5 C25.5 5.5 30 10 29 17 C28 24.5 21.5 28 14.5 27.5 C7.5 27 3 23.5 3 17 Z" fill={cream} {...line} />
      <Path d="M6 17 C6 11 11.5 7.6 18 8 C23.5 8.4 27 11.6 26.2 17 C25.4 22.4 20.4 25 14.8 24.6 C9.4 24.2 6 21.6 6 17 Z" fill="#F09A92" />
      <Path d="M12 14 C14 12.4 16 12.8 17 14 M17 20 C19 21 21 20 22 18" fill="none" stroke={cream} strokeWidth={1.8} strokeLinecap="round" />
    </G>;
    case 'crabstick': return <G transform="translate(16 16) rotate(-35) scale(0.86) translate(-16 -16)">
      {[7.5, 17].map((y) => <G key={y}>
        <Rect x={2} y={y} width={28} height={8} rx={2} fill={white} {...line} />
        <Path d={`M4 ${y} H28 C29.4 ${y} 30 ${y + 0.8} 30 ${y + 2} V${y + 3.6} H2 V${y + 2} C2 ${y + 0.8} 2.6 ${y} 4 ${y} Z`} fill="#E0513F" {...line} />
      </G>)}
    </G>;
    case 'ricecake': return <G transform="translate(16 16) rotate(-30) scale(0.86) translate(-16 -16)">
      {[3.5, 12, 20.5].map((y, at) => <G key={y}>
        <Rect x={at === 1 ? 1 : 3.5} y={y} width={26} height={7.6} rx={3.6} fill={white} {...line} />
        <Ellipse cx={(at === 1 ? 1 : 3.5) + 23.4} cy={y + 3.8} rx={2} ry={2.5} fill={cream} {...line} strokeWidth={1.1} />
      </G>)}
    </G>;
    case 'laver': return <G>
      <Rect x={9} y={3.5} width={19} height={19} rx={1.4} fill="#5B6B54" {...line} transform="rotate(8 18 13)" />
      <Rect x={4} y={8.5} width={19.5} height={19.5} rx={1.4} fill="#33443A" {...line} />
      <Path d="M8 13 H13 M16 17.5 H20 M8 22.5 H14" fill="none" stroke="#7D9278" strokeWidth={1.4} strokeLinecap="round" />
    </G>;
    case 'seaweed': return <G>
      <Thick d="M8 29 C3.5 23 12.5 18.5 8 12 C6 9 7 5.5 9 3.5" color="#3F6B4E" width={3.4} />
      <Thick d="M24 29 C28.5 23 19.5 18.5 24 12 C26 9 25 5.5 23 3.5" color="#3F6B4E" width={3.4} />
      <Thick d="M16 29 C11.5 22 20.5 17 16 10 C14.6 7.6 15 4.6 16 2.8" color="#5C8F66" width={3.4} />
    </G>;
    case 'beans': return <G>
      <Ellipse cx={10} cy={12} rx={7} ry={5.4} fill={honey} {...line} transform="rotate(-25 10 12)" />
      <Ellipse cx={22.5} cy={14.5} rx={6.8} ry={5.2} fill={tan} {...line} transform="rotate(30 22.5 14.5)" />
      <Ellipse cx={14} cy={23.5} rx={7} ry={5.2} fill={honey} {...line} transform="rotate(8 14 23.5)" />
      <Path d="M8 12.6 L11 11.2 M21.4 13.8 L24 15.4 M12.4 23.2 H15.8" {...line} />
    </G>;
    case 'sack': return <G>
      <Path d="M7 7 H25 L26.5 27 C26.5 28.6 25.6 29.5 24 29.5 H8 C6.4 29.5 5.5 28.6 5.5 27 Z" fill={cream} {...line} />
      <Path d="M7 7 L8.6 2.5 H23.4 L25 7 Z" fill={tan} {...line} />
      <Path d="M16 25.5 V13 M16 16 C13.4 16 12.4 14.4 12.4 12.6 M16 16 C18.6 16 19.6 14.4 19.6 12.6 M16 20.4 C13.4 20.4 12 18.8 12 17 M16 20.4 C18.6 20.4 20 18.8 20 17" fill="none" stroke={brown} strokeWidth={1.8} strokeLinecap="round" />
    </G>;
    case 'redPaste': return <Jar color="#C23B2B" lid="#8F2A22" />;
    case 'brownPaste': return <Jar color="#A8743F" lid="#6E4A2A" />;
    case 'jam': return <Jar color="#E0606E" lid={honey} />;
    case 'oil': return <Bottle color="#EDB94A" cap={deep} />;
    case 'soySauce': return <Bottle color="#5A3A2A" cap="#C23B2B" />;
    case 'ketchup': return <Bottle color="#D8402F" cap={white} />;
    case 'mayonnaise': return <Bottle color="#F6E3A4" cap="#D8402F" />;
    case 'gimbap': return <G>
      <Circle cx={16} cy={16} r={13.4} fill="#33443A" {...line} />
      <Circle cx={16} cy={16} r={10.6} fill={white} />
      <Rect x={10} y={10.4} width={5.6} height={5.6} rx={1.2} fill={honey} {...line} strokeWidth={1} />
      <Rect x={16.6} y={10.4} width={5.6} height={5.6} rx={1.2} fill="#E9874A" {...line} strokeWidth={1} />
      <Circle cx={12.8} cy={19.6} r={2.9} fill={deep} {...line} strokeWidth={1} />
      <Rect x={16.6} y={17} width={5.6} height={5} rx={1.2} fill="#F2A3AE" {...line} strokeWidth={1} />
    </G>;
    case 'bibimbap': return <G>
      <Circle cx={16} cy={16} r={13.4} fill={brown} {...line} />
      <Circle cx={16} cy={16} r={11} fill={white} />
      <Path d="M16 16 L16 5 A11 11 0 0 1 26.5 12.6 Z" fill={green} />
      <Path d="M16 16 L26.5 12.6 A11 11 0 0 1 22.5 24.9 Z" fill="#E9874A" />
      <Path d="M16 16 L22.5 24.9 A11 11 0 0 1 9.5 24.9 Z" fill="#9A6A4A" />
      <Path d="M16 16 L9.5 24.9 A11 11 0 0 1 5.5 12.6 Z" fill="#F6E3A4" />
      <Path d="M16 16 L5.5 12.6 A11 11 0 0 1 16 5 Z" fill="#D9502F" />
      <Circle cx={16} cy={16} r={5.6} fill={white} {...line} strokeWidth={1.1} />
      <Circle cx={16} cy={16} r={2.9} fill={honey} />
    </G>;
  }
}

/**
 * S24-P: the picture of a food before its name, by what the name says it is; with a name that says nothing known, that
 * of the place it is in. S24-Q: without a place it is that of a thing to buy or to cook with. `small` goes in a chip.
 * Decoration: the row says the name and the place in words.
 */
export function FoodPicture({ title, place, small = false }: { title: string; place?: FridgePlace; small?: boolean }) {
  const picture = foodPicture(title, place);
  const size = small ? 20 : 26;
  return <View style={small ? styles.small : styles.frame} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
    {/* The size in the style too, and there not as a class: on the web a button would make the drawing in it 16 wide. */}
    {'emoji' in picture ? <Emoji size={small ? 16 : 22}>{picture.emoji}</Emoji>
      : <Svg testID={`food-${picture.drawing}`} width={size} height={size} style={{ width: size, height: size }} viewBox="0 0 32 32"><Drawing name={picture.drawing} /></Svg>}
  </View>;
}

const styles = StyleSheet.create({
  // One width for both kinds, so the names of a list start at one line.
  frame: { width: 30, height: 28, alignItems: 'center', justifyContent: 'center' },
  small: { width: 22, height: 20, alignItems: 'center', justifyContent: 'center' },
});
