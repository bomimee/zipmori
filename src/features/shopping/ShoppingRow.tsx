import { Emoji, ListRow } from '@/shared/ui/components';
import { shoppingRowDetail } from './shopping';
import { useShoppingList } from './useShoppingList';

/**
 * S23-G on home: how many things the household has to buy and the first of them, leading to the list. Like the unread
 * badge it is a hint: while it loads and when it cannot load (for example before the server has the feature) it is
 * not there. With nothing to buy it stays, as the way to write something down.
 */
export function ShoppingRow({ householdId, refreshSignal = 0, onOpen }: { householdId: string; refreshSignal?: number; onOpen: () => void }) {
  const state = useShoppingList(householdId, refreshSignal);
  if (!state.value) return null;
  return <ListRow title="장보기 목록" detail={shoppingRowDetail(state.value)} leading={<Emoji size={24}>🛒</Emoji>} onPress={onOpen} />;
}
