import { useRef, useState } from 'react';
import { Text } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { memberLabel, orderMembers } from '@/features/household/members';
import { useHouseholdMembers } from '@/features/household/useMembers';
import { ItemForm } from '@/features/items/ItemForm';
import { ItemList } from '@/features/items/ItemList';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { formatDay, householdToday } from '@/shared/dates';
import { errorText } from '@/shared/errors';
import { Body, Button, Card, ChoiceGroup, Field, Heading, MultiChoiceGroup } from '@/shared/ui/components';
import { DateField, laterDays, pastDays } from '@/shared/ui/DateField';
import {
  consumableErrorMessage, createConsumable, cycleUnitLabels, cycleUnits, draftNextDate, draftOfConsumable, isPlainHttp,
  isStaleConsumableError, maxCycleValue, maxReminders, newConsumableDraft, reminderChoices, reminderLabel, updateConsumable,
  validateConsumableDraft, type Consumable, type ConsumableDraft, type ConsumableFieldErrors, type ConsumableItemLink, type CycleUnit,
} from './consumables';
import { requestFor } from './useConsumables';

type Props = {
  householdId: string;
  /** Edit mode when present (CNS-002 EDIT); otherwise a new consumable, optionally for `initialItem` (ItemId). */
  consumable?: Consumable;
  initialItem?: ConsumableItemLink | null;
  /** Create mode: the name and cycle to start from (S23-C, a starter shortcut). */
  initialName?: string;
  initialCycle?: { value: number; unit: CycleUnit };
  /** CNS002_BTN_Save: CNS-003 of the saved consumable. */
  onSaved: (consumableId: string) => void;
  onCancel: () => void;
  /** Edit mode: replace the form with the latest stored copy. */
  onReload?: () => void;
};
type Step = 'form' | 'picking' | 'creating';

const unitChoices = cycleUnits.map((value) => ({ value, label: cycleUnitLabels[value] }));
const nextChoices = [{ value: 'AUTO', label: '자동 계산' }, { value: 'MANUAL', label: '직접 정하기' }] as const;
const noAssignee = 'NONE';

/** CNS-002: an item, a name, the last replacement and a cycle; the next date follows them unless set by hand. */
export function ConsumableForm({ householdId, consumable, initialItem = null, initialName = '', initialCycle, onSaved, onCancel, onReload }: Props) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const today = householdToday();
  const [baseline] = useState<ConsumableDraft>(() => (consumable ? draftOfConsumable(consumable) : {
    ...newConsumableDraft(today, initialItem), name: initialName,
    ...(initialCycle ? { cycleValue: String(initialCycle.value), cycleUnit: initialCycle.unit } : {}),
  }));
  const [draft, setDraft] = useState(baseline);
  const [manualNext, setManualNext] = useState(!!baseline.nextReplaceOn);
  const [step, setStep] = useState<Step>('form');
  const [errors, setErrors] = useState<ConsumableFieldErrors>({});
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const members = useHouseholdMembers(householdId);
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline);
  // An edited field drops its old message; the rest stay until the next save.
  const edit = (changes: Partial<ConsumableDraft>) => {
    setDraft((current) => ({ ...current, ...changes }));
    setErrors((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !(key in changes))));
    setConfirmDiscard(false);
  };
  const chooseItem = (item: ConsumableItemLink) => {
    edit({ item });
    setError('');
    setStep('form');
  };

  const active = orderMembers(members.members, me);
  // An assignee who has since left stays visible, so the choice can be changed.
  const departed = draft.assignee && members.status === 'ready' && !active.some((member) => member.user_id === draft.assignee) ? draft.assignee : null;
  const assigneeChoices = [
    { value: noAssignee, label: '지정 안 함' },
    ...active.map((member) => ({ value: member.user_id, label: memberLabel(member.user_id, me, names) })),
    ...(departed ? [{ value: departed, label: `${memberLabel(departed, me, names)} (가족 공간에서 나감)` }] : []),
  ];
  // A stored time outside the usual choices (set elsewhere) stays visible so it can be taken off.
  // P-04: with no assignee the creator is reminded; a creator who has left leaves nobody.
  const creatorGone = !!consumable && members.status === 'ready' && !active.some((member) => member.user_id === consumable.created_by);
  const reminderOptions = [...new Set([...reminderChoices, ...draft.reminders])].sort((a, b) => b - a)
    .map((days) => ({ value: String(days), label: reminderLabel(days) }));
  const computed = draftNextDate({ ...draft, nextReplaceOn: '' });
  const next = draftNextDate(draft);

  const save = () => run(async () => {
    const fieldErrors = validateConsumableDraft(draft, householdToday());
    setErrors(fieldErrors);
    setError('');
    if (Object.keys(fieldErrors).length) return;
    const values = { householdId, ...draft };
    try {
      if (consumable) {
        const input = { ...values, consumableId: consumable.consumable_id, expectedVersion: consumable.version };
        const receipt = await updateConsumable(input, requestFor(pending, input));
        pending.current = null;
        onSaved(receipt.consumable_id);
        return;
      }
      const receipt = await createConsumable(values, requestFor(pending, values));
      pending.current = null;
      onSaved(receipt.consumable_id);
    } catch (nextError) {
      setError(consumableErrorMessage(nextError));
      const reason = errorText(nextError);
      if (reason === 'ASSIGNEE_NOT_MEMBER') { setDraft((current) => ({ ...current, assignee: null })); members.retry(); }
      if (reason === 'ITEM_NOT_FOUND') setDraft((current) => ({ ...current, item: null }));
      setStale(!!consumable && isStaleConsumableError(nextError));
    }
  });

  if (step === 'picking') {
    return <>
      <Button variant="outline" label="목록에 없으면 새 물건 등록" onPress={() => setStep('creating')} />
      <ItemList householdId={householdId} mode={{
        kind: 'select', onSelect: (item) => chooseItem({ id: item.id, name: item.name }), onCancel: () => setStep('form'),
      }} />
    </>;
  }
  if (step === 'creating') {
    // CNS002_BTN_CreateItem: ITM-002, and the new item comes back here.
    return <>
      <Heading>새 물건 등록</Heading>
      <Body>저장하면 이 소모품의 관련 물건으로 바로 연결돼요.</Body>
      <ItemForm householdId={householdId} initialPlace={null} onSaved={() => setStep('form')} onCreated={chooseItem} onCancel={() => setStep('form')} />
    </>;
  }

  return <Card>
    <Body>{draft.item ? `관련 물건: ${draft.item.name}` : '관련 물건을 아직 고르지 않았어요.'}</Body>
    {!!errors.item && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{errors.item}</Text>}
    <Button variant="outline" label={draft.item ? '관련 물건 바꾸기' : '물건 선택'} disabled={busy} onPress={() => setStep('picking')} />
    {!draft.item && <Button variant="outline" label="새 물건 등록" disabled={busy} onPress={() => setStep('creating')} />}
    <Field label="소모품 이름 (예: 정수기 필터)" value={draft.name} onChangeText={(name) => edit({ name })} error={errors.name} maxLength={100} />
    <DateField label="최근 교체일 (예: 2026-12-01)" value={draft.lastReplacedOn} onChangeText={(lastReplacedOn) => edit({ lastReplacedOn })}
      error={errors.lastReplacedOn} presets={pastDays(today)} today={today} max={today} disabled={busy} />
    <Field label={`교체 주기 (1~${maxCycleValue})`} value={draft.cycleValue} onChangeText={(cycleValue) => edit({ cycleValue })} error={errors.cycleValue}
      keyboardType="number-pad" maxLength={3} />
    <ChoiceGroup label="주기 단위" options={unitChoices} value={draft.cycleUnit} onChange={(cycleUnit: CycleUnit) => edit({ cycleUnit })} disabled={busy} />
    <ChoiceGroup label="다음 교체일" options={nextChoices} value={manualNext ? 'MANUAL' : 'AUTO'} disabled={busy} onChange={(value) => {
      const manual = value === 'MANUAL';
      setManualNext(manual);
      edit({ nextReplaceOn: manual ? computed ?? '' : '' });
    }} />
    {manualNext
      ? <DateField label="다음 교체일 (예: 2027-03-01)" value={draft.nextReplaceOn} onChangeText={(nextReplaceOn) => edit({ nextReplaceOn })}
        error={errors.nextReplaceOn} presets={laterDays(today, [1, 3, 6, 12])} today={today} disabled={busy} />
      : <Body>{computed ? `다음 교체일: ${formatDay(computed, today)} (최근 교체일 + 주기, 없는 날짜는 그달 말일)` : '최근 교체일과 주기를 입력하면 다음 교체일을 계산해요.'}</Body>}
    {manualNext && !!next && !!computed && next !== computed && <Body>{`자동 계산이라면 ${formatDay(computed, today)}이에요. 교체를 기록하면 다시 주기대로 계산해요.`}</Body>}
    {members.status === 'ready' && <ChoiceGroup label="담당자 (선택)" options={assigneeChoices} value={draft.assignee ?? noAssignee} disabled={busy}
      onChange={(value) => edit({ assignee: value === noAssignee ? null : value })} />}
    {members.status === 'loading' && <Body>가족 목록을 불러오고 있어요.</Body>}
    {members.status === 'error' && <>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{members.error}</Text>
      <Button variant="outline" label="가족 목록 다시 불러오기" onPress={members.retry} />
    </>}
    {!draft.assignee && <Body>{creatorGone
      ? '등록한 사람이 가족 공간을 나가서 담당자가 없으면 알림 받을 사람이 없어요. 담당자를 정해 주세요.'
      : '담당자를 정하지 않으면 등록한 사람에게 알려요.'}</Body>}
    <MultiChoiceGroup label={`알림 시점 (${maxReminders}개까지)`} options={reminderOptions} values={draft.reminders.map(String)} disabled={busy}
      error={errors.reminders} onChange={(values) => edit({ reminders: values.map(Number).sort((a, b) => a - b) })} />
    <Body>{draft.reminders.length ? '알림은 고른 날 오전 9시에 알림 받는 사람에게 보내요.' : '알림을 고르지 않으면 목록에서만 교체 시기를 보여 줘요.'}</Body>
    <Field label="규격 (선택, 예: HF-200)" value={draft.modelNumber} onChangeText={(modelNumber) => edit({ modelNumber })} error={errors.modelNumber} maxLength={100} />
    <Field label="재구매 링크 (선택, https://…)" value={draft.purchaseUrl} onChangeText={(purchaseUrl) => edit({ purchaseUrl })} error={errors.purchaseUrl}
      maxLength={2000} autoCapitalize="none" keyboardType="url" />
    {isPlainHttp(draft.purchaseUrl) && !errors.purchaseUrl && <Body>보안 연결(https)이 아닌 주소예요. 가능하면 https 주소를 넣어 주세요.</Body>}
    {!draft.purchaseUrl.trim() && <Body>비워 둬도 상세 화면에서 이름·규격으로 쿠팡 최저가를 찾을 수 있어요.</Body>}
    <Field label="메모 (선택)" value={draft.description} onChangeText={(description) => edit({ description })} error={errors.description}
      multiline numberOfLines={4} maxLength={1000} textAlignVertical="top" style={{ height: 'auto', minHeight: 96 }} />
    <Button label={busy ? '저장하는 중…' : '저장'} disabled={busy || stale} onPress={() => void save()} />
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    {stale && onReload && <Button variant="outline" label="최신 내용 다시 불러오기" onPress={onReload} />}
    {confirmDiscard ? <>
      <Heading>작성 중인 내용을 버릴까요?</Heading>
      <Button variant="danger" label="버리고 나가기" onPress={onCancel} />
      <Button variant="outline" label="계속 작성" onPress={() => setConfirmDiscard(false)} />
    </> : <Button variant="outline" label="취소" disabled={busy} onPress={() => (dirty ? setConfirmDiscard(true) : onCancel())} />}
  </Card>;
}
