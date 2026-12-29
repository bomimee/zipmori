import { useRef, useState, type RefObject } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { cycleUnitLabels } from '@/features/consumables/consumables';
import { useMemberNames } from '@/features/household/MemberNames';
import { memberLabel, orderMembers } from '@/features/household/members';
import { useHouseholdMembers } from '@/features/household/useMembers';
import {
  describeRepeatDraft, firstRepeatDay, openPlan, planDraft, setTaskRepeat, validateRepeatPlan, type RepeatPlan, type RepeatPlanErrors,
} from '@/features/tasks/repeat';
import { RepeatPlanFields } from '@/features/tasks/RepeatFields';
import { createTask, newTaskDraft, taskErrorMessage, validateTaskDraft } from '@/features/tasks/tasks';
import { requestFor } from '@/features/tasks/useTasks';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { useLoaded } from '@/shared/data';
import { householdToday } from '@/shared/dates';
import { Body, Button, Card, ChipButton, Emoji, Feedback, Heading, MultiChoiceGroup, StatusMessage, ToggleRow } from '@/shared/ui/components';
import { colors, spacing } from '@/shared/ui/theme';
import {
  cancelChore, listRepeatingChores, starterChores, starterConsumables, starterDeadlines, starterGroups, titleKey,
  type RepeatingChore, type StarterChore, type StarterConsumable, type StarterDeadline,
} from './starter';

type Props = {
  householdId: string;
  /** After a registration: the tasks tab (TSK-001). */
  onViewTasks: () => void;
  /** EXP-002 and CNS-002 with the name filled in; the date, or the item it belongs to, is theirs to ask. */
  onAddDeadline: (entry: StarterDeadline) => void;
  onAddConsumable: (entry: StarterConsumable) => void;
};
/** `half`: the task was made and only its repeat is left, so trying again must not make it a second time. */
type Outcome = { state: 'done' } | { state: 'failed'; half: boolean };
type Slot = {
  create: RefObject<PendingRequest>; repeat: RefObject<PendingRequest>;
  receipt: { task_id: string; occurrence_id: string; version: number } | null;
};

const fetchChores = ({ householdId }: { householdId: string }) => listRepeatingChores(householdId);
const without = <Value,>(record: Record<string, Value>, id: string) => Object.fromEntries(Object.entries(record).filter(([key]) => key !== id));

/**
 * S23-C: common chores to pick and register in one go, and shortcuts for what needs a date or an item. How often each
 * chore comes back is asked when it is turned on and nothing is filled in for the household (S24-C). Every chore is a
 * switch (S24-H): on for one that is registered or about to be, and turning a registered one off takes it out (S24-E).
 */
export function StarterKit({ householdId, onViewTasks, onAddDeadline, onAddConsumable }: Props) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const members = useHouseholdMembers(householdId);
  const [reload, setReload] = useState(0);
  const existing = useLoaded(fetchChores, { householdId }, taskErrorMessage, reload);
  const [picked, setPicked] = useState<string[]>([]);
  const [plans, setPlans] = useState<Record<string, RepeatPlan>>({});
  const [assignees, setAssignees] = useState<string[]>(me ? [me] : []);
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const [planErrors, setPlanErrors] = useState<Record<string, RepeatPlanErrors>>({});
  const [assigneeError, setAssigneeError] = useState('');
  const [saving, setSaving] = useState<{ at: number; of: number } | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  // S24-E: turning a registered chore off is asked and told in its own place, as the list is long. `unfinished`: what
  // a failure may have left, so the chore stays on until it is gone.
  const [confirming, setConfirming] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [unfinished, setUnfinished] = useState<Record<string, RepeatingChore[]>>({});
  const [told, setTold] = useState<{ id: string; text: string; failed: boolean } | null>(null);
  const [busy, run] = useCommand();
  // Per chore, so each keeps its request UUIDs across tries and a made task is never made twice.
  const slots = useRef<Record<string, Slot>>({});

  const taken = new Set((existing.value ?? []).map((row) => titleKey(row.title)));
  const planOf = (chore: StarterChore) => plans[chore.id] ?? openPlan;
  const isHalf = (chore: StarterChore) => { const outcome = outcomes[chore.id]; return outcome?.state === 'failed' && outcome.half; };
  const isDone = (chore: StarterChore) => outcomes[chore.id]?.state === 'done';
  const isThere = (chore: StarterChore) => isDone(chore) || !!unfinished[chore.id] || taken.has(titleKey(chore.title));
  const chosen = starterChores.filter((chore) => picked.includes(chore.id) && !isThere(chore));
  const doneCount = starterChores.filter(isDone).length;
  const assigneeChoices = orderMembers(members.members, me).map((member) => ({ value: member.user_id, label: memberLabel(member.user_id, me, names) }));
  // The chooser shows only while the family can be read; without it the chores go to me, as its message says.
  const sendTo = members.status === 'ready' ? assignees : me ? [me] : [];

  const clearMessages = () => {
    setNotice('');
    setError('');
    setTold(null);
  };
  const forgetErrors = (chore: StarterChore) => {
    setPlanErrors((current) => ({ ...current, [chore.id]: {} }));
    clearMessages();
  };
  const toggle = (chore: StarterChore, on: boolean) => {
    setPicked((current) => (on ? [...current.filter((id) => id !== chore.id), chore.id] : current.filter((id) => id !== chore.id)));
    forgetErrors(chore);
  };
  const detailOf = (chore: StarterChore) => {
    if (unfinished[chore.id]) return '아직 다 꺼지지 않았어요';
    if (isDone(chore)) return '등록했어요';
    if (isThere(chore)) return '반복 중이에요';
    // Only what was chosen is told; the choices themselves are right below.
    const plan = planOf(chore);
    const today = householdToday();
    const on = picked.includes(chore.id);
    const chosenRhythm = on && !Object.keys(validateRepeatPlan(plan, today)).length
      && (plan.every === 'ONCE' ? '오늘 한 번만' : describeRepeatDraft(planDraft(plan, today)));
    const outcome = outcomes[chore.id];
    // The switch of a registered chore is on as well, so one that is not yet says so.
    const state = outcome?.state === 'failed' ? (outcome.half ? '반복 설정이 남았어요' : '등록하지 못했어요') : on && '등록 전';
    return [chosenRhythm, state].filter(Boolean).join(' · ') || undefined;
  };

  const register = () => void run(async () => {
    // Read at the press: a screen left open past midnight starts the chores from the new day.
    const today = householdToday();
    const problems = Object.fromEntries(chosen.map((chore) => [chore.id, validateRepeatPlan(planOf(chore), today)]));
    const missing = chosen.filter((chore) => Object.keys(problems[chore.id]).length);
    const assigneeProblem = validateTaskDraft({ ...newTaskDraft(today, null), title: '-', assignees: sendTo }).assignees ?? '';
    setPlanErrors(problems);
    setAssigneeError(assigneeProblem);
    clearMessages();
    if (missing.length || assigneeProblem) {
      // The choices may be far above the button.
      if (missing.length) setError(`얼마나 자주 할지 정해 주세요: ${missing.map((chore) => chore.title).join(', ')}`);
      return;
    }
    let done = 0;
    const reasons: string[] = [];
    for (const [index, chore] of chosen.entries()) {
      setSaving({ at: index + 1, of: chosen.length });
      const repeat = planDraft(planOf(chore), today);
      const slot: Slot = slots.current[chore.id] ?? { create: { current: null }, repeat: { current: null }, receipt: null };
      slots.current[chore.id] = slot;
      try {
        if (!slot.receipt) {
          const values = { householdId, ...newTaskDraft(firstRepeatDay(repeat, today), null), title: chore.title, assignees: sendTo, picture: chore.picture };
          // S23-K: the picture is only a suggestion, so a server that keeps none yet still makes the task.
          slot.receipt = await createTask(values, requestFor(slot.create, values), { dropUnknownPicture: true });
        }
        if (repeat.enabled) {
          // The repeat starts from the task just made (TSK-005), with its assignees.
          const input = { householdId, occurrenceId: slot.receipt.occurrence_id, expectedVersion: slot.receipt.version, draft: repeat };
          await setTaskRepeat(input, requestFor(slot.repeat, input));
        }
        done += 1;
        setOutcomes((current) => ({ ...current, [chore.id]: { state: 'done' } }));
      } catch (nextError) {
        // One chore failing does not stop the rest.
        reasons.push(taskErrorMessage(nextError));
        const half = !!slot.receipt;
        setOutcomes((current) => ({ ...current, [chore.id]: { state: 'failed', half } }));
      }
    }
    setSaving(null);
    if (done) {
      setNotice(`집안일 ${done}개를 등록했어요.`);
      setReload((value) => value + 1);
    }
    if (reasons.length) setError(`${reasons.length}개를 등록하지 못했어요. ${reasons[0]} 다시 누르면 남은 것만 보내요.`);
  });

  // Every repeating task of this name, and the one just made here even if it is for once or its repeat failed.
  const registeredAs = (chore: StarterChore): RepeatingChore[] => {
    const made = isDone(chore) || isHalf(chore) ? slots.current[chore.id]?.receipt : null;
    const rows = [
      ...unfinished[chore.id] ?? [], ...(made ? [{ taskId: made.task_id, title: chore.title }] : []),
      ...(existing.value ?? []).filter((row) => titleKey(row.title) === titleKey(chore.title)),
    ];
    return rows.filter((row, index) => rows.findIndex((other) => other.taskId === row.taskId) === index);
  };
  const cancel = (chore: StarterChore) => void run(async () => {
    const rows = registeredAs(chore);
    clearMessages();
    setCancelling(chore.id);
    try {
      // How often it came back is kept for turning it on again.
      for (const row of rows) await cancelChore(householdId, row, (plan) => setPlans((current) => ({ ...current, [chore.id]: plan })));
      // Registering it again is a new request.
      delete slots.current[chore.id];
      setUnfinished((current) => without(current, chore.id));
      setOutcomes((current) => without(current, chore.id));
      setPicked((current) => current.filter((id) => id !== chore.id));
      existing.change((current) => current.filter((row) => !rows.some((gone) => gone.taskId === row.taskId)));
      setTold({ id: chore.id, text: '껐어요.', failed: false });
    } catch (nextError) {
      setUnfinished((current) => ({ ...current, [chore.id]: rows }));
      setTold({ id: chore.id, text: `${taskErrorMessage(nextError)} 다시 끄면 남은 것만 지워요.`, failed: true });
    }
    setConfirming(null);
    setCancelling(null);
    setReload((value) => value + 1);
  });

  const registerLabel = saving ? `등록하는 중… (${saving.at}/${saving.of})` : chosen.length ? `새로 켠 ${chosen.length}개 등록` : '새로 할 일을 켜 주세요';

  return <>
    <Card>
      <Heading>자주 하는 집안일</Heading>
      <Body>켠 일마다 얼마나 자주 할지 골라서 한 번에 등록해요. 끄면 반복이 멈춰요.</Body>
      {existing.status === 'loading' ? <Feedback state="loading" /> : <>
        {existing.status === 'error' && <>
          <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>이미 반복 중인 집안일을 확인하지 못했어요. 같은 일이 두 번 등록될 수 있어요.</Text>
          <Button variant="outline" label="다시 확인" onPress={existing.retry} />
        </>}
        {starterGroups.map((group) => <View key={group.id} style={styles.group}>
          <View style={styles.groupTitle}><Emoji size={20}>{group.emoji}</Emoji><Text accessibilityRole="header" style={styles.groupName}>{group.title}</Text></View>
          {group.chores.map((chore) => {
            const there = isThere(chore);
            const on = !there && picked.includes(chore.id);
            // One whose repeat failed is on the family's list already, so turning it off takes it out as well.
            const listed = there || (on && isHalf(chore));
            return <View key={chore.id} style={styles.chore}>
              <ToggleRow label={chore.title} detail={detailOf(chore)} value={there || on} disabled={busy}
                onChange={(next) => {
                  if (!listed) { toggle(chore, next); return; }
                  // On until it is really off; pressed again while it asks, it stays on.
                  clearMessages();
                  setConfirming(confirming === chore.id ? null : chore.id);
                }} />
              {listed && confirming === chore.id && <View style={styles.confirm}>
                <Body>{`'${chore.title}'을(를) 끌까요? 반복이 멈추고, 아직 안 한 일은 가족 모두의 목록에서 사라져요. 지난 기록은 남아요.`}</Body>
                <View style={styles.buttons}>
                  <View style={styles.half}><Button variant="danger" label={cancelling === chore.id ? '끄는 중…' : '끌게요'} disabled={busy} onPress={() => cancel(chore)} /></View>
                  <View style={styles.half}><Button variant="outline" label="그대로 둘게요" disabled={busy} onPress={() => setConfirming(null)} /></View>
                </View>
              </View>}
              {told?.id === chore.id && (told.failed
                ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{told.text}</Text>
                : <StatusMessage>{told.text}</StatusMessage>)}
              {/* A task already made keeps the days it was made with: its first day came from them. */}
              {on && <RepeatPlanFields name={chore.title} plan={planOf(chore)} draft={planDraft(planOf(chore), householdToday())}
                errors={planErrors[chore.id] ?? {}} disabled={busy || isHalf(chore)}
                onChange={(plan) => { setPlans((current) => ({ ...current, [chore.id]: plan })); forgetErrors(chore); }} />}
            </View>;
          })}
        </View>)}
        {members.status === 'ready' && <MultiChoiceGroup label="담당자 (새로 켠 일 모두)" options={assigneeChoices} values={assignees} error={assigneeError || undefined}
          disabled={busy} onChange={(next) => { setAssignees(next); setAssigneeError(''); clearMessages(); }} />}
        {members.status === 'loading' && <Body>가족 목록을 불러오고 있어요.</Body>}
        {members.status === 'error' && <>
          <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{`${members.error} 지금은 나에게만 맡길 수 있어요.`}</Text>
          <Button variant="outline" label="가족 목록 다시 불러오기" onPress={members.retry} />
        </>}
        <Button label={registerLabel} disabled={busy || !chosen.length} onPress={register} />
      </>}
      {/* Outside the list: what was just registered stays readable while the names are read again. */}
      {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
      {!!notice && <StatusMessage>{notice}</StatusMessage>}
      {doneCount > 0 && <Button variant="outline" label="집안일 보기" onPress={onViewTasks} />}
    </Card>
    <Card>
      <Heading>만료일·소모품도 챙기기</Heading>
      <Body>이름을 채운 등록 화면을 열어요. 만료일은 날짜만, 소모품은 관련 물건만 고르면 돼요.</Body>
      <Text style={styles.label}>만료일</Text>
      <View style={styles.chips}>{starterDeadlines.map((entry) => <ChipButton key={entry.id} emoji={entry.emoji} label={entry.title}
        accessibilityLabel={`${entry.title} 만료일 등록`} onPress={() => onAddDeadline(entry)} />)}</View>
      <Text style={styles.label}>소모품</Text>
      <View style={styles.chips}>{starterConsumables.map((entry) => <ChipButton key={entry.id} emoji={entry.emoji} label={entry.name}
        accessibilityLabel={`${entry.name} 소모품 등록, ${entry.cycleValue}${cycleUnitLabels[entry.cycleUnit]}마다 교체`} onPress={() => onAddConsumable(entry)} />)}</View>
    </Card>
  </>;
}

const styles = StyleSheet.create({
  group: { gap: spacing.small },
  groupTitle: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  groupName: { fontSize: 16, fontWeight: '700', color: colors.text },
  chore: { gap: spacing.small },
  confirm: { gap: spacing.small, padding: 12, borderRadius: 16, backgroundColor: colors.soft },
  buttons: { flexDirection: 'row', gap: spacing.small },
  half: { flex: 1 },
  label: { fontSize: 15, fontWeight: '600', color: colors.text },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.small },
  error: { color: colors.danger, fontSize: 14 },
});
