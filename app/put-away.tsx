import { useLocalSearchParams, useRouter } from 'expo-router';
import { PutAwayView } from '@/features/fridge/PutAwayView';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// S24-J-A, from the shopping tab: everything bought, put in the fridge in one go. The fridge opens in its place, so
// that going back from it leads to the shopping list. S24-J-B: `?receipt=1` starts with the photo of a receipt,
// which also marks what is on the list as bought (S24-L).
export default function PutAwayRoute() {
  const router = useRouter();
  const signal = useFocusSignal();
  const { receipt } = useLocalSearchParams<{ receipt?: string }>();
  return <HouseholdStackRoute title={receipt === '1' ? '영수증으로 산 것 정리' : '산 것 냉장고에 넣기'}>{(household) => <PutAwayView key={household.id} householdId={household.id}
    refreshSignal={signal} startWithReceipt={receipt === '1'} onOpenFridge={() => router.replace('/fridge')} onClose={() => router.dismissTo('/shopping')} />}</HouseholdStackRoute>;
}
