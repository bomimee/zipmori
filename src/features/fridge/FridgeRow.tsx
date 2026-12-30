import { Emoji, ListRow } from '@/shared/ui/components';
import { fridgeCounts, fridgeRowDetail } from './fridge';
import { useFridgeHint } from './useFridge';

/**
 * S24-K-A on home: what is past its date and what to eat first, leading to the fridge. It is there only when there is
 * something of the kind: not while the fridge loads, nor when it cannot be read.
 */
export function FridgeRow({ householdId, refreshSignal = 0, onOpen }: { householdId: string; refreshSignal?: number; onOpen: () => void }) {
  const items = useFridgeHint(householdId, refreshSignal);
  const detail = fridgeRowDetail(items);
  if (!detail) return null;
  return <ListRow title="냉장고" detail={detail} urgent={fridgeCounts(items).past > 0} leading={<Emoji size={24}>🧊</Emoji>} onPress={onOpen} />;
}
