import { randomUUID } from 'expo-crypto';
import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { requestFor, useCommand, type PendingRequest } from '@/shared/commands';
import { useLoaded, usePagedList } from '@/shared/data';
import { householdToday } from '@/shared/dates';
import { Body, Button, Card, ChoiceGroup, EmptyState, Heading, ListRow, StatusMessage } from '@/shared/ui/components';
import { spacing } from '@/shared/ui/theme';
import {
  canComplete, canSnooze, completeFromNotification, countUnreadNotifications, listNotifications, markNotificationsRead,
  notificationDetail, notificationErrorMessage, notificationFilterChoices, notificationPath, notificationTitle,
  readFilterChoices, snoozeNotification, type InboxCursor, type InboxFilters, type InboxNotification,
} from './notifications';

type Props = {
  householdId: string;
  refreshSignal?: number;
  /** COM004_EVT_Open: the source's detail, after the row is read. */
  onOpen: (row: InboxNotification, path: string) => void;
  /** SET-002 from the inbox. */
  onSettings: () => void;
};
type Params = { householdId: string; filters: InboxFilters };
const fetchInbox = (params: Params, after: InboxCursor | null) => listNotifications({ ...params, after });
const fetchUnread = ({ householdId }: { householdId: string }) => countUnreadNotifications(householdId);
const newRequestId = () => randomUUID();

/** COM-004: my notifications in this household, newest first, with each source as it is now (TC-019). */
export function NotificationInbox({ householdId, refreshSignal = 0, onOpen, onSettings }: Props) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const today = householdToday();
  const [filters, setFilters] = useState<InboxFilters>({ kind: 'ALL', read: 'ALL' });
  const [changed, setChanged] = useState(0);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const signal = refreshSignal + changed;
  const list = usePagedList(fetchInbox, { householdId, filters }, notificationErrorMessage, signal);
  const unread = useLoaded(fetchUnread, { householdId }, notificationErrorMessage, signal);
  const unreadCount = unread.value ?? 0;
  const refresh = () => setChanged((value) => value + 1);

  // Every command ends in a fresh list: what it changed, or the newer state that stopped it.
  const act = (command: () => Promise<string | null>) => run(async () => {
    setNotice('');
    setError('');
    try {
      const done = await command();
      if (done) setNotice(done);
    } catch (failure) {
      setError(notificationErrorMessage(failure));
    }
    refresh();
  });
  const open = (row: InboxNotification, path: string) => run(async () => {
    setError('');
    // Opening reads the row; the source screen checks access and state again, so a failed read does not block it.
    if (!row.read_at) await markNotificationsRead(householdId, [row.id]).catch(() => undefined);
    onOpen(row, path);
    refresh();
  });
  const readAll = () => act(async () => {
    const count = await markNotificationsRead(householdId, null);
    return count ? `알림 ${count}개를 읽음으로 표시했어요.` : '새로 읽을 알림이 없어요.';
  });
  const complete = (row: InboxNotification) => act(async () => {
    const input = { kind: row.kind, subject: row.subject_id, due: row.due_on };
    await completeFromNotification(householdId, row, requestFor(pending, input, newRequestId), today);
    return row.kind === 'TASK' ? `할 일을 완료했어요: ${notificationTitle(row, me, names)}` : `오늘 교체를 기록했어요: ${notificationTitle(row, me, names)}`;
  });
  const snooze = (row: InboxNotification) => act(async () => {
    await snoozeNotification(row.id);
    return `내일 다시 알려 드릴게요: ${notificationTitle(row, me, names)}`;
  });

  return <>
    <Card>
      <Heading>{unread.status === 'ready' ? `안 읽은 알림 ${unreadCount}개` : '알림'}</Heading>
      <ChoiceGroup label="유형" options={notificationFilterChoices} value={filters.kind} onChange={(kind) => setFilters((current) => ({ ...current, kind }))} />
      <ChoiceGroup label="읽음 상태" options={readFilterChoices} value={filters.read} onChange={(read) => setFilters((current) => ({ ...current, read }))} />
      <Button variant="outline" label="전체 읽음" accessibilityLabel="이 가족 공간의 알림 모두 읽음으로 표시" disabled={busy || unreadCount === 0} onPress={readAll} />
      <Button variant="outline" label="알림 설정" onPress={onSettings} />
    </Card>
    {!!notice && <StatusMessage>{notice}</StatusMessage>}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    <Card>
      {list.status === 'loading' && <Body>알림을 불러오고 있어요.</Body>}
      {list.status === 'error' && <>
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{list.error}</Text>
        <Button label="다시 시도" onPress={list.retry} />
      </>}
      {list.status === 'ready' && !list.rows.length && (filters.kind === 'ALL' && filters.read === 'ALL'
        ? <EmptyState emoji="🔔">아직 받은 알림이 없어요.</EmptyState> : <EmptyState emoji="🔎">이 조건에 맞는 알림이 없어요.</EmptyState>)}
      {list.rows.map((row) => {
        const title = notificationTitle(row, me, names);
        const path = notificationPath(row);
        return <View key={row.id} style={{ gap: spacing.small }}>
          <ListRow title={title} detail={notificationDetail(row, today)} disabled={busy || !path}
            onPress={() => { if (path) open(row, path); }} />
          {(canComplete(row) || canSnooze(row)) && <View style={{ flexDirection: 'row', gap: spacing.small }}>
            {canComplete(row) && <View style={{ flex: 1 }}><Button label={row.kind === 'TASK' ? '바로 완료' : '교체 완료'}
              accessibilityLabel={`${title} ${row.kind === 'TASK' ? '바로 완료' : '오늘 교체 완료'}`} disabled={busy} onPress={() => complete(row)} /></View>}
            {canSnooze(row) && <View style={{ flex: 1 }}><Button variant="outline" label="미루기" accessibilityLabel={`${title} 알림 내일로 미루기`}
              disabled={busy} onPress={() => snooze(row)} /></View>}
          </View>}
        </View>;
      })}
      {list.rows.some((row) => row.source_state === 'DELETED') && <Body>삭제된 항목의 알림은 남지만 열 수 없어요.</Body>}
      {!!list.moreError && <Text accessibilityRole="alert">{list.moreError}</Text>}
      {list.hasMore && <Button variant="outline" label={list.loadingMore ? '불러오는 중…' : '더 보기'} disabled={list.loadingMore} onPress={list.loadMore} />}
    </Card>
  </>;
}
