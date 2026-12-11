import { useState } from 'react';
import { Text } from 'react-native';
import { Button, Card, Feedback } from '@/shared/ui/components';
import { trailOf } from '@/features/locations/locations';
import { useLocationDetail } from '@/features/locations/useLocations';
import { BoxBatchForm } from './BoxBatchForm';
import { ItemForm } from './ItemForm';
import { placeOfItem } from './items';
import { useItemDetail } from './useItems';

type Shared = { householdId: string; onCancel: () => void };
type CreateProps = Shared & { onOpen: (itemId: string) => void; onAddConsumable?: (itemId: string) => void };

/** ITM-002 create. A requested location (DefaultLocationId) is read first so its path is shown. */
export function NewItem({ locationId, onOpen, ...props }: CreateProps & { locationId?: string }) {
  return locationId
    ? <NewItemIn locationId={locationId} onOpen={onOpen} {...props} />
    : <ItemForm initialPlace={null} onSaved={onOpen} onOpen={onOpen} {...props} />;
}

function NewItemIn({ locationId, onOpen, ...props }: CreateProps & { locationId: string }) {
  const location = useLocationDetail(props.householdId, locationId);
  const [withoutPlace, setWithoutPlace] = useState(false);
  if (withoutPlace) return <ItemForm initialPlace={null} onSaved={onOpen} onOpen={onOpen} {...props} />;
  if (location.status === 'loading') return <Feedback state="loading" />;
  if (!location.location) {
    return <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{location.error}</Text>
      {location.missing ? <Button label="다른 장소를 골라 등록하기" onPress={() => setWithoutPlace(true)} /> : <Button label="다시 시도" onPress={location.retry} />}
    </Card>;
  }
  return <ItemForm initialPlace={{ id: location.location.id, trail: trailOf(location.location) }} onSaved={onOpen} onOpen={onOpen} {...props} />;
}

/** ITM-002 EDIT, always starting from the latest stored copy. */
export function EditItem({ itemId, onSaved, ...props }: Shared & { itemId: string; onSaved: () => void }) {
  const detail = useItemDetail(props.householdId, itemId);
  if (detail.status === 'loading') return <Feedback state="loading" />;
  const item = detail.item;
  if (!item) {
    return <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{detail.error}</Text>
      {detail.missing ? <Button label="물건 목록으로" onPress={props.onCancel} /> : <Button label="다시 시도" onPress={detail.retry} />}
    </Card>;
  }
  return <ItemForm key={item.version} item={item} initialPlace={placeOfItem(item)} onSaved={onSaved} onReload={detail.retry} {...props} />;
}

type BatchProps = Shared & { onSaved: (boxId: string, count: number) => void };

/** ITM-004. A requested box is read first; anything that is not a live box starts without one. */
export function NewBatch({ locationId, ...props }: BatchProps & { locationId?: string }) {
  return locationId ? <NewBatchIn locationId={locationId} {...props} /> : <BoxBatchForm initialBox={null} {...props} />;
}

function NewBatchIn({ locationId, ...props }: BatchProps & { locationId: string }) {
  const location = useLocationDetail(props.householdId, locationId);
  if (location.status === 'loading') return <Feedback state="loading" />;
  if (!location.location && !location.missing) {
    return <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{location.error}</Text>
      <Button label="다시 시도" onPress={location.retry} />
    </Card>;
  }
  const box = location.location?.kind === 'BOX' ? { id: location.location.id, trail: trailOf(location.location) } : null;
  return <BoxBatchForm initialBox={box} {...props} />;
}
