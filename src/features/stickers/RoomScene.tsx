import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Pressable, StyleSheet, View, type AccessibilityActionEvent, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import { a11yState } from '@/shared/ui/a11y';
import { colors } from '@/shared/ui/theme';
import { StickerArt } from './StickerArt';
import { clampPercent, moveStep, stickerName, type RoomSticker } from './room';

// The room is 5:4 (width:height); a sticker is a fifth of its width, which is a quarter of its height.
const stickerWidth = 20;
const stickerHeight = 25;
// A touch that moves less than this is a tap.
const tapSlop = 6;
type Size = { width: number; height: number };

// S22-D: screen readers move a sticker a step at a time with these actions instead of dragging it.
const steps = [
  { name: 'up', label: '위로 옮기기', dx: 0, dy: -moveStep }, { name: 'down', label: '아래로 옮기기', dx: 0, dy: moveStep },
  { name: 'left', label: '왼쪽으로 옮기기', dx: -moveStep, dy: 0 }, { name: 'right', label: '오른쪽으로 옮기기', dx: moveStep, dy: 0 },
] as const;
const actions = [{ name: 'activate', label: '고르기' }, ...steps.map(({ name, label }) => ({ name, label }))];

/** Where a drag by `dx`, `dy` pixels puts a sticker, in percents of the room. */
export function draggedTo(sticker: Pick<RoomSticker, 'x' | 'y'>, dx: number, dy: number, size: Size) {
  return { x: clampPercent(sticker.x + (dx / size.width) * 100), y: clampPercent(sticker.y + (dy / size.height) * 100) };
}

/**
 * S22-D: a sticker that follows the finger. A tap chooses it; a drag chooses it and, on release, asks to move it where it
 * was let go. It stays drawn there until the room shows it at its new place (or back at the old one when the move
 * fails). The touch is claimed from the start, so the page does not scroll under a sticker being dragged.
 */
function DraggableSticker({ sticker, room, selected, label, disabled, onSelect, onMove, children }: {
  sticker: RoomSticker; room: Size; selected: boolean; label: string; disabled: boolean;
  onSelect: (sticker: RoomSticker) => void; onMove: (sticker: RoomSticker, x: number, y: number) => void; children: ReactNode;
}) {
  const [drag] = useState(() => new Animated.ValueXY());
  // Where the finger came down, in page points; null when no drag is under way.
  const start = useRef<{ x: number; y: number } | null>(null);
  // The drawn offset goes once the room draws the sticker at a new place.
  useEffect(() => { drag.setValue({ x: 0, y: 0 }); }, [drag, sticker.x, sticker.y]);

  const offset = (event: GestureResponderEvent) => {
    const from = start.current ?? { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY };
    return { dx: event.nativeEvent.pageX - from.x, dy: event.nativeEvent.pageY - from.y };
  };
  const touches = {
    onStartShouldSetResponder: () => !disabled,
    onResponderTerminationRequest: () => false,
    onResponderGrant: (event: GestureResponderEvent) => {
      start.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY };
      drag.setValue({ x: 0, y: 0 });
    },
    onResponderMove: (event: GestureResponderEvent) => {
      const { dx, dy } = offset(event);
      drag.setValue({ x: dx, y: dy });
    },
    onResponderRelease: (event: GestureResponderEvent) => {
      const { dx, dy } = offset(event);
      start.current = null;
      onSelect(sticker);
      const moved = Math.abs(dx) > tapSlop || Math.abs(dy) > tapSlop;
      const to = moved && room.width > 0 ? draggedTo(sticker, dx, dy, room) : null;
      if (to && (to.x !== sticker.x || to.y !== sticker.y)) onMove(sticker, to.x, to.y);
      else drag.setValue({ x: 0, y: 0 });
    },
    onResponderTerminate: () => {
      start.current = null;
      drag.setValue({ x: 0, y: 0 });
    },
  };

  const act = (event: AccessibilityActionEvent) => {
    const name = event.nativeEvent.actionName;
    if (name === 'activate') {
      onSelect(sticker);
      return;
    }
    const step = steps.find((entry) => entry.name === name);
    if (!step || disabled) return;
    const x = clampPercent(sticker.x + step.dx);
    const y = clampPercent(sticker.y + step.dy);
    onSelect(sticker);
    if (x !== sticker.x || y !== sticker.y) onMove(sticker, x, y);
  };

  const place = { left: `${sticker.x - stickerWidth / 2}%`, top: `${sticker.y - stickerHeight / 2}%` } as const;
  return <Animated.View {...touches} accessible accessibilityRole="button" accessibilityLabel={label}
    accessibilityHint="끌어서 옮길 수 있어요." accessibilityActions={actions} onAccessibilityAction={act}
    {...a11yState({ selected, disabled })}
    style={[styles.sticker, place, selected && styles.selected, { transform: drag.getTranslateTransform() }]}>{children}</Animated.View>;
}

/**
 * S21-D: the household's room. With `onSelect` each sticker is a button named by `describe`; S22-D: with `onMove` too,
 * it can be dragged to a new place. Without, the room is one image whose label lists what is in it.
 */
export function RoomScene({ stickers, selected = null, onSelect, onMove, describe, disabled = false, label = '우리집 꾸민 모습' }: {
  stickers: readonly RoomSticker[]; selected?: string | null; onSelect?: (sticker: RoomSticker) => void;
  onMove?: (sticker: RoomSticker, x: number, y: number) => void; describe?: (sticker: RoomSticker) => string; disabled?: boolean;
  label?: string;
}) {
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const interactive = !!onSelect;
  const summary = stickers.length ? `${label}: ${stickers.map((sticker) => stickerName(sticker.sticker_id)).join(', ')}`
    : `${label}: 아직 놓은 스티커가 없어요`;
  const measure = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize((current) => (current.width === width && current.height === height ? current : { width, height }));
  };
  return <View accessible={!interactive} accessibilityRole={interactive ? 'list' : 'image'}
    accessibilityLabel={interactive ? label : summary} onLayout={measure} style={styles.room}>
    <View style={styles.wall} />
    <View style={styles.window} />
    <View style={styles.floor} />
    {stickers.map((sticker) => {
      const art = <View style={[styles.fill, sticker.flipped && styles.flipped]}><StickerArt id={sticker.sticker_id} fill /></View>;
      const name = describe ? describe(sticker) : stickerName(sticker.sticker_id);
      if (onSelect && onMove) return <DraggableSticker key={sticker.sticker_id} sticker={sticker} room={size} label={name}
        selected={selected === sticker.sticker_id} disabled={disabled} onSelect={onSelect} onMove={onMove}>{art}</DraggableSticker>;
      const place = { left: `${sticker.x - stickerWidth / 2}%`, top: `${sticker.y - stickerHeight / 2}%` } as const;
      if (!onSelect) return <View key={sticker.sticker_id} style={[styles.sticker, place]}>{art}</View>;
      const isSelected = selected === sticker.sticker_id;
      return <Pressable key={sticker.sticker_id} accessibilityRole="button" accessibilityLabel={name} {...a11yState({ selected: isSelected })}
        onPress={() => onSelect(sticker)} style={[styles.sticker, place, isSelected && styles.selected]}>{art}</Pressable>;
    })}
  </View>;
}

const styles = StyleSheet.create({
  room: { width: '100%', aspectRatio: 5 / 4, borderRadius: 20, overflow: 'hidden', borderWidth: 1, borderColor: '#E3CFB8', backgroundColor: '#F3E1CC' },
  wall: { position: 'absolute', left: 0, right: 0, top: 0, height: '68%', backgroundColor: '#F3E1CC' },
  window: { position: 'absolute', left: '38%', top: '9%', width: '24%', height: '24%', borderRadius: 6, borderWidth: 4, borderColor: colors.surface, backgroundColor: '#BFD7E0' },
  floor: { position: 'absolute', left: 0, right: 0, top: '68%', bottom: 0, backgroundColor: '#CFA07A', borderTopWidth: 5, borderTopColor: '#B4855E' },
  sticker: { position: 'absolute', width: `${stickerWidth}%`, height: `${stickerHeight}%` },
  fill: { width: '100%', height: '100%' },
  flipped: { transform: [{ scaleX: -1 }] },
  selected: { borderWidth: 2, borderStyle: 'dashed', borderColor: colors.primary, borderRadius: 12, backgroundColor: 'rgba(255, 253, 248, 0.35)' },
});
