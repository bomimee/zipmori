import { useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { countsText, fridgeCounts } from '@/features/fridge/fridge';
import { FridgeView } from '@/features/fridge/FridgeView';
import { useFridgeHint } from '@/features/fridge/useFridge';
import { useHousehold } from '@/features/household/HouseholdProvider';
import { useFocusSignal } from '@/navigation/useFocusSignal';
import { PillButton, Screen } from '@/shared/ui/components';
import { ShoppingListView } from './ShoppingListView';

/**
 * Shopping tab (S23-G, a tab since S24-A): what to buy, or what the fridge has (S24-B). Which of the two is in the
 * address (`?view=fridge`), so a link can open either. The tab layout already requires a selected household; the one
 * shown is read again whenever the tab is. S24-K-A: beside the list, the way to the fridge says how much in it is past
 * its date or should be eaten first; in the fridge itself the headings say so.
 */
export function ShoppingScreen() {
  const router = useRouter();
  const signal = useFocusSignal();
  const { selected } = useHousehold();
  const { view } = useLocalSearchParams<{ view?: string }>();
  const fridge = view === 'fridge';
  const [stored, setStored] = useState(0);
  const counts = fridgeCounts(useFridgeHint(fridge ? null : selected?.id ?? null, signal + stored));
  const alarm = countsText(counts);
  const readReceipt = () => router.push('/put-away?receipt=1');
  return <Screen title="장보기">
    <View style={styles.views}>
      <PillButton label="🛒 살 것" accessibilityLabel="살 것 보기" selected={!fridge} onPress={() => router.setParams({ view: undefined })} />
      <PillButton label="🧊 냉장고" accessibilityLabel={alarm ? `냉장고 보기, ${alarm}` : '냉장고 보기'} selected={fridge}
        badge={alarm ? { text: String(counts.past + counts.soon), tone: counts.past ? 'danger' : 'warn' } : undefined} onPress={() => router.setParams({ view: 'fridge' })} />
    </View>
    {selected && (fridge ? <FridgeView key={selected.id} householdId={selected.id} refreshSignal={signal} onReadReceipt={readReceipt}
      onReview={() => router.push('/fridge-waste')} onCook={() => router.push('/dishes')} />
      : <ShoppingListView key={selected.id} householdId={selected.id} refreshSignal={signal}
        onOpenConsumable={(consumableId) => router.push(`/consumables/${consumableId}`)} onPutAway={() => router.push('/put-away')} onReadReceipt={readReceipt}
        onStored={() => setStored((count) => count + 1)} />)}
  </Screen>;
}

const styles = StyleSheet.create({ views: { flexDirection: 'row', gap: 8 } });
