import { StyleSheet, View } from 'react-native';
import { Progress } from '@/components/ui/progress';
import { useLoaded } from '@/shared/data';
import { Emoji, ListRow } from '@/shared/ui/components';
import { fetchWishBoard } from './WishView';
import { wishErrorMessage, wishProgress, wishRowDetail } from './wish';

/**
 * S23-E on home: the household's wish and how far along it is, or the way to write one down. Like the unread badge it
 * is a hint: while it loads and when it cannot load (for example before the server has the feature) it is not there.
 */
export function WishRow({ householdId, refreshSignal = 0, onOpen }: { householdId: string; refreshSignal?: number; onOpen: () => void }) {
  const state = useLoaded(fetchWishBoard, { householdId }, wishErrorMessage, refreshSignal);
  if (!state.value) return null;
  const { wish } = state.value;
  if (!wish) {
    return <ListRow title="가족 소원 정하기" detail="함께 이루고 싶은 일을 정하고 하트를 모아요" leading={<Emoji size={24}>🎁</Emoji>} onPress={onOpen} />;
  }
  return <View style={styles.wish}>
    <ListRow title={`소원: ${wish.title}`} detail={wishRowDetail(wish)} leading={<Emoji size={24}>🎁</Emoji>} onPress={onOpen} />
    {/* The row already says the hearts; the bar repeats them for the eye only (aria-hidden hides it on the web and on phones). */}
    <View testID="wish-row-bar" aria-hidden>
      <Progress value={wishProgress(wish)} className="h-2 bg-secondary" indicatorClassName="bg-primary" />
    </View>
  </View>;
}

const styles = StyleSheet.create({
  wish: { gap: 6 },
});
