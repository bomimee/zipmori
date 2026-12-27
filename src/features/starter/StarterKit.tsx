import { useRef, useState, type RefObject } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { cycleUnitLabels } from '@/features/consumables/consumables';
import { useMemberNames } from '@/features/household/MemberNames';
import { memberLabel, orderMembers } from '@/features/household/members';
import { useHouseholdMembers } from '@/features/household/useMembers';
import { isoWeekdayLabels, isoWeekdays, setTaskRepeat } from '@/features/tasks/repeat';
import { createTask, newTaskDraft, taskErrorMessage, validateTaskDraft } from '@/features/tasks/tasks';
import { requestFor } from '@/features/tasks/useTasks';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { useLoaded } from '@/shared/data';
import { householdToday } from '@/shared/dates';
import { Body, Button, Card, ChipButton, Emoji, Feedback, Heading, MultiChoiceGroup, StatusMessage, ToggleRow } from '@/shared/ui/components';
import { colors, spacing } from '@/shared/ui/theme';
import {
  describeRhythm, firstDay, listRepeatingTitles, needsWeekdays, rhythmDraft, rhythmWith, starterChores, starterConsumables, starterDeadlines,
  starterGroups, titleKey, type StarterChore, type StarterConsumable, type StarterDeadline,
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
  receipt: { occurrence_id: string; version: number } | null;
};

const fetchTitles = ({ householdId }: { householdId: string }) => listRepeatingTitles(householdId);
const weekdayChoices = isoWeekdays.map((day) => ({ value: String(day), label: isoWeekdayLabels[day] }));

/**
 * S23-C: common chores to pick and register in one go as repeating tasks, and shortcuts for what needs a date or an
 * item. A chore the household already repeats cannot be picked again.
 */
export function StarterKit({ householdId, onViewTasks, onAddDeadline, onAddConsumable }: Props) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const members = useHouseholdMembers(householdId);
  const [reload, setReload] = useState(0);
  const existing = useLoaded(fetchTitles, { householdId }, taskErrorMessage, reload);
  const [picked, setPicked] = useState<string[]>([]);
  const [weekdays, setWeekdays] = useState<Record<string, number[]>>({});
  const [assignees, setAssignees] = useState<string[]>(me ? [me] : []);
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const [noWeekdays, setNoWeekdays] = useState<string[]>([]);
  const [assigneeError, setAssigneeError] = useState('');
  const [saving, setSaving] = useState<{ at: number; of: number } | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  // Per chore, so each keeps its request UUIDs across tries and a made task is never made twice.
  const slots = useRef<Record<string, Slot>>({});

  const taken = new Set((existing.value ?? []).map(titleKey));
  const rhythmOf = (chore: StarterChore) => rhythmWith(chore, weekdays[chore.id]);
  const isHalf = (chore: StarterChore) => { const outcome = outcomes[chore.id]; return outcome?.state === 'failed' && outcome.half; };
  const isDone = (chore: StarterChore) => outcomes[chore.id]?.state === 'done';
  const isThere = (chore: StarterChore) => isDone(chore) || taken.has(titleKey(chore.title));
  const chosen = starterChores.filter((chore) => picked.includes(chore.id) && !isThere(chore));
  const doneCount = starterChores.filter(isDone).length;
  const assigneeChoices = orderMembers(members.members, me).map((member) => ({ value: member.user_id, label: memberLabel(member.user_id, me, names) }));
  // The chooser shows only while the family can be read; without it the chores go to me, as its message says.
  const sendTo = members.status === 'ready' ? assignees : me ? [me] : [];

  const clearMessages = () => {
    setNotice('');
    setError('');
  };
  const toggle = (chore: StarterChore, on: boolean) => {
    setPicked((current) => (on ? [...current.filter((id) => id !== chore.id), chore.id] : current.filter((id) => id !== chore.id)));
    setNoWeekdays((current) => current.filter((id) => id !== chore.id));
    clearMessages();
  };
  const detailOf = (chore: StarterChore) => {
    if (isDone(chore)) return '등록했어요';
    if (isThere(chore)) return '이미 반복 중이에요';
    const rhythm = describeRhythm(rhythmOf(chore));
    const outcome = outcomes[chore.id];
    if (outcome?.state !== 'failed') return rhythm;
    return `${rhythm} · ${outcome.half ? '반복 설정이 남았어요' : '등록하지 못했어요'}`;
  };

  const register = () => void run(async () => {
    // Read at the press: a screen left open past midnight starts the chores from the new day.
    const today = householdToday();
    const missing = chosen.filter((chore) => needsWeekdays(rhythmOf(chore)));
    const assigneeProblem = validateTaskDraft({ ...newTaskDraft(today, null), title: '-', assignees: sendTo }).assignees ?? '';
    setNoWeekdays(missing.map((chore) => chore.id));
    setAssigneeError(assigneeProblem);
    clearMessages();
    if (missing.length || assigneeProblem) {
      // The day chooser may be far above the button.
      if (missing.length) setError(`요일을 골라 주세요: ${missing.map((chore) => chore.title).join(', ')}`);
      return;
    }
    let done = 0;
    const reasons: string[] = [];
    for (const [index, chore] of chosen.entries()) {
      setSaving({ at: index + 1, of: chosen.length });
      const rhythm = rhythmOf(chore);
      const slot: Slot = slots.current[chore.id] ?? { create: { current: null }, repeat: { current: null }, receipt: null };
      slots.current[chore.id] = slot;
      try {
        if (!slot.receipt) {
          const values = { householdId, ...newTaskDraft(firstDay(rhythm, today), null), title: chore.title, assignees: sendTo, picture: chore.picture };
          // S23-K: the picture is only a suggestion, so a server that keeps none yet still makes the task.
          slot.receipt = await createTask(values, requestFor(slot.create, values), { dropUnknownPicture: true });
        }
        // The repeat starts from the task just made (TSK-005), with its assignees.
        const input = { householdId, occurrenceId: slot.receipt.occurrence_id, expectedVersion: slot.receipt.version, draft: rhythmDraft(rhythm) };
        await setTaskRepeat(input, requestFor(slot.repeat, input));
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
      setNotice(`${done}개를 반복 할 일로 등록했어요.`);
      setReload((value) => value + 1);
    }
    if (reasons.length) setError(`${reasons.length}개를 등록하지 못했어요. ${reasons[0]} 다시 누르면 남은 것만 보내요.`);
  });

  const registerLabel = saving ? `등록하는 중… (${saving.at}/${saving.of})` : chosen.length ? `고른 ${chosen.length}개 등록` : '등록할 일을 골라 주세요';

  return <>
    <Card>
      <Heading>자주 하는 집안일</Heading>
      <Body>고른 일을 반복 할 일로 한 번에 등록해요. 요일·담당자는 나중에 할 일에서 바꿀 수 있어요.</Body>
      {existing.status === 'loading' ? <Feedback state="loading" /> : <>
        {existing.status === 'error' && <>
          <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>이미 반복 중인 할 일을 확인하지 못했어요. 같은 일이 두 번 등록될 수 있어요.</Text>
          <Button variant="outline" label="다시 확인" onPress={existing.retry} />
        </>}
        {starterGroups.map((group) => <View key={group.id} style={styles.group}>
          <View style={styles.groupTitle}><Emoji size={20}>{group.emoji}</Emoji><Text accessibilityRole="header" style={styles.groupName}>{group.title}</Text></View>
          {group.chores.map((chore) => {
            const there = isThere(chore);
            const on = !there && picked.includes(chore.id);
            const rhythm = rhythmOf(chore);
            return <View key={chore.id} style={styles.chore}>
              <ToggleRow label={chore.title} detail={detailOf(chore)} value={on} onChange={(next) => toggle(chore, next)} disabled={busy || there} />
              {/* A task already made keeps the days it was made with: its first day came from them. */}
              {on && rhythm.frequency === 'WEEKLY' && <MultiChoiceGroup label={`${chore.title} 요일`} options={weekdayChoices}
                values={rhythm.weekdays.map(String)} disabled={busy || isHalf(chore)}
                error={noWeekdays.includes(chore.id) ? '요일을 1개 이상 골라 주세요.' : undefined}
                onChange={(days) => {
                  setWeekdays((current) => ({ ...current, [chore.id]: days.map(Number) }));
                  setNoWeekdays((current) => current.filter((id) => id !== chore.id));
                  clearMessages();
                }} />}
            </View>;
          })}
        </View>)}
        {members.status === 'ready' && <MultiChoiceGroup label="담당자 (고른 일 모두)" options={assigneeChoices} values={assignees} error={assigneeError || undefined}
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
      {doneCount > 0 && <Button variant="outline" label="할 일 보기" onPress={onViewTasks} />}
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
  label: { fontSize: 15, fontWeight: '600', color: colors.text },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.small },
  error: { color: colors.danger, fontSize: 14 },
});
