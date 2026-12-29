import type { ReactElement } from 'react';
import { AppState } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { addDays, householdToday } from '@/shared/dates';
import { NotificationInbox } from '../NotificationInbox';
import {
  completeFromNotification, countUnreadNotifications, listNotifications, markNotificationsRead, notificationDetail,
  notificationPageSize, snoozeNotification, type InboxNotification,
} from '../notifications';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('expo-crypto', () => ({ randomUUID: () => 'request-1' }));
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me-account' } }, loading: false }) }));
jest.mock('../notifications', () => ({
  ...jest.requireActual('../notifications'), listNotifications: jest.fn(), countUnreadNotifications: jest.fn(),
  markNotificationsRead: jest.fn(), snoozeNotification: jest.fn(), completeFromNotification: jest.fn(),
}));

const today = householdToday();
const note = (id: number, extra: Partial<InboxNotification> = {}): InboxNotification => ({
  id, kind: 'TASK', subject_id: `o${id}`, due_on: today, days_before: 0, shown_at: '2026-12-11T00:30:00Z', read_at: null, snoozed: false,
  title: `집안일 ${id}`, source_state: 'OPEN', due_time: null, activity_kind: null, actor_id: null, ...extra,
});
const laundry = note(9, { title: '빨래' });
const filter = note(8, { kind: 'CONSUMABLE', subject_id: 'c8', title: '정수기 필터' });
const passport = note(7, { kind: 'DEADLINE', subject_id: 'd7', title: '여권', read_at: '2026-12-11T01:00:00Z' });
const done = note(6, { title: '설거지', source_state: 'DONE' });
const gone = note(5, { title: null, source_state: 'DELETED' });
const joined = note(4, { kind: 'FAMILY', subject_id: null, due_on: null, title: null, source_state: null, activity_kind: 'MEMBER_JOINED', actor_id: 'guest-account' });
const rows = [laundry, filter, passport, done, gone, joined];
const show = (element: ReactElement) => render(<SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>);
const label = (title: string, row: InboxNotification) => `${title}, ${notificationDetail(row, today)}`;
const handlers = () => ({ onOpen: jest.fn(), onSettings: jest.fn() });

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  jest.mocked(listNotifications).mockResolvedValue({ rows, next: null });
  jest.mocked(countUnreadNotifications).mockResolvedValue(5);
  jest.mocked(markNotificationsRead).mockResolvedValue(1);
});
afterEach(() => { jest.restoreAllMocks(); });

test('COM-004 lists each source as it is now; opening reads the row first, a gone source cannot open (TC-019)', async () => {
  const on = handlers();
  await show(<NotificationInbox householdId="home" {...on} />);
  expect(await screen.findByRole('header', { name: '안 읽은 알림 5개' })).toBeTruthy();
  expect(await screen.findByRole('button', { name: label('빨래', laundry) })).toBeTruthy();
  expect(screen.getByRole('button', { name: label('설거지', done) })).toBeTruthy();
  expect(screen.getByRole('button', { name: label('구성원 guest-ac님이 가족에 참여했어요', joined) })).toBeTruthy();
  const deleted = screen.getByRole('button', { name: label('삭제된 집안일', gone) });
  expect(deleted.props.accessibilityState).toMatchObject({ disabled: true });
  expect(screen.getByText('삭제된 항목의 알림은 남지만 열 수 없어요.')).toBeTruthy();
  // Done, deleted and family rows offer no actions; a deadline only snoozes (its new date is chosen on its detail).
  expect(screen.getAllByRole('button', { name: /바로 완료$/ })).toHaveLength(1);
  expect(screen.getByRole('button', { name: '정수기 필터 오늘 교체 완료' })).toBeTruthy();
  expect(screen.getAllByRole('button', { name: /알림 내일로 미루기$/ }).map((button) => button.props.accessibilityLabel))
    .toEqual(['빨래 알림 내일로 미루기', '정수기 필터 알림 내일로 미루기', '여권 알림 내일로 미루기']);

  await fireEvent.press(screen.getByRole('button', { name: label('빨래', laundry) }));
  await waitFor(() => expect(on.onOpen).toHaveBeenCalledWith(laundry, '/tasks/o9'));
  expect(markNotificationsRead).toHaveBeenCalledWith('home', [9]);
  // An already read row opens without another read; a failed read does not block opening.
  jest.mocked(markNotificationsRead).mockClear();
  await fireEvent.press(await screen.findByRole('button', { name: label('여권', passport) }));
  await waitFor(() => expect(on.onOpen).toHaveBeenLastCalledWith(passport, '/deadlines/d7'));
  expect(markNotificationsRead).not.toHaveBeenCalled();
  jest.mocked(markNotificationsRead).mockRejectedValueOnce(new Error('offline'));
  await fireEvent.press(await screen.findByRole('button', { name: label('구성원 guest-ac님이 가족에 참여했어요', joined) }));
  await waitFor(() => expect(on.onOpen).toHaveBeenLastCalledWith(joined, '/activity'));
  await fireEvent.press(screen.getByRole('button', { name: '알림 설정' }));
  expect(on.onSettings).toHaveBeenCalledTimes(1);
});

test('S23-D a thanks is a row that names its sender and the task; it opens the task and offers nothing else; its chip filters to them', async () => {
  const thanks = note(3, { kind: 'THANKS', subject_id: 'o-dishes', due_on: null, days_before: null, title: '설거지', source_state: null, actor_id: 'mom-account-id' });
  const orphan = note(2, { kind: 'THANKS', subject_id: 'o-gone', due_on: null, days_before: null, title: null, source_state: 'DELETED', actor_id: 'mom-account-id', read_at: '2026-12-11T01:00:00Z' });
  jest.mocked(listNotifications).mockResolvedValue({ rows: [thanks, orphan], next: null });
  const on = handlers();
  await show(<NotificationInbox householdId="home" {...on} />);
  const sent = await screen.findByRole('button', { name: label('구성원 mom-acco님이 고마워요를 보냈어요', thanks) });
  expect(notificationDetail(thanks, today)).toContain('고마워요 · 설거지 · 안 읽음');
  expect(screen.getByRole('button', { name: label('구성원 mom-acco님이 고마워요를 보냈어요', orphan) }).props.accessibilityState).toMatchObject({ disabled: true });
  expect(notificationDetail(orphan, today)).toContain('고마워요 · 삭제된 집안일 · 읽음');
  expect(screen.queryByRole('button', { name: /바로 완료$|교체 완료$|알림 내일로 미루기$/ })).toBeNull();

  await fireEvent.press(sent);
  await waitFor(() => expect(on.onOpen).toHaveBeenCalledWith(thanks, '/tasks/o-dishes'));
  expect(markNotificationsRead).toHaveBeenCalledWith('home', [3]);
  expect(completeFromNotification).not.toHaveBeenCalled();
  expect(snoozeNotification).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByRole('radio', { name: '고마워요' }));
  await waitFor(() => expect(listNotifications).toHaveBeenLastCalledWith({ householdId: 'home', filters: { kind: 'THANKS', read: 'ALL' }, after: null }));
  expect(screen.getAllByRole('radio').map((chip) => chip.props.accessibilityLabel))
    .toEqual(['전체', '집안일', '교체', '만료·생일', '가족 활동', '고마워요', '가족 소식', '냉장고', '전체', '안 읽음']);
});

test('S23-J-B the week\'s news is a row of its own: it names its week, opens the news and offers nothing else; its chip filters to it', async () => {
  const week = note(3, { kind: 'NEWS', subject_id: null, due_on: '2026-12-21', days_before: null, title: null, source_state: null, shown_at: '2026-12-27T10:00:00Z' });
  const before = note(2, { ...week, id: 2, due_on: '2026-12-14', read_at: '2026-12-20T11:00:00Z', shown_at: '2026-12-20T10:00:00Z' });
  jest.mocked(listNotifications).mockResolvedValue({ rows: [week, before], next: null });
  const on = handlers();
  await show(<NotificationInbox householdId="home" {...on} />);
  const row = await screen.findByRole('button', { name: label('한 주 동안 가족이 함께 한 일을 모아 봤어요', week) });
  expect(notificationDetail(week, today)).toBe('가족 소식 · 12월 21일 ~ 12월 27일 · 안 읽음 · 12월 27일 19:00');
  expect(screen.getByRole('button', { name: label('한 주 동안 가족이 함께 한 일을 모아 봤어요', before) })).toBeTruthy();
  expect(notificationDetail(before, today)).toBe('가족 소식 · 12월 14일 ~ 12월 20일 · 읽음 · 12월 20일 19:00');
  expect(screen.queryByRole('button', { name: /바로 완료$|교체 완료$|알림 내일로 미루기$/ })).toBeNull();

  await fireEvent.press(row);
  await waitFor(() => expect(on.onOpen).toHaveBeenCalledWith(week, '/news'));
  expect(markNotificationsRead).toHaveBeenCalledWith('home', [3]);
  await fireEvent.press(screen.getByRole('radio', { name: '가족 소식' }));
  await waitFor(() => expect(listNotifications).toHaveBeenLastCalledWith({ householdId: 'home', filters: { kind: 'NEWS', read: 'ALL' }, after: null }));
});

test('S24-B-B a use-by date is a row that names the food there now, opens the fridge and offers nothing else; its chip filters to it', async () => {
  const milk = note(5, { kind: 'FRIDGE', subject_id: null, due_on: today, days_before: 0, title: '우유 외 1개', source_state: 'OPEN' });
  const eaten = note(4, { ...milk, id: 4, due_on: addDays(today, 3), days_before: 3, title: null, source_state: 'DONE' });
  jest.mocked(listNotifications).mockResolvedValue({ rows: [milk, eaten], next: null });
  const on = handlers();
  await show(<NotificationInbox householdId="home" {...on} />);
  const row = await screen.findByRole('button', { name: label('우유 외 1개', milk) });
  expect(notificationDetail(milk, today)).toContain('냉장고 · 오늘까지 · 안 읽음');
  const old = () => screen.getByRole('button', { name: label('이 날짜의 음식이 이제 없어요', eaten) });
  expect(old()).toBeTruthy();
  expect(screen.queryByRole('button', { name: /바로 완료$|교체 완료$|알림 내일로 미루기$/ })).toBeNull();
  expect(screen.queryByText('삭제된 항목의 알림은 남지만 열 수 없어요.')).toBeNull();

  await fireEvent.press(row);
  await waitFor(() => expect(on.onOpen).toHaveBeenCalledWith(milk, '/fridge'));
  expect(markNotificationsRead).toHaveBeenCalledWith('home', [5]);
  await waitFor(() => expect(old().props.accessibilityState).toMatchObject({ disabled: false }));
  await fireEvent.press(old());
  await waitFor(() => expect(on.onOpen).toHaveBeenLastCalledWith(eaten, '/fridge'));
  await fireEvent.press(screen.getByRole('radio', { name: '냉장고' }));
  await waitFor(() => expect(listNotifications).toHaveBeenLastCalledWith({ householdId: 'home', filters: { kind: 'FRIDGE', read: 'ALL' }, after: null }));
});

test('read all, quick complete and snooze each end in a fresh list; a newer state is explained', async () => {
  await show(<NotificationInbox householdId="home" {...handlers()} />);
  await screen.findByRole('button', { name: label('빨래', laundry) });
  jest.mocked(markNotificationsRead).mockResolvedValueOnce(5);
  jest.mocked(countUnreadNotifications).mockResolvedValue(0);
  await fireEvent.press(screen.getByRole('button', { name: '이 가족 공간의 알림 모두 읽음으로 표시' }));
  expect(await screen.findByText('알림 5개를 읽음으로 표시했어요.')).toBeTruthy();
  expect(markNotificationsRead).toHaveBeenLastCalledWith('home', null);
  expect(await screen.findByRole('header', { name: '안 읽은 알림 0개' })).toBeTruthy();
  await waitFor(() => expect(screen.getByRole('button', { name: '이 가족 공간의 알림 모두 읽음으로 표시' }).props.accessibilityState).toMatchObject({ disabled: true }));

  await fireEvent.press(await screen.findByRole('button', { name: '빨래 바로 완료' }));
  expect(await screen.findByText('집안일을 완료했어요: 빨래')).toBeTruthy();
  expect(completeFromNotification).toHaveBeenCalledWith('home', laundry, 'request-1', today);
  const calls = jest.mocked(listNotifications).mock.calls.length;
  jest.mocked(completeFromNotification).mockRejectedValueOnce({ code: 'P0001', message: 'ALREADY_REPLACED' });
  await fireEvent.press(await screen.findByRole('button', { name: '정수기 필터 오늘 교체 완료' }));
  expect(await screen.findByText('이미 처리된 항목이에요. 최신 상태로 새로 고쳤어요.')).toBeTruthy();
  await waitFor(() => expect(jest.mocked(listNotifications).mock.calls.length).toBeGreaterThan(calls));

  await fireEvent.press(await screen.findByRole('button', { name: '여권 알림 내일로 미루기' }));
  expect(await screen.findByText('내일 다시 알려 드릴게요: 여권')).toBeTruthy();
  expect(snoozeNotification).toHaveBeenCalledWith(7);
});

test('filters by kind and read state, pages on, and says when nothing matches or loading failed', async () => {
  const page = Array.from({ length: notificationPageSize }, (_, n) => note(100 - n));
  jest.mocked(listNotifications).mockImplementation(async ({ after }) => (after ? { rows: [note(1, { title: '마지막' })], next: null }
    : { rows: page, next: { at: '2026-12-11T00:00:00Z', id: 81 } }));
  await show(<NotificationInbox householdId="home" {...handlers()} />);
  await fireEvent.press(await screen.findByRole('button', { name: '더 보기' }));
  expect(await screen.findByRole('button', { name: label('마지막', note(1, { title: '마지막' })) })).toBeTruthy();
  expect(listNotifications).toHaveBeenLastCalledWith({ householdId: 'home', filters: { kind: 'ALL', read: 'ALL' }, after: { at: '2026-12-11T00:00:00Z', id: 81 } });

  jest.mocked(listNotifications).mockResolvedValue({ rows: [], next: null });
  await fireEvent.press(screen.getByRole('radio', { name: '교체' }));
  await fireEvent.press(screen.getByRole('radio', { name: '안 읽음' }));
  expect(await screen.findByText('이 조건에 맞는 알림이 없어요.')).toBeTruthy();
  expect(listNotifications).toHaveBeenLastCalledWith({ householdId: 'home', filters: { kind: 'CONSUMABLE', read: 'UNREAD' }, after: null });

  jest.mocked(listNotifications).mockRejectedValue({ code: '42501', message: 'NOT_MEMBER' });
  await screen.unmount();
  await show(<NotificationInbox householdId="home" {...handlers()} />);
  expect(await screen.findByText('이 항목을 처리할 권한이 없어요.')).toBeTruthy();
  jest.mocked(listNotifications).mockResolvedValue({ rows: [], next: null });
  await fireEvent.press(screen.getByRole('button', { name: '다시 시도' }));
  expect(await screen.findByText('아직 받은 알림이 없어요.')).toBeTruthy();
});

test('S23-F the reminder of a birthday reads as one and opens the birthday under its own title', async () => {
  const birthday = note(3, { kind: 'DEADLINE', subject_id: 'b3', title: '엄마 생일', days_before: 7, category: 'BIRTHDAY' });
  const moved = note(2, { kind: 'DEADLINE', subject_id: 'b2', title: '하준 생일', source_state: 'DONE', category: 'BIRTHDAY', read_at: '2026-12-11T01:00:00Z' });
  jest.mocked(listNotifications).mockResolvedValue({ rows: [birthday, moved, passport], next: null });
  const on = handlers();
  await show(<NotificationInbox householdId="home" {...on} />);
  const row = await screen.findByRole('button', { name: label('엄마 생일', birthday) });
  expect(notificationDetail(birthday, today)).toMatch(/^생일 오늘 · 안 읽음 · /);
  expect(notificationDetail(moved, today)).toMatch(/^생일 오늘 · 지난 생일 · 읽음 · /);
  expect(screen.getByRole('button', { name: label('하준 생일', moved) })).toBeTruthy();
  // Like any deadline it can be put off, not completed here; one that has passed offers nothing.
  expect(screen.getAllByRole('button', { name: /알림 내일로 미루기$/ }).map((button) => button.props.accessibilityLabel))
    .toEqual(['엄마 생일 알림 내일로 미루기', '여권 알림 내일로 미루기']);
  expect(screen.queryByRole('button', { name: /바로 완료$|교체 완료$/ })).toBeNull();

  await fireEvent.press(row);
  await waitFor(() => expect(on.onOpen).toHaveBeenCalledWith(birthday, '/deadlines/b3?category=BIRTHDAY'));
  await fireEvent.press(await screen.findByRole('button', { name: label('여권', passport) }));
  await waitFor(() => expect(on.onOpen).toHaveBeenLastCalledWith(passport, '/deadlines/d7'));
});
