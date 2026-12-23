import { useRef, useState } from 'react';
import { Text } from 'react-native';
import { Body, Button, Card, ChoiceGroup, Field, Heading, StatusMessage } from '@/shared/ui/components';
import { DateField, pastDays } from '@/shared/ui/DateField';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { householdToday } from '@/shared/dates';
import { LocationBrowser } from '@/features/locations/LocationBrowser';
import { LocationForm } from '@/features/locations/LocationForm';
import { getLocation, locationErrorMessage, trailOf, type LocationTarget } from '@/features/locations/locations';
import {
  createItem, defaultItemFilters, draftOfItem, emptyItemDraft, formatItemPlace, isMissingPlaceError, isStaleItemError,
  itemCategoryChoices, itemErrorMessage, listItems, maxItemTags, sameItemName, updateItem, validateItemDraft,
  type Item, type ItemDraft, type ItemFieldErrors, type ItemPlace,
} from './items';
import { requestFor } from './useItems';

type Props = {
  householdId: string;
  /** Edit mode when present (ITM-002 EDIT); otherwise a new item, optionally in `initialPlace`. */
  item?: Item;
  initialPlace: ItemPlace | null;
  /** Edit mode: the item was saved. */
  onSaved: (itemId: string) => void;
  /** Create mode: open an item that was just saved. */
  onOpen?: (itemId: string) => void;
  /** Create mode: ITM002_BTN_AddConsumable, CNS-002 for the item just saved. */
  onAddConsumable?: (itemId: string) => void;
  /** Create mode inside another form (CNS002_BTN_CreateItem): hand the new item back instead of showing the saved card. */
  onCreated?: (item: { id: string; name: string }) => void;
  onCancel: () => void;
  /** Edit mode: replace the form with the latest stored copy. */
  onReload?: () => void;
};
type Step = 'form' | 'picking' | { adding: LocationTarget };
type Baseline = { draft: ItemDraft; placeId: string | null };

const hasDetails = (draft: ItemDraft) => draft.category !== 'OTHER' || draft.quantity !== '1'
  || [draft.description, draft.brand, draft.modelName, draft.purchaseDate, draft.tags].some((value) => value.trim());

/** ITM-002: a name and a storage location are enough; details and photos stay optional. */
export function ItemForm({ householdId, item, initialPlace, onSaved, onOpen, onAddConsumable, onCreated, onCancel, onReload }: Props) {
  const initialDraft = item ? draftOfItem(item) : emptyItemDraft;
  const [baseline, setBaseline] = useState<Baseline>({ draft: initialDraft, placeId: initialPlace?.id ?? null });
  const [draft, setDraft] = useState(initialDraft);
  const [place, setPlace] = useState<ItemPlace | null>(initialPlace);
  const [step, setStep] = useState<Step>('form');
  const [showDetails, setShowDetails] = useState(hasDetails(initialDraft));
  const [errors, setErrors] = useState<ItemFieldErrors>({});
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [duplicate, setDuplicate] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [saved, setSaved] = useState<{ id: string; name: string; place: ItemPlace } | null>(null);
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline.draft) || (place?.id ?? null) !== baseline.placeId;
  const edit = (changes: Partial<ItemDraft>) => {
    setDraft((current) => ({ ...current, ...changes }));
    setConfirmDiscard(false);
    setDuplicate(false);
  };
  const choosePlace = (next: ItemPlace) => {
    setPlace(next);
    setStep('form');
    setErrors((current) => ({ ...current, location: undefined }));
    setError('');
    setDuplicate(false);
    setConfirmDiscard(false);
  };

  const save = (confirmedDuplicate = false) => run(async () => {
    const fieldErrors = validateItemDraft(draft, place);
    setErrors(fieldErrors);
    setError('');
    if (Object.keys(fieldErrors).length || !place) {
      if (Object.keys(fieldErrors).some((key) => key !== 'name' && key !== 'location')) setShowDetails(true);
      return;
    }
    const moved = !item || item.location_id !== place.id || !sameItemName(item.name, draft.name);
    if (moved && !confirmedDuplicate) {
      try {
        const same = await listItems({ householdId, filters: {
          ...defaultItemFilters, query: draft.name.trim(), location: place, includeChildren: false, sort: 'NAME',
        } });
        if (same.rows.some((row) => row.id !== item?.id && sameItemName(row.name, draft.name))) {
          setDuplicate(true);
          return;
        }
      } catch {
        // The warning is advisory: the save below reports any connection problem.
      }
    }
    setDuplicate(false);
    const values = { householdId, locationId: place.id, ...draft };
    try {
      if (item) {
        const input = { ...values, itemId: item.id, expectedVersion: item.version };
        const receipt = await updateItem(input, requestFor(pending, input));
        pending.current = null;
        onSaved(receipt.item_id);
        return;
      }
      const receipt = await createItem(values, requestFor(pending, values));
      pending.current = null;
      if (onCreated) { onCreated({ id: receipt.item_id, name: draft.name.trim() }); return; }
      setSaved({ id: receipt.item_id, name: draft.name.trim(), place });
    } catch (nextError) {
      setError(itemErrorMessage(nextError));
      if (isMissingPlaceError(nextError)) setPlace(null);
      setStale(!!item && isStaleItemError(nextError));
    }
  });

  const addLocation = (locationId: string) => run(async () => {
    try {
      const location = await getLocation(householdId, locationId);
      choosePlace({ id: location.id, trail: trailOf(location) });
    } catch (nextError) {
      setStep('form');
      setError(locationErrorMessage(nextError));
    }
  });

  if (saved) {
    const nextItem = () => {
      const next = { ...emptyItemDraft, category: draft.category };
      setDraft(next);
      setBaseline({ draft: next, placeId: saved.place.id });
      setErrors({});
      setSaved(null);
    };
    return <Card>
      <StatusMessage>{`'${saved.name}'을(를) ${formatItemPlace(saved.place.trail)}에 저장했어요.`}</StatusMessage>
      <Button label="같은 장소에 다음 물건 등록" onPress={nextItem} />
      {onOpen && <>
        <Body>사진은 등록한 물건 화면에서 촬영하거나 앨범에서 추가할 수 있어요.</Body>
        <Button variant="outline" label="등록한 물건 보기" onPress={() => onOpen(saved.id)} />
      </>}
      {onAddConsumable && <Button variant="outline" label="이 물건의 소모품 등록" onPress={() => onAddConsumable(saved.id)} />}
      <Button variant="outline" label="물건 목록으로" onPress={onCancel} />
    </Card>;
  }
  if (step === 'picking') {
    return <LocationBrowser householdId={householdId} mode={{
      kind: 'place', onSelect: choosePlace, onCancel: () => setStep('form'), onAdd: (parent) => setStep({ adding: parent }),
    }} />;
  }
  if (step !== 'form') {
    return <>
      <Heading>새 보관 장소</Heading>
      <LocationForm householdId={householdId} initialParent={step.adding} onSaved={(id) => void addLocation(id)} onCancel={() => setStep('picking')} />
    </>;
  }

  return <Card>
    <Field label="물건 이름" value={draft.name} onChangeText={(name) => edit({ name })} error={errors.name} maxLength={100} />
    <Body>{place ? `보관 장소: ${formatItemPlace(place.trail)}` : '보관 장소를 아직 고르지 않았어요.'}</Body>
    {!!errors.location && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{errors.location}</Text>}
    <Button variant="outline" label={place ? '보관 장소 바꾸기' : '보관 장소 선택'} disabled={busy} onPress={() => setStep('picking')} />
    <Button variant="outline" label={showDetails ? '추가 정보 접기' : '추가 정보 입력 (선택)'} onPress={() => setShowDetails((value) => !value)} />
    {showDetails && <>
      <ChoiceGroup label="카테고리" options={itemCategoryChoices} value={draft.category} onChange={(category) => edit({ category })} disabled={busy} />
      <Field label="수량" value={draft.quantity} onChangeText={(quantity) => edit({ quantity })} error={errors.quantity} keyboardType="number-pad" maxLength={6} />
      <Field label="브랜드 (선택)" value={draft.brand} onChangeText={(brand) => edit({ brand })} error={errors.brand} maxLength={100} />
      <Field label="모델명 (선택)" value={draft.modelName} onChangeText={(modelName) => edit({ modelName })} error={errors.modelName} maxLength={100} />
      <DateField label="구매일 (선택, 예: 2026-03-01)" value={draft.purchaseDate} onChangeText={(purchaseDate) => edit({ purchaseDate })} error={errors.purchaseDate}
        presets={pastDays(householdToday())} disabled={busy} clearable />
      <Field label={`태그 (선택, 쉼표로 구분·${maxItemTags}개까지)`} value={draft.tags} onChangeText={(tags) => edit({ tags })} error={errors.tags} />
      <Field label="메모 (선택)" value={draft.description} onChangeText={(description) => edit({ description })} error={errors.description}
        multiline numberOfLines={4} maxLength={1000} textAlignVertical="top" style={{ height: 'auto', minHeight: 96 }} />
    </>}
    {duplicate ? <>
      <Heading>같은 이름의 물건이 이미 있어요</Heading>
      <Body>{`${place ? formatItemPlace(place.trail) : '이 장소'}에 '${draft.name.trim()}'이(가) 이미 있어요. 그래도 저장할까요?`}</Body>
      <Button label={busy ? '저장하는 중…' : '그래도 저장'} disabled={busy} onPress={() => void save(true)} />
      <Button variant="outline" label="다시 확인" disabled={busy} onPress={() => setDuplicate(false)} />
    </> : <Button label={busy ? '저장하는 중…' : '저장'} disabled={busy || stale} onPress={() => void save()} />}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    {stale && onReload && <Button variant="outline" label="최신 내용 다시 불러오기" onPress={onReload} />}
    {confirmDiscard ? <>
      <Heading>작성 중인 내용을 버릴까요?</Heading>
      <Button variant="danger" label="버리고 나가기" onPress={onCancel} />
      <Button variant="outline" label="계속 작성" onPress={() => setConfirmDiscard(false)} />
    </> : <Button variant="outline" label="취소" disabled={busy} onPress={() => (dirty ? setConfirmDiscard(true) : onCancel())} />}
  </Card>;
}
