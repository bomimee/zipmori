import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { RoomEditor } from '@/features/stickers/RoomEditor';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// S21-D, from home and the sticker book: the household's room, decorated with its unlocked stickers.
export default function RoomRoute() {
  const signal = useFocusSignal();
  return <HouseholdStackRoute title="우리집 꾸미기">{(household) => <RoomEditor key={household.id} householdId={household.id}
    refreshSignal={signal} />}</HouseholdStackRoute>;
}
