import { Pressable, StyleSheet, View } from 'react-native';
import { a11yState } from '@/shared/ui/a11y';
import { colors } from '@/shared/ui/theme';
import { StickerArt } from './StickerArt';
import { stickerName, type RoomSticker } from './room';

// The room is 5:4 (width:height); a sticker is a fifth of its width, which is a quarter of its height.
const stickerWidth = 20;
const stickerHeight = 25;

/**
 * S21-D: the household's room. With `onSelect` each sticker is a button named by `describe`; without, the room is
 * one image whose label lists what is in it.
 */
export function RoomScene({ stickers, selected = null, onSelect, describe, label = '우리집 꾸민 모습' }: {
  stickers: readonly RoomSticker[]; selected?: string | null; onSelect?: (sticker: RoomSticker) => void;
  describe?: (sticker: RoomSticker) => string; label?: string;
}) {
  const interactive = !!onSelect;
  const summary = stickers.length ? `${label}: ${stickers.map((sticker) => stickerName(sticker.sticker_id)).join(', ')}`
    : `${label}: 아직 놓은 스티커가 없어요`;
  return <View accessible={!interactive} accessibilityRole={interactive ? 'list' : 'image'}
    accessibilityLabel={interactive ? label : summary} style={styles.room}>
    <View style={styles.wall} />
    <View style={styles.window} />
    <View style={styles.floor} />
    {stickers.map((sticker) => {
      const place = { left: `${sticker.x - stickerWidth / 2}%`, top: `${sticker.y - stickerHeight / 2}%` } as const;
      const art = <View style={[styles.fill, sticker.flipped && styles.flipped]}><StickerArt id={sticker.sticker_id} fill /></View>;
      if (!onSelect) return <View key={sticker.sticker_id} style={[styles.sticker, place]}>{art}</View>;
      const isSelected = selected === sticker.sticker_id;
      return <Pressable key={sticker.sticker_id} accessibilityRole="button"
        accessibilityLabel={describe ? describe(sticker) : stickerName(sticker.sticker_id)} {...a11yState({ selected: isSelected })}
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
