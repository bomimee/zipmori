import { WasteView } from '@/features/fridge/WasteView';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// S24-N, from the fridge: what the household threw away, by the month.
export default function FridgeWasteRoute() {
  const signal = useFocusSignal();
  return <HouseholdStackRoute title="버린 음식 돌아보기">{(household) => <WasteView key={household.id} householdId={household.id}
    refreshSignal={signal} />}</HouseholdStackRoute>;
}
