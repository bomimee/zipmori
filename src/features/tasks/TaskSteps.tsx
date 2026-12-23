import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { memberLabel, orderMembers } from '@/features/household/members';
import { useHouseholdMembers } from '@/features/household/useMembers';
import { addHeartNotice } from '@/features/stickers/heartNotice';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { householdMoment } from '@/shared/dates';
import { errorText } from '@/shared/errors';
import { Body, Button, Card, ChoiceGroup, Feedback, Field, Heading, StatusMessage } from '@/shared/ui/components';
import {
  addTaskStep, assigneeSummary, changeTaskStatus, changeTaskStep, deleteTaskStep, isStaleTaskError, maxTaskSteps, moveStep,
  reorderTaskSteps, statusText, taskErrorMessage, updateTaskStep, validateStepDraft,
  type StepDraft, type StepFieldErrors, type TaskStep,
} from './tasks';
import { requestFor, useTaskDetail, useTaskSteps } from './useTasks';

type Props = {
  householdId: string;
  occurrenceId: string;
  refreshSignal?: number;
  /** TSK004_BTN_Back: return to TSK-003. */
  onBack: () => void;
  /** The task was deleted or is no longer available. */
  onClose: () => void;
};

/** What deleting a step does to the progress (TSK004_BTN_DeleteStep "영향 확인"). */
function deleteImpact(steps: readonly TaskStep[], step: TaskStep) {
  const total = steps.length - 1;
  const done = steps.filter((entry) => entry.completed_at && entry.id !== step.id).length;
  if (!total) return `'${step.title}' 단계를 삭제할까요? 남는 단계가 없어 진행률을 더 표시하지 않아요.`;
  const finished = done === total && !step.completed_at ? ' 남은 단계가 모두 완료 상태가 돼요.' : '';
  return `'${step.title}' 단계를 삭제할까요? 삭제하면 진행률이 ${done}/${total} 단계가 돼요.${finished}`;
}

/** TSK-004: split a task into ordered steps, share them out and finish them; the parent completes only explicitly (P-03). */
export function TaskSteps({ householdId, occurrenceId, refreshSignal = 0, onBack, onClose }: Props) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const [reload, setReload] = useState(0);
  const signal = refreshSignal + reload;
  const detail = useTaskDetail(householdId, occurrenceId, signal);
  const list = useTaskSteps(householdId, occurrenceId, signal);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [added, setAdded] = useState(0);
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const refresh = () => setReload((value) => value + 1);
  const task = detail.task;

  if (detail.status === 'loading' || list.status === 'loading') return <Feedback state="loading" />;
  if (!task) {
    return <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{detail.error}</Text>
      {detail.missing ? <Button label="할 일 목록으로" onPress={onClose} /> : <Button label="다시 시도" onPress={detail.retry} />}
    </Card>;
  }
  if (list.status === 'error') {
    return <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{list.error}</Text>
      <Button label="다시 시도" onPress={list.retry} />
    </Card>;
  }

  const steps = list.steps;
  const done = steps.filter((step) => step.completed_at).length;
  const frozen = task.status === 'DONE';
  const parentAssignees = assigneeSummary(task.assignees, me, names);
  const start = () => { setMessage(''); setError(''); };
  const finish = (text: string) => { setEditing(null); setDeleting(null); setMessage(text); refresh(); };
  const fail = (nextError: unknown) => {
    setError(taskErrorMessage(nextError));
    if (isStaleTaskError(nextError)) { setEditing(null); setDeleting(null); refresh(); }
  };
  const command = (work: () => Promise<unknown>, success: string, after?: () => void) => run(async () => {
    start();
    try {
      await work();
      pending.current = null;
      finish(success);
      after?.();
    } catch (nextError) {
      fail(nextError);
    }
  });
  const toggle = (step: TaskStep) => {
    const input = { householdId, stepId: step.id, action: step.completed_at ? 'REOPEN' as const : 'COMPLETE' as const };
    return command(() => changeTaskStep(input, requestFor(pending, input)),
      step.completed_at ? `'${step.title}' 단계의 완료를 취소했어요.` : `'${step.title}' 단계를 완료했어요.`);
  };
  const move = (step: TaskStep, offset: -1 | 1) => {
    const input = { householdId, occurrenceId, stepIds: moveStep(steps.map((entry) => entry.id), step.id, offset) };
    return command(() => reorderTaskSteps(input, requestFor(pending, input)), `'${step.title}' 단계를 ${offset < 0 ? '위로' : '아래로'} 옮겼어요.`);
  };
  const remove = (step: TaskStep) => {
    const input = { householdId, stepId: step.id, expectedVersion: step.version };
    return command(() => deleteTaskStep(input, requestFor(pending, input)), `'${step.title}' 단계를 삭제했어요.`);
  };
  const completeParent = () => {
    const input = { householdId, occurrenceId, action: 'COMPLETE' as const };
    const done = `'${task.title}'을(를) 완료했어요.`;
    return command(() => changeTaskStatus(input, requestFor(pending, input)), done,
      () => addHeartNotice(householdId, done, 'TASK', setMessage));
  };
  const stepAssignee = (step: TaskStep) => (step.assignee_id ? memberLabel(step.assignee_id, me, names) :`상위 담당 (${parentAssignees})`);

  return <>
    <Card>
      <Heading>{task.title}</Heading>
      <Body>{steps.length ? `진행률: ${done}/${steps.length} 단계 완료` : '아직 단계가 없어요. 단계를 추가하면 진행률이 보여요.'}</Body>
      <Body>{`할 일 상태: ${statusText(task)}`}</Body>
      {frozen && <Body>완료된 할 일이에요. 단계를 바꾸려면 할 일 상세에서 완료를 취소해 주세요.</Body>}
      {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
      {!!message && <StatusMessage>{message}</StatusMessage>}
      <Button variant="outline" label="할 일 상세로 돌아가기" disabled={busy} onPress={onBack} />
    </Card>
    {!frozen && steps.length > 0 && done === steps.length && <Card>
      <Heading>모든 단계를 마쳤어요</Heading>
      <Body>할 일도 완료할까요? 할 일 완료는 직접 눌러야 기록돼요.</Body>
      <Button label={busy ? '처리하는 중…' : '할 일 완료'} disabled={busy} onPress={() => void completeParent()} />
    </Card>}
    {steps.map((step, index) => (editing === step.id
      // A changed step starts its form afresh, so an edit never goes out on a newer version it did not see (S22-J).
      ? <StepForm key={`${step.id}:${step.version}`} householdId={householdId} occurrenceId={occurrenceId} step={step} parentAssignees={parentAssignees}
        onSaved={finish} onStale={(text) => { setError(text); setEditing(null); refresh(); }} onCancel={() => setEditing(null)} />
      : <Card key={step.id}>
        <Heading>{`${index + 1}. ${step.title}`}</Heading>
        <Body>{`${step.completed_at ? `완료 · ${householdMoment(step.completed_at)} · ${memberLabel(step.completed_by, me, names)}` : '진행 전'} · 담당: ${stepAssignee(step)}`}</Body>
        {!!step.description && <Body>{step.description}</Body>}
        {!frozen && <>
          <Button variant={step.completed_at ? 'outline' : 'primary'} label={step.completed_at ? '완료 취소' : '완료'}
            accessibilityLabel={`${step.title} ${step.completed_at ? '완료 취소' : '완료'}`} disabled={busy} onPress={() => void toggle(step)} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}><Button variant="outline" label="위로" accessibilityLabel={`${step.title} 위로`} disabled={busy || index === 0} onPress={() => void move(step, -1)} /></View>
            <View style={{ flex: 1 }}><Button variant="outline" label="아래로" accessibilityLabel={`${step.title} 아래로`} disabled={busy || index === steps.length - 1} onPress={() => void move(step, 1)} /></View>
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {!step.completed_at && <View style={{ flex: 1 }}>
              <Button variant="outline" label="수정" accessibilityLabel={`${step.title} 수정`} disabled={busy} onPress={() => { start(); setDeleting(null); setEditing(step.id); }} />
            </View>}
            <View style={{ flex: 1 }}>
              <Button variant="danger" label="삭제" accessibilityLabel={`${step.title} 삭제`} disabled={busy} onPress={() => { start(); setDeleting(step.id); }} />
            </View>
          </View>
          {step.completed_at && <Body>완료한 단계는 완료를 취소한 뒤 수정할 수 있어요.</Body>}
          {deleting === step.id && <>
            <Body>{deleteImpact(steps, step)}</Body>
            <Button variant="danger" label={busy ? '삭제하는 중…' : '삭제 확정'} disabled={busy} onPress={() => void remove(step)} />
            <Button variant="outline" label="삭제 취소" disabled={busy} onPress={() => setDeleting(null)} />
          </>}
        </>}
      </Card>))}
    {!frozen && !editing && (steps.length < maxTaskSteps
      ? <StepForm key={`add-${added}`} householdId={householdId} occurrenceId={occurrenceId} parentAssignees={parentAssignees}
        onSaved={(text) => { setAdded((value) => value + 1); finish(text); }} onStale={(text) => { setError(text); refresh(); }} />
      : <Card><Body>{`단계는 ${maxTaskSteps}개까지 만들 수 있어요. 더 나누려면 다른 단계를 먼저 정리해 주세요.`}</Body></Card>)}
  </>;
}

const parentChoice = 'PARENT';

// TSK004_BTN_AddStep, or TSK004_BTN_EditStep / _Assign for an open step.
function StepForm({ householdId, occurrenceId, step, parentAssignees, onSaved, onStale, onCancel }: {
  householdId: string; occurrenceId: string; step?: TaskStep; parentAssignees: string;
  onSaved: (message: string) => void; onStale: (message: string) => void; onCancel?: () => void;
}) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const members = useHouseholdMembers(householdId);
  const [draft, setDraft] = useState<StepDraft>({ title: step?.title ?? '', description: step?.description ?? '', assignee: step?.assignee_id ?? null });
  const [errors, setErrors] = useState<StepFieldErrors>({});
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const active = orderMembers(members.members, me);
  const departed = draft.assignee && members.status === 'ready' && !active.some((member) => member.user_id === draft.assignee) ? draft.assignee : null;
  const choices = [
    { value: parentChoice, label: `상위 담당과 같음 (${parentAssignees})` },
    ...active.map((member) => ({ value: member.user_id, label: memberLabel(member.user_id, me, names) })),
    ...(departed ? [{ value: departed, label: `${memberLabel(departed, me, names)} (가족 공간에서 나감)` }] : []),
  ];
  const save = () => run(async () => {
    const fieldErrors = validateStepDraft(draft);
    setErrors(fieldErrors);
    setError('');
    if (Object.keys(fieldErrors).length) return;
    try {
      if (step) {
        const input = { householdId, stepId: step.id, expectedVersion: step.version, ...draft };
        await updateTaskStep(input, requestFor(pending, input));
        pending.current = null;
        onSaved(`'${draft.title.trim()}' 단계를 저장했어요.`);
        return;
      }
      const input = { householdId, occurrenceId, ...draft };
      await addTaskStep(input, requestFor(pending, input));
      pending.current = null;
      onSaved(`'${draft.title.trim()}' 단계를 추가했어요.`);
    } catch (nextError) {
      if (isStaleTaskError(nextError)) {
        onStale(taskErrorMessage(nextError));
        return;
      }
      setError(taskErrorMessage(nextError));
      if (errorText(nextError) === 'ASSIGNEE_NOT_MEMBER') members.retry();
    }
  });
  return <Card>
    <Heading>{step ? '단계 수정' : '단계 추가'}</Heading>
    <Field label={step ? '단계 이름' : '새 단계 이름'} value={draft.title} onChangeText={(title) => setDraft((current) => ({ ...current, title }))}
      error={errors.title} maxLength={100} />
    {members.status === 'ready' && <ChoiceGroup label="단계 담당" options={choices} value={draft.assignee ?? parentChoice} disabled={busy}
      onChange={(value) => setDraft((current) => ({ ...current, assignee: value === parentChoice ? null : value }))} />}
    {members.status === 'loading' && <Body>가족 목록을 불러오고 있어요.</Body>}
    {members.status === 'error' && <>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{members.error}</Text>
      <Button variant="outline" label="가족 목록 다시 불러오기" onPress={members.retry} />
    </>}
    <Field label="단계 설명 (선택)" value={draft.description} onChangeText={(description) => setDraft((current) => ({ ...current, description }))}
      error={errors.description} multiline numberOfLines={3} maxLength={1000} textAlignVertical="top" style={{ height: 'auto', minHeight: 72 }} />
    <Button label={busy ? '저장하는 중…' : step ? '단계 저장' : '단계 추가'} disabled={busy} onPress={() => void save()} />
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    {onCancel && <Button variant="outline" label="수정 취소" disabled={busy} onPress={onCancel} />}
  </Card>;
}

