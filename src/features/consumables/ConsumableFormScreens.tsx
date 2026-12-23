import { useState } from 'react';
import { Text } from 'react-native';
import { useItemDetail } from '@/features/items/useItems';
import { Button, Card, Feedback } from '@/shared/ui/components';
import { ConsumableForm } from './ConsumableForm';
import type { CycleUnit } from './consumables';
import { useConsumableDetail } from './useConsumables';

type Shared = { householdId: string; onSaved: (consumableId: string) => void; onCancel: () => void };
/** The name and cycle a new consumable starts from (S23-C, a starter shortcut). */
type Start = { initialName?: string; initialCycle?: { value: number; unit: CycleUnit } };

/** CNS-002 create. A requested item (ItemId from ITM-002/ITM-003) is read first so its name is shown. */
export function NewConsumable({ itemId, ...props }: Shared & Start & { itemId?: string }) {
  return itemId ? <NewConsumableFor itemId={itemId} {...props} /> : <ConsumableForm {...props} />;
}

function NewConsumableFor({ itemId, ...props }: Shared & Start & { itemId: string }) {
  const item = useItemDetail(props.householdId, itemId);
  const [withoutItem, setWithoutItem] = useState(false);
  if (withoutItem) return <ConsumableForm {...props} />;
  if (item.status === 'loading') return <Feedback state="loading" />;
  if (!item.item) {
    return <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{item.error}</Text>
      {item.missing ? <Button label="다른 물건을 골라 등록하기" onPress={() => setWithoutItem(true)} /> : <Button label="다시 시도" onPress={item.retry} />}
    </Card>;
  }
  return <ConsumableForm initialItem={{ id: item.item.id, name: item.item.name }} {...props} />;
}

/** CNS-002 EDIT, always starting from the latest stored copy. */
export function EditConsumable({ consumableId, ...props }: Shared & { consumableId: string }) {
  const detail = useConsumableDetail(props.householdId, consumableId);
  if (detail.status === 'loading') return <Feedback state="loading" />;
  const consumable = detail.consumable;
  if (!consumable) {
    return <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{detail.error}</Text>
      {detail.missing ? <Button label="소모품 목록으로" onPress={props.onCancel} /> : <Button label="다시 시도" onPress={detail.retry} />}
    </Card>;
  }
  return <ConsumableForm key={consumable.version} consumable={consumable} onReload={detail.retry} {...props} />;
}
