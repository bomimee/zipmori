import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { AssigneeFaces } from '@/features/avatar/AssigneeFaces';
import { FridgeRow } from '@/features/fridge/FridgeRow';
import { useMemberNames } from '@/features/household/MemberNames';
import { countUnreadNotifications, notificationErrorMessage } from '@/features/notifications/notifications';
import { useLoaded } from '@/shared/data';
import { householdToday } from '@/shared/dates';
import { NewsRow } from '@/features/news/NewsRow';
import { ShoppingRow } from '@/features/shopping/ShoppingRow';
import { HeartsCard } from '@/features/stickers/HeartsCard';
import { ThanksCard } from '@/features/thanks/ThanksCard';
import { WishRow } from '@/features/wish/WishRow';
import { Body, Button, Card, Emoji, EmptyState, Heading, ListRow } from '@/shared/ui/components';
import { colors, fonts } from '@/shared/ui/theme';
import { upcomingDetail, upcomingTitle, type UpcomingEntry } from './home';
import { useHomeSummary, useUpcoming } from './useHome';

type Props = {
  householdId: string;
  refreshSignal?: number;
  /** S24-A: the household's calendar with the chosen day's list (CAL-001), shared tasks among them. */
  schedule: ReactNode;
  /** The detail of a task the family finished (TSK-003). */
  onOpenTask: (occurrenceId: string) => void;
  /** HOM001_EVT_SelectCard: the detail of the chosen replacement (CNS-003) or deadline (EXP-003). */
  onOpenUpcoming: (entry: UpcomingEntry) => void;
  /** HOM001_BTN_AddTask / AddItem / AddDeadline. */
  onAddTask: () => void;
  onAddItem: () => void;
  onAddDeadline: () => void;
  /** HOM001_BTN_Search (COM-003). */
  onSearch: () => void;
  /** HOM001_BTN_Notification (COM-004). */
  onNotifications: () => void;
  /** S21-C: the household's sticker book. */
  onOpenStickers: () => void;
  /** S21-D: the household's room to decorate. */
  onOpenRoom: () => void;
  /** S23-E: the wish the household gathers hearts for. */
  onOpenWish: () => void;
  /** S23-G: what the household has to buy. */
  onOpenShopping: () => void;
  /** S24-K-A: the fridge, from what in it should be eaten first. */
  onOpenFridge: () => void;
  /** S23-J: what the household did together this week and the week before. */
  onOpenNews: () => void;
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
 * HOM-001: today's counts, the schedule and what comes next for the selected household. Each part loads and fails on its
 * own. My own work is added and listed on the tasks tab (S24-A).
 */
export function HomeDashboard({
  householdId, refreshSignal = 0, schedule, onOpenTask, onOpenUpcoming, onAddTask, onAddItem, onAddDeadline, onSearch, onNotifications,
  onOpenStickers, onOpenRoom, onOpenWish, onOpenShopping, onOpenFridge, onOpenNews,
}: Props) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const today = householdToday();
  const summary = useHomeSummary(householdId, refreshSignal);
  const upcoming = useUpcoming(householdId, refreshSignal);
  // The badge is a hint: when it cannot load, the button still opens the inbox without a number.
  const unread = useLoaded(fetchUnread, { householdId }, notificationErrorMessage, refreshSignal);
  const unreadCount = unread.status === 'ready' ? unread.value ?? 0 : null;
  const counts = summary.summary;

  return <>
    <View style={styles.row}>
      <View style={styles.grow}><Button variant="outline" label="🔍 검색" accessibilityLabel="물건·장소·집안일·만료일 검색" onPress={onSearch} /></View>
      <View style={styles.grow}><Button variant="outline" label={unreadCount ? `🔔 ${unreadCount}` : '🔔 알림'}
        accessibilityLabel={unreadCount === null ? '알림함' : `알림함, 안 읽은 알림 ${unreadCount}개`} onPress={onNotifications} /></View>
    </View>
    {summary.status === 'loading' && <Body>오늘 현황을 불러오고 있어요.</Body>}
    {summary.status === 'error' && <Failure error={summary.error} retry={summary.retry} label="오늘 현황 다시 불러오기" />}
    {counts && <View style={styles.stats}>
      <Stat emoji="📋" count={counts.today_task_count} label="오늘 집안일" alert={counts.overdue_task_count ? `지남 ${counts.overdue_task_count}` : undefined}
        spoken={`오늘 집안일 ${counts.today_task_count}개${counts.overdue_task_count ? ` · 기한 지난 집안일 ${counts.overdue_task_count}개` : ''}`} />
      <Stat emoji="🧻" count={counts.replace_count} label="교체" spoken={`교체 예정 ${counts.replace_count}개 (7일 안·지남)`} />
      <Stat emoji="⏰" count={counts.expiry_count} label="만료" spoken={`만료 임박 ${counts.expiry_count}개 (30일 안·만료됨)`} />
    </View>}
    <View style={styles.row}>
      <View style={styles.grow}><Button label="✏️ 집안일" accessibilityLabel="집안일 추가" onPress={onAddTask} /></View>
      <View style={styles.grow}><Button variant="outline" label="📦 물건" accessibilityLabel="물건 추가" onPress={onAddItem} /></View>
      <View style={styles.grow}><Button variant="outline" label="📅 만료" accessibilityLabel="만료 추가" onPress={onAddDeadline} /></View>
    </View>
    {/* S24-K-A: only while something should be eaten; below the schedule it would go unseen. */}
    <FridgeRow householdId={householdId} refreshSignal={refreshSignal} onOpen={onOpenFridge} />
    {schedule}
    <ThanksCard householdId={householdId} refreshSignal={refreshSignal} onOpen={onOpenTask} />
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
