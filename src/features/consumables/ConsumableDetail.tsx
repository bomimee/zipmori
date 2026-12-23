import { useRef, useState } from 'react';
import { Linking, Text } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { memberLabel } from '@/features/household/members';
import { formatItemPlace } from '@/features/items/items';
import { addHeartNotice } from '@/features/stickers/heartNotice';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { formatDay, householdMoment, householdToday, isCalendarDate } from '@/shared/dates';
import { Body, Button, Card, Feedback, Heading, StatusMessage } from '@/shared/ui/components';
import { DateField, pastDays } from '@/shared/ui/DateField';
import {
  consumableErrorMessage, consumableStatusLabels, coupangSearchUrl, dDay, deleteConsumable, describeCycle, describeReminders, describeReminderTo, isPlainHttp,
  isStaleConsumableError, nextReplaceDate, replaceConsumable, shopSearchWords, type Consumable,
} from './consumables';
import { requestFor, useConsumableDetail, useConsumableHistory } from './useConsumables';

type Props = {
  householdId: string;
  consumableId: string;
  refreshSignal?: number;
  /** CNS003_BTN_Edit: CNS-002 EDIT. */
  onEdit: (consumable: Consumable) => void;
  /** CNS003_BTN_OpenItem: ITM-003. */
  onOpenItem: (itemId: string) => void;
  /** A task for the replacement, linked to the item (TSK-002 ItemId); completing it does not replace (D-09). */
  onAddTask: (consumable: Consumable) => void;
  /** Leave the screen: deleted here or no longer available. */
  onClose: () => void;
};

/** CNS-003: the schedule, product details and history of one consumable, with replacement and delete. */
export function ConsumableDetail({ householdId, consumableId, refreshSignal = 0, onEdit, onOpenItem, onAddTask, onClose }: Props) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const [reload, setReload] = useState(0);
  const signal = refreshSignal + reload;
  const detail = useConsumableDetail(householdId, consumableId, signal);
  const history = useConsumableHistory(householdId, consumableId, signal);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const refresh = () => setReload((value) => value + 1);
  const consumable = detail.consumable;

  if (detail.status === 'loading') return <Feedback state="loading" />;
  if (!consumable) {
    return <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{detail.error}</Text>
      {detail.missing ? <Button label="소모품 목록으로" onPress={onClose} /> : <Button label="다시 시도" onPress={detail.retry} />}
    </Card>;
  }

  const today = householdToday();
  const url = consumable.purchase_url;
  // CNS003_BTN_Buy opens only a stored web address; S22-K's search needs none, so a link stays optional.
  const open = async (address: string, failed: string) => {
    setError('');
    try {
      await Linking.openURL(address);
    } catch {
      setError(failed);
    }
  };
  const facts = [
    `다음 교체: ${formatDay(consumable.next_replace_on, today)} · ${dDay(consumable.days_left)} · ${consumableStatusLabels[consumable.status]}`,
    `최근 교체: ${formatDay(consumable.last_replaced_on, today)}`,
    `교체 주기: ${describeCycle(consumable.cycle_value, consumable.cycle_unit)}`,
    `보관 위치: ${formatItemPlace(consumable.location_path)}`,
    `담당: ${consumable.assignee_id ? memberLabel(consumable.assignee_id, me, names) : '지정 안 함'}`,
    `알림 받는 사람: ${describeReminderTo(consumable, me, names)}`,
    consumable.reminders.length ? `알림: ${describeReminders(consumable.reminders)} 오전 9시` : '알림: 없음',
    consumable.model_number && `규격: ${consumable.model_number}`,
  ].filter((fact): fact is string => !!fact);

  return <>
    <Card>
      <Heading>{consumable.name}</Heading>
      {facts.map((fact) => <Body key={fact}>{fact}</Body>)}
      <Button variant="outline" label={`관련 물건: ${consumable.item_name}`} onPress={() => onOpenItem(consumable.item_id)} />
      <Button variant="outline" label="쿠팡에서 최저가 검색" accessibilityLabel={`쿠팡에서 최저가 검색: ${shopSearchWords(consumable)}`}
        onPress={() => void open(coupangSearchUrl(shopSearchWords(consumable)), '쿠팡을 열지 못했어요. 잠시 뒤 다시 시도해 주세요.')} />
      {!!url && <>
        <Button variant="outline" label="구매 링크 열기" onPress={() => void open(url, '구매 링크를 열지 못했어요. 설정 변경에서 주소를 확인해 주세요.')} />
        {isPlainHttp(url) && <Body>보안 연결(https)이 아닌 주소예요. 열기 전에 주소를 확인해 주세요.</Body>}
      </>}
      {!!consumable.description && <Body>{consumable.description}</Body>}
      {!consumable.reminder_to && <Body>담당자도 등록한 사람도 가족 공간에 없어 알림을 보낼 사람이 없어요. 설정 변경에서 담당자를 정해 주세요.</Body>}
      {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
      {!!message && <StatusMessage>{message}</StatusMessage>}
    </Card>
    {/* Keyed by what they act on: a new round or version starts them afresh (S22-J: a reload keeps this screen mounted). */}
    <Replace key={consumable.round} householdId={householdId} consumable={consumable} today={today}
      onDone={(text) => { setError(''); setMessage(text); addHeartNotice(householdId, text, 'CONSUMABLE', setMessage); refresh(); }}
      onStale={(text) => { setMessage(''); setError(text); refresh(); }} />
    <Card>
      <Heading>교체 이력</Heading>
      {history.status === 'loading' && <Body>이력을 불러오고 있어요.</Body>}
      {history.status === 'error' && <>
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{history.error}</Text>
        <Button variant="outline" label="이력 다시 불러오기" onPress={history.retry} />
      </>}
      {history.status === 'ready' && !history.history.length && <Body>아직 교체 기록이 없어요.</Body>}
      {history.history.map((entry) => <Body key={entry.replacement_id}>
        {`${formatDay(entry.replaced_on, today)} 교체 (예정 ${formatDay(entry.scheduled_on, today)}) · ${memberLabel(entry.replaced_by, me, names)} · 기록 ${householdMoment(entry.created_at)}`}
      </Body>)}
    </Card>
    <Card>
      <Button variant="outline" label="설정 변경" onPress={() => onEdit(consumable)} />
      <Button variant="outline" label="교체 할 일 만들기" onPress={() => onAddTask(consumable)} />
      <Body>할 일을 완료해도 교체 기록은 따로 남겨야 해요. 교체한 뒤 이 화면에서 교체 완료를 눌러 주세요.</Body>
    </Card>
    <ConsumableDelete key={consumable.version} householdId={householdId} consumable={consumable} onDeleted={onClose}
      onStale={(text) => { setMessage(''); setError(text); refresh(); }} />
  </>;
}

// CNS003_BTN_Replace: the actual day (today by default), checked against the round shown.
function Replace({ householdId, consumable, today, onDone, onStale }: {
  householdId: string; consumable: Consumable; today: string; onDone: (message: string) => void; onStale: (message: string) => void;
}) {
  const [day, setDay] = useState(today);
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const value = day.trim();
  const valid = isCalendarDate(value) && value <= today && value >= consumable.last_replaced_on;
  const replace = () => run(async () => {
    if (!isCalendarDate(value)) { setError('실제 교체일을 2026-12-01 형식으로 입력해 주세요.'); return; }
    if (value > today) { setError('교체일은 오늘이나 지난 날짜로 입력해 주세요.'); return; }
    if (value < consumable.last_replaced_on) { setError('실제 교체일은 최근 교체일보다 앞설 수 없어요. 날짜를 다시 확인해 주세요.'); return; }
    setError('');
    const input = { householdId, consumableId: consumable.consumable_id, expectedRound: consumable.round, replacedOn: value };
    try {
      const receipt = await replaceConsumable(input, requestFor(pending, input));
      pending.current = null;
      onDone(`교체를 기록했어요. 다음 교체일은 ${formatDay(receipt.next_replace_on, today)}이에요.`);
    } catch (nextError) {
      if (isStaleConsumableError(nextError)) onStale(consumableErrorMessage(nextError));
      else setError(consumableErrorMessage(nextError));
    }
  });
  return <Card>
    <Heading>교체 완료</Heading>
    <DateField label="실제 교체일 (예: 2026-12-01)" value={day} onChangeText={(text) => { setDay(text); setError(''); }}
      presets={pastDays(today).slice(0, 3)} today={today} min={consumable.last_replaced_on} max={today} disabled={busy} />
    {valid && <Body>{`기록하면 다음 교체일은 ${formatDay(nextReplaceDate(value, consumable.cycle_value, consumable.cycle_unit), today)}이 돼요.`}</Body>}
    <Button label={busy ? '기록하는 중…' : '교체 완료'} disabled={busy} onPress={() => void replace()} />
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
  </Card>;
}

// A stale copy is reported to the detail, which re-reads it; the cards restart with the copy it reads.
function ConsumableDelete({ householdId, consumable, onDeleted, onStale }: {
  householdId: string; consumable: Consumable; onDeleted: () => void; onStale: (message: string) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const remove = () => run(async () => {
    const input = { householdId, consumableId: consumable.consumable_id, expectedVersion: consumable.version };
    setError('');
    try {
      await deleteConsumable(input, requestFor(pending, input));
      pending.current = null;
      onDeleted();
    } catch (nextError) {
      if (isStaleConsumableError(nextError)) onStale(consumableErrorMessage(nextError));
      else setError(consumableErrorMessage(nextError));
    }
  });
  return <Card>
    <Heading>관리 삭제</Heading>
    {confirming ? <>
      <Body>{`'${consumable.name}' 관리를 삭제할까요? 목록과 알림에서 사라지고, 교체 이력은 기록으로 남아요.`}</Body>
      <Button variant="danger" label={busy ? '삭제하는 중…' : '삭제 확정'} disabled={busy} onPress={() => void remove()} />
      <Button variant="outline" label="삭제 취소" disabled={busy} onPress={() => { setConfirming(false); setError(''); }} />
    </> : <Button variant="danger" label="소모품 관리 삭제" onPress={() => setConfirming(true)} />}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
  </Card>;
}
