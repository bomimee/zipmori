import { useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { AssigneeFaces } from '@/features/avatar/AssigneeFaces';
import { FamilyFaces } from '@/features/avatar/FamilyFaces';
import { useMemberNames } from '@/features/household/MemberNames';
import { countUnreadNotifications, notificationErrorMessage } from '@/features/notifications/notifications';
import { TaskRowLeading } from '@/features/tasks/TaskPicture';
import { createTask, newTaskDraft, taskErrorMessage } from '@/features/tasks/tasks';
import { requestFor } from '@/features/tasks/useTasks';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { useLoaded } from '@/shared/data';
import { householdToday } from '@/shared/dates';
import { NewsRow } from '@/features/news/NewsRow';
import { ShoppingRow } from '@/features/shopping/ShoppingRow';
import { HeartsCard } from '@/features/stickers/HeartsCard';
import { ThanksCard } from '@/features/thanks/ThanksCard';
import { WishRow } from '@/features/wish/WishRow';
import { Body, Button, Card, Emoji, EmptyState, Heading, ListRow } from '@/shared/ui/components';
import { QuickAddField } from '@/shared/ui/QuickAddField';
import { colors, fonts } from '@/shared/ui/theme';
import { homeTaskRowDetail, upcomingDetail, upcomingTitle, type HomeTask, type HomeTaskView, type UpcomingEntry } from './home';
import { useHomeSummary, useHomeTasks, useUpcoming } from './useHome';

type Props = {
  householdId: string;
  householdName: string;
  refreshSignal?: number;
  /** HOM001_EVT_SelectCard: the detail of the chosen task (TSK-003), replacement (CNS-003) or deadline (EXP-003). */
  onOpenTask: (task: Pick<HomeTask, 'occurrence_id'>) => void;
  onOpenUpcoming: (entry: UpcomingEntry) => void;
  /** HOM001_BTN_AddTask / AddItem / AddDeadline. */
  onAddTask: () => void;
  onAddItem: () => void;
  onAddDeadline: () => void;
  /** HOM001_BTN_ViewTasks (TSK-001) / HOM001_BTN_ViewUpcoming (CAL-001). */
  onViewTasks: () => void;
  onViewCalendar: () => void;
  /** HOM001_BTN_Search (COM-003). */
  onSearch: () => void;
  /** HOM001_BTN_Notification (COM-004). */
  onNotifications: () => void;
  /** S21-C: the household's sticker book. */
  onOpenStickers: () => void;
  /** S21-D: the household's room to decorate. */
  onOpenRoom: () => void;
  /** S23-C: common chores to pick and register in one go, offered while I have nothing left to do. */
  onOpenStarter: () => void;
  /** S23-E: the wish the household gathers hearts for. */
  onOpenWish: () => void;
  /** S23-G: what the household has to buy. */
  onOpenShopping: () => void;
  /** S23-J: what the household did together this week and the week before. */
  onOpenNews: () => void;
};

const taskCards: Record<HomeTaskView, { title: string; empty: string; emoji: string }> = {
  MY: { title: '내 할 일', empty: '남은 할 일이 없어요!', emoji: '🎉' },
  SHARED: { title: '공동 작업', empty: '함께 맡은 남은 할 일이 없어요.', emoji: '🤝' },
};

/** S22-E: one of today's counts as a picture, a big number and a short word; read as the full sentence. */
function Stat({ emoji, count, label, spoken, alert }: { emoji: string; count: number; label: string; spoken: string; alert?: string }) {
  return <View accessible accessibilityLabel={spoken} style={styles.stat}>
    <Emoji size={26}>{emoji}</Emoji>
    <Text style={styles.statCount}>{count}</Text>
    <Text style={styles.statLabel} numberOfLines={1}>{label}</Text>
    {!!alert && <Text style={styles.statAlert} numberOfLines={1}>{alert}</Text>}
  </View>;
}
const fetchUnread = ({ householdId }: { householdId: string }) => countUnreadNotifications(householdId);
const failedTexts: Record<UpcomingEntry['kind'], string> = {
  CONSUMABLE: '소모품 교체 일정을 불러오지 못했어요.',
  DEADLINE: '만료일을 불러오지 못했어요.',
};

function Failure({ error, retry, label }: { error: string; retry: () => void; label: string }) {
  return <>
    <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>
    <Button variant="outline" label={label} onPress={retry} />
  </>;
}

/**
 * S23-B: a name is enough. It is saved as my task for today with the form's other defaults (TSK-002); a time, other
 * assignees or a repeat are set from its detail afterwards. The field adds nothing from an empty line and stops at
 * 100 characters, so the name is always one the form would take.
 */
function QuickTask({ householdId, me, onAdded }: { householdId: string; me: string; onAdded: () => void }) {
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');
  const [added, setAdded] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const edit = (text: string) => {
    setTitle(text);
    setError('');
    setAdded('');
  };
  const add = () => void run(async () => {
    const name = title.trim();
    // Today is read at the press: a home left open past midnight still means the new day.
    const values = { householdId, ...newTaskDraft(householdToday(), me), title: name };
    setError('');
    try {
      await createTask(values, requestFor(pending, values));
      // The next add is a new task, even under the same name.
      pending.current = null;
      // A name typed while this one was being saved stays.
      setTitle((current) => (current.trim() === name ? '' : current));
      setAdded(name);
      onAdded();
    } catch (nextError) {
      setError(taskErrorMessage(nextError));
    }
  });
  return <QuickAddField label="오늘 내 할 일 빠르게 추가" placeholder="예: 분리수거 내놓기" value={title} onChangeText={edit} onAdd={add}
    addLabel="오늘 내 할 일로 추가" error={error} notice={added && `오늘 내 할 일에 추가했어요: ${added}`} busy={busy} maxLength={100} />;
}

/** HOM-001: today's work and what comes next for the selected household. Each card loads and fails on its own. */
export function HomeDashboard({
  householdId, householdName, refreshSignal = 0, onOpenTask, onOpenUpcoming, onAddTask, onAddItem, onAddDeadline, onViewTasks, onViewCalendar,
  onSearch, onNotifications, onOpenStickers, onOpenRoom, onOpenStarter, onOpenWish, onOpenShopping, onOpenNews,
}: Props) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const today = householdToday();
  // S23-B: a quick add changes today's count and my list, so those two read again; the other cards are not touched.
  const [added, setAdded] = useState(0);
  const summary = useHomeSummary(householdId, refreshSignal + added);
  const mine = useHomeTasks(householdId, 'MY', refreshSignal + added);
  const shared = useHomeTasks(householdId, 'SHARED', refreshSignal);
  const upcoming = useUpcoming(householdId, refreshSignal);
  // The badge is a hint: when it cannot load, the button still opens the inbox without a number.
  const unread = useLoaded(fetchUnread, { householdId }, notificationErrorMessage, refreshSignal);
  const unreadCount = unread.status === 'ready' ? unread.value ?? 0 : null;
  const counts = summary.summary;

  const taskCard = (view: HomeTaskView, state: typeof mine, top?: ReactNode, whenEmpty?: ReactNode) => <Card>
    <Heading>{taskCards[view].title}</Heading>
    {top}
    {state.status === 'loading' && <Body>할 일을 불러오고 있어요.</Body>}
    {state.status === 'error' && <Failure error={state.error} retry={state.retry} label={`${taskCards[view].title} 다시 불러오기`} />}
    {state.status === 'ready' && !state.tasks.length && <>
      <EmptyState emoji={taskCards[view].emoji}>{taskCards[view].empty}</EmptyState>
      {whenEmpty}
    </>}
    {state.tasks.map((task) => <ListRow key={task.occurrence_id} title={task.title} detail={homeTaskRowDetail(task, me, today, names)}
      leading={<TaskRowLeading picture={task.picture} assignees={task.assignees} me={me} />} onPress={() => onOpenTask(task)} />)}
    {state.tasks.length > 0 && state.tasks[0].total_count > state.tasks.length
      && <Body>{`+${state.tasks[0].total_count - state.tasks.length}개 더`}</Body>}
  </Card>;

  return <>
    <View style={styles.row}>
      <View style={styles.grow}><Button variant="outline" label="🔍 검색" accessibilityLabel="물건·장소·할 일·만료일 검색" onPress={onSearch} /></View>
      <View style={styles.grow}><Button variant="outline" label={unreadCount ? `🔔 ${unreadCount}` : '🔔 알림'}
        accessibilityLabel={unreadCount === null ? '알림함' : `알림함, 안 읽은 알림 ${unreadCount}개`} onPress={onNotifications} /></View>
    </View>
    <Card>
      <Heading>{householdName}</Heading>
      <FamilyFaces me={me} />
      {summary.status === 'loading' && <Body>오늘 현황을 불러오고 있어요.</Body>}
      {summary.status === 'error' && <Failure error={summary.error} retry={summary.retry} label="오늘 현황 다시 불러오기" />}
      {counts && <View style={styles.stats}>
        <Stat emoji="📋" count={counts.today_task_count} label="오늘 할 일" alert={counts.overdue_task_count ? `지남 ${counts.overdue_task_count}` : undefined}
          spoken={`오늘 할 일 ${counts.today_task_count}개${counts.overdue_task_count ? ` · 기한 지난 할 일 ${counts.overdue_task_count}개` : ''}`} />
        <Stat emoji="🧻" count={counts.replace_count} label="교체" spoken={`교체 예정 ${counts.replace_count}개 (7일 안·지남)`} />
        <Stat emoji="⏰" count={counts.expiry_count} label="만료" spoken={`만료 임박 ${counts.expiry_count}개 (30일 안·만료됨)`} />
      </View>}
    </Card>
    <View style={styles.row}>
      <View style={styles.grow}><Button label="✏️ 할 일" accessibilityLabel="할 일 추가" onPress={onAddTask} /></View>
      <View style={styles.grow}><Button variant="outline" label="📦 물건" accessibilityLabel="물건 추가" onPress={onAddItem} /></View>
      <View style={styles.grow}><Button variant="outline" label="📅 만료" accessibilityLabel="만료 추가" onPress={onAddDeadline} /></View>
    </View>
    {taskCard('MY', mine, me ? <QuickTask householdId={householdId} me={me} onAdded={() => setAdded((count) => count + 1)} /> : null,
      <Button variant="outline" label="🧺 자주 하는 일 고르기" accessibilityLabel="생활 묶음: 자주 하는 일 고르기" onPress={onOpenStarter} />)}
    {taskCard('SHARED', shared)}
    <Button variant="outline" label="전체 할 일" onPress={onViewTasks} />
    <ThanksCard householdId={householdId} refreshSignal={refreshSignal} onOpen={(occurrenceId) => onOpenTask({ occurrence_id: occurrenceId })} />
    {/* Above the replacements that are coming up: a part that is due is on this list. */}
    <ShoppingRow householdId={householdId} refreshSignal={refreshSignal} onOpen={onOpenShopping} />
    <Card>
      <Heading>다가오는 일정</Heading>
      {upcoming.status === 'loading' && <Body>일정을 불러오고 있어요.</Body>}
      {upcoming.status === 'error' && <Failure error={upcoming.error} retry={upcoming.retry} label="다가오는 일정 다시 불러오기" />}
      {upcoming.status === 'ready' && !upcoming.entries.length && !upcoming.failed.length
        && <EmptyState emoji="📭">다가오는 교체·만료·생일 일정이 없어요.</EmptyState>}
      {upcoming.entries.map((entry) => <ListRow key={`${entry.kind}:${entry.kind === 'CONSUMABLE' ? entry.consumable.consumable_id : entry.deadline.deadline_id}`}
        title={upcomingTitle(entry)} detail={upcomingDetail(entry, me, today, names)} onPress={() => onOpenUpcoming(entry)}
        leading={entry.kind === 'CONSUMABLE' ? <AssigneeFaces ids={[entry.consumable.assignee_id]} me={me} /> : undefined} />)}
      {upcoming.failed.map((kind) => <Failure key={kind} error={failedTexts[kind]} retry={upcoming.retry} label="다시 불러오기" />)}
      <Button variant="outline" label="일정 보기" onPress={onViewCalendar} />
    </Card>
    <HeartsCard householdId={householdId} refreshSignal={refreshSignal} onOpen={onOpenStickers} onDecorate={onOpenRoom}>
      <WishRow householdId={householdId} refreshSignal={refreshSignal} onOpen={onOpenWish} />
      <NewsRow householdId={householdId} refreshSignal={refreshSignal} onOpen={onOpenNews} />
    </HeartsCard>
  </>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  grow: { flexGrow: 1 },
  stats: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1, alignItems: 'center', gap: 2, paddingVertical: 10, borderRadius: 16, backgroundColor: colors.soft },
  statCount: { fontFamily: fonts.heading, fontSize: 26, color: colors.text },
  statLabel: { fontSize: 13, color: colors.softText },
  statAlert: { fontSize: 12, fontWeight: '700', color: colors.danger },
});
