import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { Body, Button, Card, ChoiceGroup, Field, Heading } from '@/shared/ui/components';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { LocationBrowser } from '@/features/locations/LocationBrowser';
import { LocationForm } from '@/features/locations/LocationForm';
import { getLocation, locationErrorMessage, trailOf, type LocationTarget } from '@/features/locations/locations';
import {
  createItemsInBox, formatItemPlace, hasBatchErrors, isUnusableBoxError, itemCategoryChoices, itemErrorMessage, maxBatchItems,
  parseItemNames, repeatedNames, validateBatch, type BatchErrors, type ItemCategory, type ItemPlace,
} from './items';
import { requestFor } from './useItems';

type Props = {
  householdId: string;
  /** A box chosen before opening the form (from LOC-003 of a box). */
  initialBox: ItemPlace | null;
  /** Every name was stored: show the box (LOC-003). */
  onSaved: (boxId: string, count: number) => void;
  onCancel: () => void;
};
type Step = 'form' | 'picking' | { creating: LocationTarget };
type Row = { key: number; name: string };

const noErrors: BatchErrors = { rows: {} };

/** ITM-004: one name per line, checked in a preview, then stored in one box all at once. */
export function BoxBatchForm({ householdId, initialBox, onSaved, onCancel }: Props) {
  const [box, setBox] = useState<ItemPlace | null>(initialBox);
  const [step, setStep] = useState<Step>('form');
  const [text, setText] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [category, setCategory] = useState<ItemCategory>('OTHER');
  const [errors, setErrors] = useState<BatchErrors>(noErrors);
  const [error, setError] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const nextKey = useRef(0);
  const names = rows?.map((row) => row.name) ?? [];
  const dirty = !!text.trim() || !!rows || category !== 'OTHER' || (box?.id ?? null) !== (initialBox?.id ?? null);
  const touched = () => { setError(''); setConfirmDiscard(false); };

  const chooseBox = (next: ItemPlace) => {
    setBox(next);
    setStep('form');
    setErrors((current) => ({ ...current, box: undefined }));
    touched();
  };

  // ITM004_BTN_Parse
  const parse = () => {
    const parsed = parseItemNames(text);
    touched();
    if (!parsed.length) {
      setRows(null);
      setErrors({ ...noErrors, names: '등록할 물건 이름을 한 줄에 하나씩 입력해 주세요.' });
      return;
    }
    setRows(parsed.map((name) => ({ key: nextKey.current++, name })));
    setErrors({ ...validateBatch(parsed, box), box: undefined });
  };
  const editRow = (key: number, name: string) => {
    setRows((current) => current?.map((row) => (row.key === key ? { ...row, name } : row)) ?? null);
    touched();
  };
  const removeRow = (key: number) => {
    setRows((current) => current?.filter((row) => row.key !== key) ?? null);
    setErrors(noErrors);
    touched();
  };

  // ITM004_BTN_SaveAll: one command for every name; a retry of the same list reuses its request.
  const save = () => run(async () => {
    const found = validateBatch(names, box);
    setErrors(found);
    setError('');
    if (hasBatchErrors(found) || !box) return;
    const input = { householdId, locationId: box.id, names: names.map((name) => name.trim()), category };
    try {
      const receipt = await createItemsInBox(input, requestFor(pending, input));
      pending.current = null;
      onSaved(box.id, receipt.count);
    } catch (nextError) {
      setError(itemErrorMessage(nextError));
      if (isUnusableBoxError(nextError)) setBox(null);
    }
  });

  const pickCreatedBox = (locationId: string) => run(async () => {
    try {
      const location = await getLocation(householdId, locationId);
      chooseBox({ id: location.id, trail: trailOf(location) });
    } catch (nextError) {
      setStep('form');
      setError(locationErrorMessage(nextError));
    }
  });

  if (step === 'picking') {
    return <LocationBrowser householdId={householdId} mode={{
      kind: 'place', only: 'BOX', onSelect: chooseBox, onCancel: () => setStep('form'), onAdd: (parent) => setStep({ creating: parent }),
    }} />;
  }
  if (step !== 'form') {
    return <>
      <Heading>새 상자</Heading>
      <LocationForm householdId={householdId} initialParent={step.creating} initialKind="BOX"
        onSaved={(id) => void pickCreatedBox(id)} onCancel={() => setStep('form')} />
    </>;
  }

  const repeated = repeatedNames(names);
  return <>
    <Card>
      <Heading>대상 상자</Heading>
      <Body>{box ? `상자: ${formatItemPlace(box.trail)}` : '물건을 담을 상자를 아직 고르지 않았어요.'}</Body>
      {!!errors.box && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{errors.box}</Text>}
      <Button variant="outline" label={box ? '상자 바꾸기' : '상자 선택'} disabled={busy} onPress={() => setStep('picking')} />
      <Button variant="outline" label="새 상자 만들기" disabled={busy} onPress={() => setStep({ creating: null })} />
    </Card>
    <Card>
      <Heading>물건 이름</Heading>
      <Field label={`이름 목록 (한 줄에 하나, 최대 ${maxBatchItems}개)`} value={text} error={rows ? undefined : errors.names}
        onChangeText={(next) => { setText(next); touched(); }} multiline numberOfLines={6} textAlignVertical="top"
        style={{ height: 'auto', minHeight: 144 }} />
      <Button variant={rows ? 'outline' : 'primary'} label={rows ? '목록 다시 분석' : '목록 분석'} disabled={busy} onPress={parse} />
      {rows && <Body>목록을 바꿨다면 다시 분석해 주세요. 미리보기에서 고친 내용은 다시 분석하면 사라져요.</Body>}
    </Card>
    {rows && <Card>
      <Heading>{`미리보기 ${rows.length}개`}</Heading>
      {!!errors.names && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{errors.names}</Text>}
      {repeated.length > 0 && <Body>{`같은 이름이 여러 번 있어요: ${repeated.join(', ')}. 그대로 저장하면 각각 등록돼요.`}</Body>}
      {rows.map((row, index) => <View key={row.key} style={{ gap: 8 }}>
        <Field label={`${index + 1}번째 물건`} value={row.name} error={errors.rows[index]} maxLength={100}
          onChangeText={(name) => editRow(row.key, name)} />
        <Button variant="outline" label={`${index + 1}번째 물건 빼기`} disabled={busy} onPress={() => removeRow(row.key)} />
      </View>)}
      {rows.length === 0 && <Body>미리보기에 남은 물건이 없어요. 이름 목록을 다시 분석해 주세요.</Body>}
      <ChoiceGroup label="공통 분류" options={itemCategoryChoices} value={category} disabled={busy}
        onChange={(next) => { setCategory(next); touched(); }} />
      <Button label={busy ? '저장하는 중…' : `${rows.length}개 한꺼번에 저장`} disabled={busy || rows.length === 0} onPress={() => void save()} />
    </Card>}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    {confirmDiscard ? <Card>
      <Heading>작성 중인 목록을 버릴까요?</Heading>
      <Button variant="danger" label="버리고 나가기" onPress={onCancel} />
      <Button variant="outline" label="계속 작성" onPress={() => setConfirmDiscard(false)} />
    </Card> : <Button variant="outline" label="취소" disabled={busy} onPress={() => (dirty ? setConfirmDiscard(true) : onCancel())} />}
  </>;
}
