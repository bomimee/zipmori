import { useRef, useState } from 'react';
import { Text } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { memberLabel, orderMembers } from '@/features/household/members';
import { useHouseholdMembers } from '@/features/household/useMembers';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { formatDay, householdToday, isCalendarDate } from '@/shared/dates';
import { errorText } from '@/shared/errors';
import { reminderLabel } from '@/shared/reminders';
import { Body, Button, Card, ChoiceGroup, Field, Heading, MultiChoiceGroup } from '@/shared/ui/components';
import { DateField, laterDays } from '@/shared/ui/DateField';
import { birthdayErrorMessage } from './birthdays';
import {
  allowedAssignees, createDeadline, deadlineCategoryLabels, deadlineErrorMessage, deadlineReminderChoices, deleteDeadline,
  draftOfDeadline, expiryCategories, isStaleDeadlineError, maxDeadlineReminders, maxRepeatValue, newDeadlineDraft, repeatUnitLabels, repeatUnits,
  updateDeadline, validateDeadlineDraft, visibilities, visibilityDescriptions, visibilityLabels, type Deadline, type DeadlineCategory,
  type DeadlineDraft, type DeadlineFieldErrors, type ExpiryCategory, type RepeatUnit, type Visibility,
} from './deadlines';
import { requestFor } from './useDeadlines';

type Props = {
  householdId: string;
  /** Edit mode when present (EXP-002 EDIT); otherwise a new deadline owned by the caller. */
  deadline?: Deadline;
  /** EXP002_BTN_Save: EXP-003 of the saved deadline. */
  onSaved: (deadlineId: string) => void;
  onCancel: () => void;
  /** EXP002_BTN_Delete (edit mode): back to EXP-001. */
  onDeleted?: () => void;
  /** Edit mode: replace the form with the latest stored copy. */
  onReload?: () => void;
  /** Create mode: the expiry date to start from (CAL001_BTN_Add on a chosen day). */
  initialExpiresOn?: string;
  /** Create mode: the name and category to start from (S23-C, a starter shortcut). */
  initialTitle?: string;
  initialCategory?: ExpiryCategory;
};

// A birthday has its own form (S23-F), so it is not among the categories offered here.
const categoryChoices = expiryCategories.map((value) => ({ value, label: deadlineCategoryLabels[value] }));
const visibilityChoices = visibilities.map((value) => ({ value, label: visibilityLabels[value] }));
const unitChoices = repeatUnits.map((value) => ({ value, label: repeatUnitLabels[value] }));
const repeatChoices = [{ value: 'OFF', label: '반복 안 함' }, { value: 'ON', label: '반복' }] as const;
const nobody = 'NONE';

/** EXP-002: what expires and when, who it is about, who renews it, when to remind, and who can see it (P-05). */
export function DeadlineForm({ householdId, deadline, onSaved, onCancel, onDeleted, onReload, initialExpiresOn = '', initialTitle = '', initialCategory }: Props) {
  const { session } = useAuth();
  const me = session?.user.id ?? null;
  const names = useMemberNames();
  const today = householdToday();
  const ownerId = deadline ? deadline.owner_id : me;
  // D-11: the ACL is the owner's; a member editing a shared deadline sees it but cannot change it.
  const canShare = deadline ? deadline.can_share : true;
  const [baseline] = useState<DeadlineDraft>(() => (deadline ? draftOfDeadline(deadline)
    : { ...newDeadlineDraft(me), expiresOn: initialExpiresOn, title: initialTitle, category: initialCategory ?? null }));
  const [draft, setDraft] = useState(baseline);
  const [errors, setErrors] = useState<DeadlineFieldErrors>({});
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [stale, setStale] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const members = useHouseholdMembers(householdId);
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline);
  const active = orderMembers(members.members, me ?? undefined);
  const activeIds = active.map((member) => member.user_id);
  const ready = members.status === 'ready';

  // An edited field drops its old message; the rest stay until the next save.
  const edit = (changes: Partial<DeadlineDraft>) => {
    setDraft((current) => ({ ...current, ...changes }));
    setErrors((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !(key in changes))));
    setConfirmDiscard(false);
  };
  // D-10: a narrower ACL can leave the assignee unable to read it, so the choice is taken off at once.
  const editAccess = (changes: Pick<Partial<DeadlineDraft>, 'visibility' | 'members'>) => {
    const next = { ...draft, ...changes };
    const keep = !draft.assignee || !ready || allowedAssignees(next, ownerId, activeIds).includes(draft.assignee);
    edit(keep ? changes : { ...changes, assignee: null });
    setNote(keep ? '' : `${memberLabel(draft.assignee, me ?? undefined, names)}은(는) 새 공개 범위에서 볼 수 없어 담당 지정을 풀었어요.`);
  };

  const label = (id: string) => memberLabel(id, me ?? undefined, names);
  const departed = (id: string | null) => (id && ready && !activeIds.includes(id) ? id : null);
  const gone = (id: string) => `${label(id)} (가족 공간에서 나감)`;
  const targetLeft = departed(draft.target);
  const targetChoices = [
    { value: nobody, label: '지정 안 함' },
    ...active.map((member) => ({ value: member.user_id, label: label(member.user_id) })),
    ...(targetLeft ? [{ value: targetLeft, label: gone(targetLeft) }] : []),
  ];
  const assigneeLeft = departed(draft.assignee);
  const assigneeChoices = [
    { value: nobody, label: '지정 안 함' },
    ...allowedAssignees(draft, ownerId, activeIds).map((id) => ({ value: id, label: label(id) })),
    ...(assigneeLeft ? [{ value: assigneeLeft, label: gone(assigneeLeft) }] : []),
  ];
  const memberChoices = active.filter((member) => member.user_id !== ownerId)
    .map((member) => ({ value: member.user_id, label: label(member.user_id) }));
  // A stored time outside the usual choices (set elsewhere) stays visible so it can be taken off.
  const reminderOptions = [...new Set([...deadlineReminderChoices, ...draft.reminders])].sort((a, b) => b - a)
    .map((days) => ({ value: String(days), label: reminderLabel(days) }));
  const expires = draft.expiresOn.trim();
  const narrowing = !!deadline && draft.visibility !== 'HOUSEHOLD'
    && (deadline.visibility === 'HOUSEHOLD' || deadline.members.some((id) => draft.visibility === 'PRIVATE' || !draft.members.includes(id)));
  const reminderTo = draft.assignee ?? ownerId;

  const save = () => run(async () => {
    const fieldErrors = validateDeadlineDraft(draft, ownerId, ready ? activeIds : [...new Set([ownerId, draft.assignee, ...draft.members])]
      .filter((id): id is string => !!id));
    setErrors(fieldErrors);
    setError('');
    if (Object.keys(fieldErrors).length) return;
    const values = { householdId, ...draft };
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
      setError(deadlineErrorMessage(nextError));
      const reason = errorText(nextError);
      if (reason === 'ASSIGNEE_NOT_MEMBER' || reason === 'ASSIGNEE_NOT_ALLOWED') setDraft((current) => ({ ...current, assignee: null }));
      if (reason === 'TARGET_NOT_MEMBER') setDraft((current) => ({ ...current, target: null }));
      if (['ASSIGNEE_NOT_MEMBER', 'ASSIGNEE_NOT_ALLOWED', 'TARGET_NOT_MEMBER', 'SELECTED_NOT_MEMBER'].includes(reason)) members.retry();
      setStale(!!deadline && isStaleDeadlineError(nextError));
    }
  });

  return <>
    <Card>
      <ChoiceGroup label="카테고리" options={categoryChoices} value={draft.category ?? ''} error={errors.category} disabled={busy}
        onChange={(category: DeadlineCategory) => edit({ category })} />
      <Field label="기한 이름 (예: 자동차 보험)" value={draft.title} onChangeText={(title) => edit({ title })} error={errors.title} maxLength={100} />
      <DateField label="만료일 (예: 2027-03-01)" value={draft.expiresOn} onChangeText={(expiresOn) => edit({ expiresOn })} error={errors.expiresOn}
        presets={laterDays(today)} today={today} disabled={busy} />
      {isCalendarDate(expires) && <Body>{expires < today
        ? `${formatDay(expires, today)}은 지난 날짜예요. 만료됨으로 저장되고, 이미 지난 알림은 보내지 않아요.`
        : `만료일: ${formatDay(expires, today)}`}</Body>}
      {ready && <ChoiceGroup label="대상 가족 (선택, 누구에 관한 것인지)" options={targetChoices} value={draft.target ?? nobody} disabled={busy}
        onChange={(value) => edit({ target: value === nobody ? null : value })} />}
      <ChoiceGroup label="반복" options={repeatChoices} value={draft.repeatEnabled ? 'ON' : 'OFF'} disabled={busy}
        onChange={(value) => edit({ repeatEnabled: value === 'ON' })} />
      {draft.repeatEnabled && <>
        <Field label={`반복 주기 (1~${maxRepeatValue})`} value={draft.repeatValue} onChangeText={(repeatValue) => edit({ repeatValue })}
          error={errors.repeatValue} keyboardType="number-pad" maxLength={3} />
        <ChoiceGroup label="반복 단위" options={unitChoices} value={draft.repeatUnit} disabled={busy} onChange={(repeatUnit: RepeatUnit) => edit({ repeatUnit })} />
        <Body>갱신할 때 이 주기로 다음 만료일을 제안해요. 새 만료일은 직접 확인하고 저장해요.</Body>
      </>}
      <MultiChoiceGroup label={`알림 시점 (${maxDeadlineReminders}개까지)`} options={reminderOptions} values={draft.reminders.map(String)} disabled={busy}
        error={errors.reminders} onChange={(values) => edit({ reminders: values.map(Number).sort((a, b) => a - b) })} />
      <Body>{draft.reminders.length ? '알림은 고른 날 오전 9시에 알림 받는 사람에게 보내요.' : '알림을 고르지 않으면 목록에서만 만료 시기를 보여 줘요.'}</Body>
      <Field label="메모 (선택)" value={draft.description} onChangeText={(description) => edit({ description })} error={errors.description}
        multiline numberOfLines={4} maxLength={1000} textAlignVertical="top" style={{ height: 'auto', minHeight: 96 }} />
    </Card>
    <Card>
      <Heading>공개 범위와 담당</Heading>
      {canShare
        ? <ChoiceGroup label="공개 범위" options={visibilityChoices} value={draft.visibility} disabled={busy}
          onChange={(visibility: Visibility) => editAccess({ visibility, members: visibility === 'SELECTED' ? draft.members : [] })} />
        : <Body>{`공개 범위: ${visibilityLabels[draft.visibility]} (등록한 사람만 바꿀 수 있어요)`}</Body>}
      <Body>{visibilityDescriptions[draft.visibility]}</Body>
      {canShare && draft.visibility === 'SELECTED' && (ready
        ? memberChoices.length
          ? <MultiChoiceGroup label="함께 볼 가족" options={memberChoices} values={draft.members} disabled={busy} error={errors.members}
            onChange={(values) => editAccess({ members: values })} />
          : <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{errors.members ?? '함께 볼 다른 가족이 없어요. 가족을 초대하거나 나만 보기를 골라 주세요.'}</Text>
        : null)}
      {narrowing && <Body>볼 수 없게 되는 가족은 이 만료일의 준비 할 일 담당에서도 빠져요. 끝낸 할 일 기록은 남아요.</Body>}
      {ready && <ChoiceGroup label="갱신 담당자 (볼 수 있는 사람 중에서)" options={assigneeChoices} value={draft.assignee ?? nobody} disabled={busy}
        error={errors.assignee} onChange={(value) => edit({ assignee: value === nobody ? null : value })} />}
      {!!note && <Text role="status" accessibilityLiveRegion="polite">{note}</Text>}
      {members.status === 'loading' && <Body>가족 목록을 불러오고 있어요.</Body>}
      {members.status === 'error' && <>
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{members.error}</Text>
        <Button variant="outline" label="가족 목록 다시 불러오기" onPress={members.retry} />
      </>}
      {ready && <Body>{reminderTo && activeIds.includes(reminderTo)
        ? `알림 받는 사람: ${label(reminderTo)}${draft.assignee ? '' : ' (등록한 사람)'}`
        : '담당자도 등록한 사람도 가족 공간에 없어 알림 받을 사람이 없어요. 담당자를 정해 주세요.'}</Body>}
      {draft.visibility !== 'HOUSEHOLD' && <Body>알림에는 항목 이름을 보이지 않고 일반 안내 문구로 보내요.</Body>}
    </Card>
    <Card>
      <Button label={busy ? '저장하는 중…' : '저장'} disabled={busy || stale} onPress={() => void save()} />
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

/** EXP002_BTN_Delete / EXP003_BTN_Delete: confirm, then a logical delete of the version read. A birthday is called one. */
export function DeadlineDelete({ householdId, deadline, onDeleted, onStale }: {
  householdId: string; deadline: Deadline; onDeleted: () => void; onStale: (message: string) => void;
}) {
  const birthday = deadline.category === 'BIRTHDAY';
  const describe = birthday ? birthdayErrorMessage : deadlineErrorMessage;
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const remove = () => run(async () => {
    const input = { householdId, deadlineId: deadline.deadline_id, expectedVersion: deadline.version };
    setError('');
    try {
      await deleteDeadline(input, requestFor(pending, input));
      pending.current = null;
      onDeleted();
    } catch (nextError) {
      if (isStaleDeadlineError(nextError)) onStale(describe(nextError));
      else setError(describe(nextError));
    }
  });
  return <Card>
    <Heading>{birthday ? '생일 삭제' : '만료일 삭제'}</Heading>
    {confirming ? <>
      <Body>{`'${deadline.title}'을(를) 삭제할까요? 목록과 알림에서 사라지고, ${birthday ? '' : '갱신 이력과 '}준비 할 일은 지금 볼 수 있는 사람에게만 남아요.`}</Body>
      <Button variant="danger" label={busy ? '삭제하는 중…' : '삭제 확정'} disabled={busy} onPress={() => void remove()} />
      <Button variant="outline" label="삭제 취소" disabled={busy} onPress={() => { setConfirming(false); setError(''); }} />
    </> : <Button variant="danger" label={birthday ? '생일 삭제' : '만료일 삭제'} onPress={() => setConfirming(true)} />}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
  </Card>;
}
