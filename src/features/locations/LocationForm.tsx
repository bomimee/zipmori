import { useRef, useState } from 'react';
import { Text } from 'react-native';
import { Body, Button, Card, ChoiceGroup, Field, Heading } from '@/shared/ui/components';
import { LocationBrowser } from './LocationBrowser';
import { LocationDelete } from './LocationDelete';
import {
  createLocation, formatLocationTrail, isStaleLocationError, locationErrorMessage, locationKindChoices,
  maxLocationDepth, updateLocation, validateLocationDraft,
  type Location, type LocationDraft, type LocationFieldErrors, type LocationKind, type LocationTarget,
} from './locations';
import { requestFor, useCommand, type PendingRequest } from './useLocations';

type Props = {
  householdId: string;
  /** Edit mode when present (LOC-002 EDIT); otherwise a new location under `initialParent`. */
  location?: Location;
  initialParent: LocationTarget;
  /** Create mode: the type chosen in advance (ITM004_BTN_CreateBox: BOX). */
  initialKind?: LocationKind;
  onSaved: (locationId: string) => void;
  onCancel: () => void;
  /** Edit mode: replace the form with the latest stored copy. */
  onReload?: () => void;
  onDeleted?: () => void;
};

const sameParent = (a: LocationTarget, b: LocationTarget) => (a?.id ?? null) === (b?.id ?? null);

/** LOC-002: name, type, parent and description. Photos are added on LOC-003 (PhotoSection, S07-C). */
export function LocationForm({ householdId, location, initialParent, initialKind, onSaved, onCancel, onReload, onDeleted }: Props) {
  const initialDraft: LocationDraft = { name: location?.name ?? '', kind: location?.kind ?? initialKind ?? '', description: location?.description ?? '' };
  const [draft, setDraft] = useState(initialDraft);
  const [parent, setParent] = useState<LocationTarget>(initialParent);
  const [picking, setPicking] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [errors, setErrors] = useState<LocationFieldErrors>({});
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const dirty = draft.name !== initialDraft.name || draft.kind !== initialDraft.kind
    || draft.description !== initialDraft.description || !sameParent(parent, initialParent);
  const edit = (changes: Partial<LocationDraft>) => { setDraft((current) => ({ ...current, ...changes })); setConfirmDiscard(false); };

  const save = () => run(async () => {
    const fieldErrors = validateLocationDraft(draft);
    setErrors(fieldErrors);
    setError('');
    if (Object.keys(fieldErrors).length) return;
    if (parent && parent.trail.length >= maxLocationDepth) {
      setError(`장소는 최상위를 포함해 ${maxLocationDepth}단계까지 둘 수 있어요. 더 위쪽 장소를 선택해 주세요.`);
      return;
    }
    const values = { householdId, parentId: parent?.id ?? null, name: draft.name.trim(), kind: draft.kind, description: draft.description.trim() };
    try {
      const receipt = location
        ? await updateLocation({ ...values, locationId: location.id, expectedVersion: location.version },
          requestFor(pending, { ...values, locationId: location.id, expectedVersion: location.version }))
        : await createLocation(values, requestFor(pending, values));
      pending.current = null;
      onSaved(receipt.location_id);
    } catch (nextError) {
      setError(locationErrorMessage(nextError));
      setStale(!!location && isStaleLocationError(nextError));
    }
  });

  if (picking) {
    return <LocationBrowser householdId={householdId} mode={{
      kind: 'select', movingId: location?.id,
      onSelect: (target) => { setParent(target); setPicking(false); setError(''); setConfirmDiscard(false); },
      onCancel: () => setPicking(false),
    }} />;
  }

  return <>
    <Card>
      <Field label="장소 이름" value={draft.name} onChangeText={(name) => edit({ name })} error={errors.name} maxLength={100} />
      <ChoiceGroup label="유형" options={locationKindChoices} value={draft.kind} onChange={(kind) => edit({ kind })} error={errors.kind} disabled={busy} />
      <Body>{`상위 장소: ${formatLocationTrail(parent?.trail ?? [])}`}</Body>
      <Button variant="outline" label="상위 장소 선택" disabled={busy} onPress={() => setPicking(true)} />
      <Field label="설명 (선택)" value={draft.description} onChangeText={(description) => edit({ description })} error={errors.description}
        multiline numberOfLines={4} maxLength={1000} textAlignVertical="top" style={{ height: 'auto', minHeight: 96 }} />
      <Button label={busy ? '저장하는 중…' : '저장'} disabled={busy || stale} onPress={() => void save()} />
      {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
      {stale && onReload && <Button variant="outline" label="최신 내용 다시 불러오기" onPress={onReload} />}
      {confirmDiscard ? <>
        <Heading>작성 중인 내용을 버릴까요?</Heading>
        <Button variant="danger" label="버리고 나가기" onPress={onCancel} />
        <Button variant="outline" label="계속 작성" onPress={() => setConfirmDiscard(false)} />
      </> : <Button variant="outline" label="취소" disabled={busy} onPress={() => (dirty ? setConfirmDiscard(true) : onCancel())} />}
    </Card>
    {location && onDeleted && onReload && <LocationDelete householdId={householdId} location={location} onDeleted={onDeleted} onStale={onReload} />}
  </>;
}
