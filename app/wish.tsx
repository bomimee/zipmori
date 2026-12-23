import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { WishView } from '@/features/wish/WishView';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// S23-E, from the '우리집' card on home: the wish the household gathers hearts for, and the wishes that came true.
export default function WishRoute() {
  const signal = useFocusSignal();
  return <HouseholdStackRoute title="가족 소원">{(household) => <WishView key={household.id} householdId={household.id}
    refreshSignal={signal} />}</HouseholdStackRoute>;
}
