import { useRef, useState } from 'react';
import { Text } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { memberLabel, orderMembers } from '@/features/household/members';
import { useHouseholdMembers } from '@/features/household/useMembers';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { addDays, addMonths, householdToday } from '@/shared/dates';
import { errorText } from '@/shared/errors';
import { reminderLabel } from '@/shared/reminders';
import { Body, Button, Card, ChoiceGroup, Field, Heading, MultiChoiceGroup } from '@/shared/ui/components';
import { DateField } from '@/shared/ui/DateField';
import {
  birthdayErrorMessage, birthdayTitle, deadlineOfBirthday, describeBirthdayDay, describeBirthdayReaders, draftOfBirthday, newBirthdayDraft,
  outsideHousehold, validateBirthdayDraft, type BirthdayDraft, type BirthdayFieldErrors,
} from './birthdays';
import { DeadlineDelete } from './DeadlineForm';
import {
  createDeadline, deadlineReminderChoices, isStaleDeadlineError, maxDeadlineReminders, updateDeadline, type Deadline,
} from './deadlines';
import { requestFor } from './useDeadlines';

type Props = {
  householdId: string;
  /** Edit mode when present; otherwise a new birthday registered by the caller. */
  deadline?: Deadline;
  /** Saved: EXP-003 of the birthday. */
  onSaved: (deadlineId: string) => void;
  onCancel: () => void;
  /** Deleted (edit mode): back to EXP-001. */
  onDeleted?: () => void;
  /** Edit mode: replace the form with the latest stored copy. */
  onReload?: () => void;
  /** Create mode: the day to start from (CAL-001 on a chosen day). */
  initialDay?: string;
};

const yearlyChoices = [{ value: 'YEARLY', label: '네, 같은 날' }, { value: 'CHANGES', label: '아니요 (음력 등)' }] as const;

/**
 * S23-F: whose birthday, what to call it, when, and when to remind. Who sees it is not chosen but follows from whose
 * it is, and is said before saving (P-05): a member's birthday is kept from that member.
 */
export function BirthdayForm({ householdId, deadline, onSaved, onCancel, onDeleted, onReload, initialDay = '' }: Props) {
  const { session } = useAuth();
  const me = session?.user.id ?? null;
  const names = useMemberNames();
  const today = householdToday();
  // D-11: who it is about decides who reads it, so only the one who registered it changes that. Another editor keeps
  // it as stored, and what someone else can edit at all is a birthday the whole family reads.
  const fixed = deadline && !deadline.can_share ? deadline : undefined;
  const [baseline] = useState<BirthdayDraft>(() => (deadline ? draftOfBirthday(deadline) : { ...newBirthdayDraft(), day: initialDay }));
  const [draft, setDraft] = useState(baseline);
  const [errors, setErrors] = useState<BirthdayFieldErrors>({});
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const members = useHouseholdMembers(householdId);
  const ready = members.status === 'ready';
  const activeIds = orderMembers(members.members, me ?? undefined).map((member) => member.user_id);
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline);
  const label = (id: string) => memberLabel(id, me ?? undefined, names);

  // An edited field drops its old message; the rest stay until the next save.
  const edit = (changes: Partial<BirthdayDraft>) => {
    setDraft((current) => ({ ...current, ...changes }));
    setErrors((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !(key in changes))));
    setConfirmDiscard(false);
  };
  // The name follows the person chosen as long as it is empty or still the name offered for the one before.
  const offered = (who: string | null) => (who && names.has(who) ? birthdayTitle(label(who)) : '');
  const chooseWho = (who: string) => {
    const untouched = !draft.name.trim() || draft.name === offered(draft.who);
    edit(untouched ? { who, name: offered(who) } : { who });
  };

  const left = ready && draft.who && draft.who !== outsideHousehold && !activeIds.includes(draft.who) ? draft.who : null;
  const whoChoices = [
    ...activeIds.filter((id) => id !== me).map((id) => ({ value: id, label: label(id) })),
    { value: outsideHousehold, label: '가족 공간에 없는 사람' },
    ...(left ? [{ value: left, label: `${label(left)} (가족 공간에서 나감)` }] : []),
  ];
  // A stored time outside the usual choices stays visible so it can be taken off.
  const reminderOptions = [...new Set([...deadlineReminderChoices, ...draft.reminders])].sort((a, b) => b - a)
    .map((days) => ({ value: String(days), label: reminderLabel(days) }));
  const dayNote = describeBirthdayDay(draft, today);
  // What another editor keeps is read by the whole family, whoever it names.
  const who = fixed ? outsideHousehold : draft.who;

  const save = () => run(async () => {
    const saving = { ownerId: me, activeMembers: activeIds, today, fixed };
    const fieldErrors = validateBirthdayDraft(draft, { ...saving, storedDay: deadline?.expires_on });
    setErrors(fieldErrors);
    setError('');
    if (Object.keys(fieldErrors).length) return;
    const values = { householdId, ...deadlineOfBirthday(draft, saving) };
    try {
      if (deadline) {
        const input = { ...values, deadlineId: deadline.deadline_id, expectedVersion: deadline.version };
        const receipt = await updateDeadline(input, requestFor(pending, input));
        pending.current = null;
        onSaved(receipt.deadline_id);
        return;
      }
      const receipt = await createDeadline(values, requestFor(pending, values));
      pending.current = null;
      onSaved(receipt.deadline_id);
    } catch (nextError) {
      setError(birthdayErrorMessage(nextError));
      if (['TARGET_NOT_MEMBER', 'SELECTED_NOT_MEMBER'].includes(errorText(nextError))) members.retry();
      setStale(!!deadline && isStaleDeadlineError(nextError));
    }
  });

  return <>
    <Card>
      {fixed
        ? <Body>{`누구의 생일: ${fixed.target_member_id ? label(fixed.target_member_id) : '가족 공간에 없는 사람'} (등록한 사람만 바꿀 수 있어요)`}</Body>
        : ready && <ChoiceGroup label="누구의 생일인가요?" options={whoChoices} value={draft.who ?? ''} error={errors.who} disabled={busy}
          onChange={chooseWho} />}
      {!deadline && <Body>내 생일은 여기서 등록하지 않아요. 다른 가족이 등록해야 준비하는 모습이 나에게 보이지 않아요.</Body>}
      <Field label="생일 이름 (예: 엄마 생일)" value={draft.name} onChangeText={(name) => edit({ name })} error={errors.name} maxLength={100} />
      <ChoiceGroup label="해마다 같은 날인가요?" options={yearlyChoices} value={draft.yearly ? 'YEARLY' : 'CHANGES'} disabled={busy}
        onChange={(value) => edit({ yearly: value === 'YEARLY' })} />
      <DateField label="생일 날짜 (예: 2027-05-03)" value={draft.day} onChangeText={(day) => edit({ day })} error={errors.day}
        today={today} min={today} max={draft.yearly ? addDays(addMonths(today, 12), -1) : undefined} disabled={busy} />
      {!!dayNote && <Body>{dayNote}</Body>}
      <Body>{draft.yearly ? '생일이 지나면 다음 해 같은 날로 자동으로 넘어가요.' : '생일이 지나면 다음 생일 날짜를 직접 정해 주세요.'}</Body>
      <MultiChoiceGroup label={`미리 알림 (${maxDeadlineReminders}개까지)`} options={reminderOptions} values={draft.reminders.map(String)} disabled={busy}
        error={errors.reminders} onChange={(values) => edit({ reminders: values.map(Number).sort((a, b) => a - b) })} />
      <Body>{draft.reminders.length ? '고른 날 오전 9시에, 이 생일을 보는 가족에게 알려요. 생일인 사람에게는 보내지 않아요.'
        : '알림을 고르지 않으면 목록과 달력에서만 보여요.'}</Body>
      <Field label="메모 (선택, 예: 갖고 싶어 한 것)" value={draft.memo} onChangeText={(memo) => edit({ memo })} error={errors.memo}
        multiline numberOfLines={4} maxLength={1000} textAlignVertical="top" style={{ height: 'auto', minHeight: 96 }} />
    </Card>
    <Card>
      <Heading>누가 보나요</Heading>
      {ready && describeBirthdayReaders(who, me, activeIds, me ?? undefined, names).map((line) => <Body key={line}>{line}</Body>)}
      {members.status === 'loading' && <Body>가족 목록을 불러오고 있어요.</Body>}
      {members.status === 'error' && <>
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{members.error}</Text>
        <Button variant="outline" label="가족 목록 다시 불러오기" onPress={members.retry} />
      </>}
      <Body>푸시 알림에는 생일 이름을 보이지 않고 일반 안내 문구로 보내요.</Body>
    </Card>
    <Card>
      <Button label={busy ? '저장하는 중…' : '저장'} disabled={busy || stale || !ready} onPress={() => void save()} />
      {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
      {stale && onReload && <Button variant="outline" label="최신 내용 다시 불러오기" onPress={onReload} />}
      {confirmDiscard ? <>
        <Heading>작성 중인 내용을 버릴까요?</Heading>
        <Button variant="danger" label="버리고 나가기" onPress={onCancel} />
        <Button variant="outline" label="계속 작성" onPress={() => setConfirmDiscard(false)} />
      </> : <Button variant="outline" label="취소" disabled={busy} onPress={() => (dirty ? setConfirmDiscard(true) : onCancel())} />}
    </Card>
    {deadline && onDeleted && <DeadlineDelete householdId={householdId} deadline={deadline} onDeleted={onDeleted}
      onStale={(text) => { setError(text); setStale(true); }} />}
  </>;
}
