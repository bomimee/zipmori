import { useState } from 'react';
import { Text } from 'react-native';
import { Button, Card, Feedback } from '@/shared/ui/components';
import { LocationForm } from './LocationForm';
import { trailOf } from './locations';
import { useLocationDetail } from './useLocations';

type Shared = { householdId: string; onSaved: (locationId: string) => void; onCancel: () => void };

/** LOC-002 create. A requested parent is read first so its path is shown and checked. */
export function NewLocation({ parentId, ...props }: Shared & { parentId?: string }) {
  return parentId ? <NewChildLocation parentId={parentId} {...props} /> : <LocationForm initialParent={null} {...props} />;
}

function NewChildLocation({ parentId, ...props }: Shared & { parentId: string }) {
  const parent = useLocationDetail(props.householdId, parentId);
  const [topLevel, setTopLevel] = useState(false);
  if (topLevel) return <LocationForm initialParent={null} {...props} />;
  if (parent.status === 'loading') return <Feedback state="loading" />;
  if (!parent.location) {
    return <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{parent.error}</Text>
      {parent.missing ? <Button label="최상위에 추가하기" onPress={() => setTopLevel(true)} /> : <Button label="다시 시도" onPress={parent.retry} />}
    </Card>;
  }
  return <LocationForm initialParent={{ id: parent.location.id, trail: trailOf(parent.location) }} {...props} />;
}

/** LOC-002 EDIT, always starting from the latest stored copy. */
export function EditLocation({ locationId, onDeleted, ...props }: Shared & { locationId: string; onDeleted: () => void }) {
  const detail = useLocationDetail(props.householdId, locationId);
  if (detail.status === 'loading') return <Feedback state="loading" />;
  const location = detail.location;
  if (!location) {
    return <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{detail.error}</Text>
      {detail.missing ? <Button label="보관 장소 목록으로" onPress={props.onCancel} /> : <Button label="다시 시도" onPress={detail.retry} />}
    </Card>;
  }
  return <LocationForm key={location.version} location={location} {...props}
    initialParent={location.parent_id ? { id: location.parent_id, trail: location.path } : null}
    onReload={detail.retry} onDeleted={onDeleted} />;
}
