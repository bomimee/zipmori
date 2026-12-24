import { useLoaded } from '@/shared/data';
import { Emoji, ListRow } from '@/shared/ui/components';
import { fetchFamilyNews } from './NewsView';
import { newsErrorMessage, newsRowDetail } from './news';

/**
 * S23-J on home: what the household did together this week, or last week while this one has nothing yet. Like the wish
 * row it is a hint: while it loads and when it cannot load (for example before the server has the feature) it is not
 * there.
 */
export function NewsRow({ householdId, refreshSignal = 0, onOpen }: { householdId: string; refreshSignal?: number; onOpen: () => void }) {
  const state = useLoaded(fetchFamilyNews, { householdId }, newsErrorMessage, refreshSignal);
  if (!state.value) return null;
  return <ListRow title="주간 가족 소식" detail={newsRowDetail(state.value)} leading={<Emoji size={24}>📰</Emoji>} onPress={onOpen} />;
}
