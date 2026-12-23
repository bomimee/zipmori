import { useLocalSearchParams, useRouter } from 'expo-router';
import { NewConsumable } from '@/features/consumables/ConsumableFormScreens';
import { cycleUnits, maxCycleValue } from '@/features/consumables/consumables';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';

// CNS-002 create; `item` links it to an item (ITM002_BTN_AddConsumable, ITM003_BTN_AddConsumable); `name`, `cycle` and
// `unit` start from a starter shortcut (S23-C). Saving opens CNS-003. A value the form would not take (or one given
// twice) is left out.
export default function NewConsumableRoute() {
  const router = useRouter();
  const { item, name, cycle, unit } = useLocalSearchParams<{ item?: string; name?: string; cycle?: string; unit?: string }>();
  const startName = typeof name === 'string' ? name.trim().slice(0, 100) : '';
  const cycleUnit = cycleUnits.find((value) => value === unit);
  const cycleValue = typeof cycle === 'string' && /^\d+$/.test(cycle) ? Number(cycle) : 0;
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/consumables'));
  return <HouseholdStackRoute title="소모품 등록">{(household) => <NewConsumable key={`${household.id}:${item ?? ''}:${name ?? ''}:${cycle ?? ''}:${unit ?? ''}`} householdId={household.id}
    itemId={item || undefined} initialName={startName || undefined}
    initialCycle={cycleUnit && cycleValue >= 1 && cycleValue <= maxCycleValue ? { value: cycleValue, unit: cycleUnit } : undefined}
    onSaved={(id) => router.replace(`/consumables/${id}`)} onCancel={leave} />}</HouseholdStackRoute>;
}
