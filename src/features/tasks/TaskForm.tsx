import { useRef, useState } from 'react';
import { Text } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { ItemList } from '@/features/items/ItemList';
import { memberLabel, orderMembers } from '@/features/household/members';
import { useHouseholdMembers } from '@/features/household/useMembers';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { householdToday } from '@/shared/dates';
import { errorText } from '@/shared/errors';
import { Body, Button, Card, ChoiceGroup, Field, Heading, MultiChoiceGroup } from '@/shared/ui/components';
import {
  createTask, draftOfTask, isStaleTaskError, newTaskDraft, taskErrorMessage, taskPriorityChoices, updateTask, validateTaskDraft,
  type Task, type TaskDraft, type TaskFieldErrors, type TaskItemLink,
} from './tasks';
import { requestFor } from './useTasks';

type Props = {
  householdId: string;
  /** Edit mode when present (TSK-002 EDIT); otherwise a new task, optionally linked to `initialItem`. */
  task?: Task;
  initialItem?: TaskItemLink | null;
  onSaved: (occurrenceId: string) => void;
  onCancel: () => void;
  /** Edit mode: replace the form with the latest stored copy. */
  onReload?: () => void;
};

const notifyChoices = [{ value: 'ON', label: '받기' }, { value: 'OFF', label: '받지 않기' }] as const;

/** TSK-002: a title and at least one assignee; due date (today by default), time, priority, item and notify are optional. */
export function TaskForm({ householdId, task, initialItem = null, onSaved, onCancel, onReload }: Props) {
  const { session } = useAuth();
  const me = session?.user.id;
  const [baseline] = useState<TaskDraft>(() => (task ? draftOfTask(task) : { ...newTaskDraft(householdToday(), me ?? null), item: initialItem }));
  const [draft, setDraft] = useState(baseline);
  const [pickingItem, setPickingItem] = useState(false);
  const [errors, setErrors] = useState<TaskFieldErrors>({});
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const members = useHouseholdMembers(householdId);
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline);
  const edit = (changes: Partial<TaskDraft>) => {
    setDraft((current) => ({ ...current, ...changes }));
    setConfirmDiscard(false);
  };
  const active = orderMembers(members.members, me);
  // Someone chosen earlier who has since left stays visible, so they can be taken off.
  const departed = draft.assignees.filter((id) => members.status === 'ready' && !active.some((member) => member.user_id === id));
  const assigneeChoices = [
    ...active.map((member) => ({ value: member.user_id, label: memberLabel(member.user_id, me) })),
    ...departed.map((id) => ({ value: id, label: `${memberLabel(id, me)} (가족 공간에서 나감)` })),
  ];

  const save = () => run(async () => {
    const fieldErrors = validateTaskDraft(draft);
    setErrors(fieldErrors);
    setError('');
    if (Object.keys(fieldErrors).length) return;
    const values = { householdId, ...draft };
    try {
      if (task) {
        const input = { ...values, occurrenceId: task.occurrence_id, expectedVersion: task.version };
        const receipt = await updateTask(input, requestFor(pending, input));
        pending.current = null;
        onSaved(receipt.occurrence_id);
        return;
      }
      const receipt = await createTask(values, requestFor(pending, values));
      pending.current = null;
      onSaved(receipt.occurrence_id);
    } catch (nextError) {
      setError(taskErrorMessage(nextError));
      const reason = errorText(nextError);
      if (reason === 'ASSIGNEE_NOT_MEMBER') members.retry();
      if (reason === 'ITEM_NOT_FOUND') setDraft((current) => ({ ...current, item: null }));
      setStale(!!task && isStaleTaskError(nextError));
    }
  });

  if (pickingItem) {
    return <ItemList householdId={householdId} mode={{
      kind: 'select',
      onSelect: (item) => { edit({ item: { id: item.id, name: item.name } }); setPickingItem(false); },
      onCancel: () => setPickingItem(false),
    }} />;
  }

  return <Card>
    <Field label="할 일 이름" value={draft.title} onChangeText={(title) => edit({ title })} error={errors.title} maxLength={100} />
    {members.status === 'ready' && <MultiChoiceGroup label="담당자 (1명 이상)" options={assigneeChoices} values={draft.assignees}
      onChange={(assignees) => edit({ assignees })} error={errors.assignees} disabled={busy} />}
    {members.status === 'loading' && <Body>가족 목록을 불러오고 있어요.</Body>}
    {members.status === 'error' && <>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{members.error}</Text>
      <Button variant="outline" label="가족 목록 다시 불러오기" onPress={members.retry} />
    </>}
    <Field label="기한 (선택, 예: 2026-03-01)" value={draft.dueDate} onChangeText={(dueDate) => edit({ dueDate })} error={errors.dueDate} maxLength={10} />
    <Body>기한을 비우면 기한 없는 할 일이 돼요.</Body>
    <Field label="시간 (선택, 예: 09:30)" value={draft.dueTime} onChangeText={(dueTime) => edit({ dueTime })} error={errors.dueTime} maxLength={5} />
    <ChoiceGroup label="우선순위" options={taskPriorityChoices} value={draft.priority} onChange={(priority) => edit({ priority })} disabled={busy} />
    <Body>{draft.item ? `관련 물건: ${draft.item.name}` : '관련 물건 없음'}</Body>
    <Button variant="outline" label={draft.item ? '관련 물건 바꾸기' : '관련 물건 선택 (선택)'} disabled={busy} onPress={() => setPickingItem(true)} />
    {draft.item && <Button variant="outline" label="물건 연결 해제" disabled={busy} onPress={() => edit({ item: null })} />}
    <Field label="설명 (선택)" value={draft.description} onChangeText={(description) => edit({ description })} error={errors.description}
      multiline numberOfLines={4} maxLength={1000} textAlignVertical="top" style={{ height: 'auto', minHeight: 96 }} />
    <ChoiceGroup label="알림" options={notifyChoices} value={draft.notify ? 'ON' : 'OFF'} onChange={(value) => edit({ notify: value === 'ON' })} disabled={busy} />
    <Body>알림 보내기는 준비 중이에요. 지금 고른 설정은 저장돼요.</Body>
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
