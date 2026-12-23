import { StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Path, Rect } from 'react-native-svg';
import { colors } from './theme';

export type TabIconName = 'home' | 'items' | 'tasks' | 'calendar' | 'family';
/** The tab bar gives its icons this box (`tabBarIconStyle`), so the pill fits above the label. */
export const tabIconSize = { width: 48, height: 30 };

/** S22-J: picture colors, from the cottage palette. Drawings only: the tab's name is always said in words below. */
const ink = colors.softText;
export const tabIconPaint = {
  roof: colors.accent, brick: colors.primary, wall: '#FFF3DC', door: '#8A5A3B', light: '#F2C14E',
  box: '#E3A869', lid: '#F0C08A', tape: '#9DBB95', paper: colors.surface, board: '#9DBB95', check: colors.primary,
  page: colors.surface, band: colors.accent, day: '#E8D6C6', today: '#9DBB95',
  skin: '#F6D3B3', skinDeep: '#E2B48C', shirt: colors.accent, sweater: '#9DBB95', kid: '#F2C14E',
};
const line = { stroke: ink, strokeWidth: 1.6, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };

function Drawing({ name }: { name: TabIconName }) {
  switch (name) {
    case 'home': return <G>
      <Rect x={20.5} y={5} width={4} height={7} fill={tabIconPaint.brick} {...line} />
      <Rect x={7} y={14} width={18} height={13.5} rx={1.5} fill={tabIconPaint.wall} {...line} />
      <Path d="M3.5 15.5 L16 5 L28.5 15.5 Z" fill={tabIconPaint.roof} {...line} />
      <Rect x={13} y={19.5} width={6} height={8} rx={1.5} fill={tabIconPaint.door} {...line} />
      <Rect x={20.5} y={17.5} width={3.5} height={3.5} rx={0.6} fill={tabIconPaint.light} {...line} />
    </G>;
    case 'items': return <G>
      <Rect x={5} y={12} width={22} height={15.5} rx={2} fill={tabIconPaint.box} {...line} />
      <Rect x={14} y={12} width={4} height={15.5} fill={tabIconPaint.tape} />
      <Rect x={4} y={7.5} width={24} height={6} rx={1.5} fill={tabIconPaint.lid} {...line} />
      <Rect x={14} y={7.5} width={4} height={6} fill={tabIconPaint.tape} {...line} />
      <Rect x={7.5} y={17} width={5} height={4} rx={0.8} fill={tabIconPaint.paper} {...line} />
      <Rect x={5} y={12} width={22} height={15.5} rx={2} fill="none" {...line} />
    </G>;
    case 'tasks': return <G>
      <Rect x={6} y={6} width={20} height={23} rx={3} fill={tabIconPaint.board} {...line} />
      <Rect x={9} y={9.5} width={14} height={16.5} rx={1.5} fill={tabIconPaint.paper} {...line} />
      <Rect x={12} y={4} width={8} height={5} rx={1.5} fill={tabIconPaint.roof} {...line} />
      <Path d="M11.5 17.5 L14.8 20.8 L20.5 13.8" fill="none" stroke={tabIconPaint.check} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
    </G>;
    case 'calendar': return <G>
      <Rect x={5} y={7} width={22} height={21} rx={3} fill={tabIconPaint.page} />
      <Rect x={5} y={7} width={22} height={7} rx={3} fill={tabIconPaint.band} />
      <Rect x={5} y={11} width={22} height={3} fill={tabIconPaint.band} />
      <Rect x={5} y={7} width={22} height={21} rx={3} fill="none" {...line} />
      <Path d="M5 14 H27" {...line} />
      <Rect x={9.5} y={4.5} width={3} height={5.5} rx={1.5} fill={ink} />
      <Rect x={19.5} y={4.5} width={3} height={5.5} rx={1.5} fill={ink} />
      {[[10.5, 18.5], [16, 18.5], [21.5, 18.5], [10.5, 23.5], [16, 23.5]].map(([cx, cy]) => <Circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={1.8} fill={tabIconPaint.day} />)}
      <Circle cx={21.5} cy={23.5} r={2.8} fill={tabIconPaint.today} {...line} />
    </G>;
    case 'family': return <G>
      <Path d="M15 28 Q15 17.5 22 17.5 Q29 17.5 29 28 Z" fill={tabIconPaint.sweater} {...line} />
      <Circle cx={22} cy={11} r={4.2} fill={tabIconPaint.skinDeep} {...line} />
      <Path d="M3 28 Q3 18.5 10 18.5 Q17 18.5 17 28 Z" fill={tabIconPaint.shirt} {...line} />
      <Circle cx={10} cy={12} r={4.2} fill={tabIconPaint.skin} {...line} />
      <Path d="M11 29 Q11 23 16 23 Q21 23 21 29 Z" fill={tabIconPaint.kid} {...line} />
      <Circle cx={16} cy={19.3} r={3.1} fill={tabIconPaint.skin} {...line} />
    </G>;
  }
}

/**
 * Bottom tab pictures, drawn in color (S22-J, the person asked for icons with more color). The open tab sits on a soft
 * pill and the others are a little faded; the label's color and the tab's selected state say the same in words.
 */
export function TabIcon({ name, focused = false }: { name: TabIconName; focused?: boolean }) {
  return <View testID={`tab-icon-${name}`} style={styles.frame} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
    {focused && <View testID="tab-icon-selected" style={styles.pill} />}
    <View style={focused ? null : styles.faded}>
      {/* The size as a style too: on the web an inline size keeps a parent from shrinking the SVG. */}
      <Svg width={26} height={26} style={styles.picture} viewBox="0 0 32 32">
        <Drawing name={name} />
      </Svg>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  frame: { width: tabIconSize.width, height: tabIconSize.height, alignItems: 'center', justifyContent: 'center' },
  pill: { ...StyleSheet.absoluteFill, borderRadius: tabIconSize.height / 2, backgroundColor: colors.soft },
  faded: { opacity: 0.8 },
  picture: { width: 26, height: 26 },
});
