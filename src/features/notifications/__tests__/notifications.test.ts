import { getConsumable, replaceConsumable } from '@/features/consumables/consumables';
import { changeTaskStatus } from '@/features/tasks/tasks';
import { supabase } from '@/lib/supabase';
import { addDays, formatDay } from '@/shared/dates';
import {
  canComplete, canSnooze, completeFromNotification, getNotificationSettings, listNotifications, markNotificationsRead,
  notificationDetail, notificationErrorMessage, notificationFilterChoices, notificationKinds, notificationPageSize, notificationPath,
  notificationTitle, quietWindowLabel,
  resetSettings, saveNotificationSettings, settingsErrorMessage, snoozeNotification, typeToggles, validateQuietWindow, defaultNotificationSettings,
  type InboxNotification,
} from '../notifications';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('@/features/tasks/tasks', () => ({ changeTaskStatus: jest.fn() }));
jest.mock('@/features/consumables/consumables', () => ({ getConsumable: jest.fn(), replaceConsumable: jest.fn() }));

const today = '2026-12-11';
const row = (extra: Partial<InboxNotification>): InboxNotification => ({
  id: 7, kind: 'TASK', subject_id: 'o1', due_on: today, days_before: 0, shown_at: '2026-12-11T00:30:00.123456+00:00', read_at: null,
  snoozed: false, title: '빨래', source_state: 'OPEN', due_time: '18:30:00', activity_kind: null, actor_id: null, ...extra,
});
const rpc = () => jest.mocked(supabase!.rpc);
beforeEach(() => { jest.resetAllMocks(); });

test('a row names the source as it is now (TC-019): title, due words, done or deleted, read state and arrival', () => {
  expect([notificationTitle(row({}), 'me'), notificationDetail(row({}), today)]).toEqual(['빨래', '집안일 · 오늘 18:30까지 · 안 읽음 · 12월 11일 09:30']);
  expect(notificationDetail(row({ due_on: '2026-12-12', due_time: null, read_at: today, snoozed: true }), today))
    .toBe('집안일 · 내일까지 · 미룬 알림 · 읽음 · 12월 11일 09:30');
  expect(notificationDetail(row({ source_state: 'DONE' }), today)).toContain('완료됨');
  // S24-F: a chore passed over is neither done nor open; its detail still opens, where it can be put right.
  const passed = row({ source_state: 'SKIPPED' });
  expect(notificationDetail(passed, today)).toContain('까지 · 넘어감 · ');
  expect([notificationPath(passed), canComplete(passed), canSnooze(passed)]).toEqual([`/tasks/${passed.subject_id}`, false, false]);
  expect([notificationTitle(row({ source_state: 'DELETED', title: null }), 'me'), notificationDetail(row({ source_state: 'DELETED', title: null }), today)])
    .toEqual(['삭제된 집안일', '집안일 · 오늘 18:30까지 · 삭제되어 열 수 없음 · 안 읽음 · 12월 11일 09:30']);
  expect(notificationDetail(row({ kind: 'CONSUMABLE', title: '정수기 필터', source_state: 'DONE', due_time: null }), today)).toBe('교체일 오늘 · 교체됨 · 안 읽음 · 12월 11일 09:30');
  expect(notificationDetail(row({ kind: 'DEADLINE', title: '여권', source_state: 'DONE', due_on: '2026-12-20', due_time: null }), today))
    .toBe('만료일 12월 20일 (일) · 갱신됨 · 안 읽음 · 12월 11일 09:30');
  expect(notificationTitle(row({ kind: 'CONSUMABLE', title: null, source_state: 'DELETED' }), 'me')).toBe('삭제된 소모품');
  expect(notificationTitle(row({ kind: 'DEADLINE', title: null, source_state: 'DELETED' }), 'me')).toBe('삭제된 만료일');
  const joined = row({ kind: 'FAMILY', subject_id: null, due_on: null, title: null, source_state: null, activity_kind: 'MEMBER_JOINED', actor_id: 'guest-account-id' });
  expect([notificationTitle(joined, 'me'), notificationDetail(joined, today)]).toEqual(['구성원 guest-ac님이 가족에 참여했어요', '가족 활동 · 안 읽음 · 12월 11일 09:30']);
  // S18: a member's nickname, when known, instead of the account id.
  expect(notificationTitle(joined, 'me', new Map([['guest-account-id', '엄마']]))).toBe('엄마님이 가족에 참여했어요');
  expect(notificationTitle({ ...joined, activity_kind: 'ADMIN_TRANSFERRED' }, 'me')).toBe('가족 관리자가 바뀌었어요');
});

test('open, complete and snooze follow the source state; a gone source opens nothing', () => {
  expect(['TASK', 'CONSUMABLE', 'DEADLINE'].map((kind) => notificationPath(row({ kind: kind as InboxNotification['kind'] }))))
    .toEqual(['/tasks/o1', '/consumables/o1', '/deadlines/o1']);
  expect(notificationPath(row({ source_state: 'DELETED' }))).toBeNull();
  expect(notificationPath(row({ kind: 'FAMILY', subject_id: null, source_state: null }))).toBe('/activity');
  expect([canComplete(row({})), canComplete(row({ kind: 'CONSUMABLE' })), canComplete(row({ kind: 'DEADLINE' })), canComplete(row({ source_state: 'DONE' }))])
    .toEqual([true, true, false, false]);
  expect([canSnooze(row({})), canSnooze(row({ kind: 'DEADLINE' })), canSnooze(row({ kind: 'FAMILY', source_state: null })), canSnooze(row({ source_state: 'DELETED' }))])
    .toEqual([true, true, false, false]);
});

test('S23-D a thanks names who sent it, then the task it is for; it opens that task and has nothing to complete or snooze', () => {
  const thanks = row({ kind: 'THANKS', subject_id: 'o1', due_on: null, days_before: null, title: '설거지', source_state: null, due_time: null, actor_id: 'mom-account-id' });
  expect([notificationTitle(thanks, 'me'), notificationDetail(thanks, today)])
    .toEqual(['구성원 mom-acco님이 고마워요를 보냈어요', '고마워요 · 설거지 · 안 읽음 · 12월 11일 09:30']);
  expect(notificationTitle(thanks, 'me', new Map([['mom-account-id', '엄마']]))).toBe('엄마님이 고마워요를 보냈어요');
  // The task was deleted afterwards: the thanks stays, and says so instead of opening.
  const gone = row({ ...thanks, title: null, source_state: 'DELETED', read_at: today });
  expect([notificationTitle(gone, 'me', new Map([['mom-account-id', '엄마']])), notificationDetail(gone, today)])
    .toEqual(['엄마님이 고마워요를 보냈어요', '고마워요 · 삭제된 집안일 · 읽음 · 12월 11일 09:30']);
  expect(notificationDetail(row({ ...thanks, title: null }), today)).toBe('고마워요 · 삭제된 집안일 · 안 읽음 · 12월 11일 09:30');
  // Deleted wins over a title that still came with the row.
  expect(notificationDetail(row({ ...thanks, source_state: 'DELETED' }), today)).toBe('고마워요 · 삭제된 집안일 · 안 읽음 · 12월 11일 09:30');
  // A thanks has no due day: one that came with it would not turn it into a reminder.
  expect(notificationDetail(row({ ...thanks, due_on: today, due_time: '18:30:00' }), today)).toBe('고마워요 · 설거지 · 안 읽음 · 12월 11일 09:30');
  expect([notificationPath(thanks), notificationPath(gone), notificationPath(row({ ...thanks, subject_id: null }))]).toEqual(['/tasks/o1', null, null]);
  expect([canComplete(thanks), canSnooze(thanks), canComplete(gone), canSnooze(gone)]).toEqual([false, false, false, false]);
  // COM-004 filters: every kind has its chip, the thanks after family activity.
  expect(notificationFilterChoices).toEqual([
    { value: 'ALL', label: '전체' }, { value: 'TASK', label: '집안일' }, { value: 'CONSUMABLE', label: '교체' },
    { value: 'DEADLINE', label: '만료·생일' }, { value: 'FAMILY', label: '가족 활동' }, { value: 'THANKS', label: '고마워요' },
    { value: 'NEWS', label: '가족 소식' }, { value: 'FRIDGE', label: '냉장고' },
  ]);
});

test('S23-J-B the week\'s news names its week, opens the household\'s weeks and has nothing to complete or snooze', () => {
  const week = row({ kind: 'NEWS', subject_id: null, due_on: '2026-12-21', days_before: null, title: null, source_state: null, due_time: null,
    shown_at: '2026-12-27T10:00:00+00:00' });
  const words = '가족 소식 · 12월 21일 ~ 12월 27일 · 안 읽음 · 12월 27일 19:00';
  expect([notificationTitle(week, 'me'), notificationDetail(week, today)]).toEqual(['한 주 동안 가족이 함께 한 일을 모아 봤어요', words]);
  // A week across the new year is named by its Monday and its Sunday.
  expect(notificationDetail(row({ ...week, due_on: '2026-12-28', read_at: today }), today)).toBe('가족 소식 · 12월 28일 ~ 1월 3일 · 읽음 · 12월 27일 19:00');
  // A row without its week (none is made so) still says what it is.
  expect(notificationDetail(row({ ...week, due_on: null }), today)).toBe('가족 소식 · 안 읽음 · 12월 27일 19:00');
  // A title, state or subject that came with it changes nothing: the news is about no one thing.
  const odd = row({ ...week, subject_id: 'o1', title: '빨래', source_state: 'OPEN', actor_id: 'mom-account-id' });
  expect([notificationTitle(odd, 'me'), notificationDetail(odd, today), notificationTitle(row({ ...odd, source_state: 'DELETED' }), 'me')])
    .toEqual(['한 주 동안 가족이 함께 한 일을 모아 봤어요', words, '한 주 동안 가족이 함께 한 일을 모아 봤어요']);
  expect([notificationDetail(row({ ...odd, source_state: 'DONE' }), today), notificationDetail(row({ ...odd, source_state: 'DELETED' }), today)])
    .toEqual([words, words]);
  expect([notificationPath(week), notificationPath(odd), notificationPath(row({ ...odd, source_state: 'DELETED' }))]).toEqual(['/news', '/news', '/news']);
  expect([canComplete(week), canSnooze(week), canComplete(odd), canSnooze(odd)]).toEqual([false, false, false, false]);
  // Nor is a thanks or family activity put off, whatever state came with it.
  expect([canSnooze(row({ kind: 'THANKS', source_state: 'OPEN' })), canSnooze(row({ kind: 'FAMILY', source_state: 'OPEN' }))]).toEqual([false, false]);
});

test('S24-B-B a use-by date names what the fridge has with it now, opens the fridge and has nothing to complete or snooze', () => {
  const soon = row({ kind: 'FRIDGE', subject_id: null, due_on: addDays(today, 3), days_before: 3, title: '우유 외 1개', source_state: 'OPEN', due_time: null });
  expect([notificationTitle(soon, 'me'), notificationDetail(soon, today)])
    .toEqual(['우유 외 1개', `냉장고 · ${formatDay(addDays(today, 3), today)}까지 · 안 읽음 · 12월 11일 09:30`]);
  // The day itself, read; and the notice kept after its day, with the food still there.
  expect(notificationDetail(row({ ...soon, due_on: today, days_before: 0, read_at: today }), today)).toBe('냉장고 · 오늘까지 · 읽음 · 12월 11일 09:30');
  expect(notificationTitle(row({ ...soon, due_on: addDays(today, -4) }), 'me')).toBe('우유 외 1개');
  // Eaten or given another date since: the row says so in its first line and nowhere else, and still opens the fridge.
  const gone = row({ ...soon, title: null, source_state: 'DONE' });
  expect([notificationTitle(gone, 'me'), notificationDetail(gone, today)])
    .toEqual(['이 날짜의 음식이 이제 없어요', `냉장고 · ${formatDay(addDays(today, 3), today)}까지 · 안 읽음 · 12월 11일 09:30`]);
  expect(notificationDetail(row({ ...soon, due_on: null }), today)).toBe('냉장고 · 안 읽음 · 12월 11일 09:30');
  expect([notificationPath(soon), notificationPath(gone)]).toEqual(['/fridge', '/fridge']);
  expect([canComplete(soon), canSnooze(soon), canComplete(gone), canSnooze(gone)]).toEqual([false, false, false, false]);
  // Its switch is the one for expiry dates and birthdays, and says so.
  expect(typeToggles.filter((toggle) => /소비기한/.test(toggle.label + toggle.detail)))
    .toEqual([{ key: 'deadline_enabled', label: '만료·생일·소비기한 알림', detail: '만료일, 가족 생일, 냉장고 소비기한' }]);
  // COM-004 filters: the fridge has the last chip.
  expect(notificationKinds).toEqual(['TASK', 'CONSUMABLE', 'DEADLINE', 'FAMILY', 'THANKS', 'NEWS', 'FRIDGE']);
  expect(notificationFilterChoices.at(-1)).toEqual({ value: 'FRIDGE', label: '냉장고' });
});

test('the list pages by the last row\'s time and id; reads, snoozes and errors pass through', async () => {
  const full = Array.from({ length: notificationPageSize }, (_, n) => row({ id: 100 - n, shown_at: `2026-12-11T00:${String(59 - n).padStart(2, '0')}:00.5+00:00` }));
  rpc().mockResolvedValueOnce({ data: full, error: null } as never);
  const first = await listNotifications({ householdId: 'home', filters: { kind: 'TASK', read: 'UNREAD' } });
  expect(rpc()).toHaveBeenLastCalledWith('list_notifications', {
    p_household_id: 'home', p_kind: 'TASK', p_unread_only: true, p_before_at: null, p_before_id: null, p_limit: notificationPageSize,
  });
  expect(first.next).toEqual({ at: '2026-12-11T00:40:00.5+00:00', id: 81 });
  rpc().mockResolvedValueOnce({ data: [row({})], error: null } as never);
  expect((await listNotifications({ householdId: 'home', filters: { kind: 'ALL', read: 'ALL' }, after: first.next })).next).toBeNull();
  expect(rpc()).toHaveBeenLastCalledWith('list_notifications', expect.objectContaining({ p_kind: 'ALL', p_unread_only: false, p_before_at: '2026-12-11T00:40:00.5+00:00', p_before_id: 81 }));

  rpc().mockResolvedValueOnce({ data: 4, error: null } as never);
  expect(await markNotificationsRead('home', null)).toBe(4);
  expect(rpc()).toHaveBeenLastCalledWith('mark_notifications_read', { p_household_id: 'home', p_ids: null });
  rpc().mockResolvedValueOnce({ data: [{ notification_id: 7, snoozed_until: '2026-12-12T00:30:00Z' }], error: null } as never);
  expect(await snoozeNotification(7)).toEqual({ notification_id: 7, snoozed_until: '2026-12-12T00:30:00Z' });
  expect(rpc()).toHaveBeenLastCalledWith('snooze_notification', { p_notification_id: 7, p_until: null });
  rpc().mockResolvedValueOnce({ data: null, error: { code: 'PT409', message: 'SOURCE_CHANGED' } } as never);
  await expect(snoozeNotification(7)).rejects.toEqual({ code: 'PT409', message: 'SOURCE_CHANGED' });

  expect(notificationErrorMessage({ code: 'PT409', message: 'SOURCE_CHANGED' })).toBe('이미 처리된 항목이에요. 최신 상태로 새로 고쳤어요.');
  expect(notificationErrorMessage({ code: 'P0001', message: 'ALREADY_DONE' })).toBe('이미 처리된 항목이에요. 최신 상태로 새로 고쳤어요.');
  expect(notificationErrorMessage({ code: 'P0001', message: 'STEPS_REMAINING' })).toBe('아직 끝나지 않은 단계가 있어요. 상세에서 단계를 확인해 주세요.');
  expect(notificationErrorMessage({ code: 'PT404', message: 'NOT_FOUND' })).toBe('이 항목을 찾을 수 없어요. 목록을 새로 고쳤어요.');
  expect(notificationErrorMessage({ code: '22023', message: 'NOT_SNOOZABLE' })).toBe('이 알림은 미룰 수 없어요.');
  expect(notificationErrorMessage({ code: '42501', message: 'FORBIDDEN' })).toBe('이 항목을 처리할 권한이 없어요.');
  expect(notificationErrorMessage(new Error('boom'))).toBe('알림을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
});

test('quick complete runs the source\'s own command first, then reads the row (two events)', async () => {
  rpc().mockResolvedValue({ data: 1, error: null } as never);
  await completeFromNotification('home', row({}), 'req-1', today);
  expect(changeTaskStatus).toHaveBeenCalledWith({ householdId: 'home', occurrenceId: 'o1', action: 'COMPLETE' }, 'req-1');
  expect(rpc()).toHaveBeenLastCalledWith('mark_notifications_read', { p_household_id: 'home', p_ids: [7] });

  jest.mocked(getConsumable).mockResolvedValue({ next_replace_on: today, round: 3 } as never);
  await completeFromNotification('home', row({ kind: 'CONSUMABLE', subject_id: 'c1' }), 'req-2', today);
  expect(replaceConsumable).toHaveBeenCalledWith({ householdId: 'home', consumableId: 'c1', expectedRound: 3, replacedOn: today }, 'req-2');

  // Replaced elsewhere since: the asked round is gone, nothing is recorded and the row stays unread.
  rpc().mockClear();
  jest.mocked(replaceConsumable).mockClear();
  jest.mocked(getConsumable).mockResolvedValue({ next_replace_on: '2027-01-11', round: 4 } as never);
  await expect(completeFromNotification('home', row({ kind: 'CONSUMABLE', subject_id: 'c1' }), 'req-3', today)).rejects.toMatchObject({ code: 'PT409' });
  expect(replaceConsumable).not.toHaveBeenCalled();
  expect(rpc()).not.toHaveBeenCalled();
  jest.mocked(changeTaskStatus).mockRejectedValueOnce({ code: 'P0001', message: 'ALREADY_DONE' });
  await expect(completeFromNotification('home', row({}), 'req-4', today)).rejects.toEqual({ code: 'P0001', message: 'ALREADY_DONE' });
  expect(rpc()).not.toHaveBeenCalled();
  await expect(completeFromNotification('home', row({ kind: 'DEADLINE' }), 'req-5', today)).rejects.toMatchObject({ code: '22023' });
});

test('SET-002: quiet window checks, labels, and whole saves against the version read', async () => {
  expect(validateQuietWindow('22:00', '08:00')).toEqual({});
  expect(validateQuietWindow('13:00', '15:30')).toEqual({});
  expect(validateQuietWindow('24:00', '8:00')).toEqual({ start: '시작 시각을 00:00~23:59 형식으로 입력해 주세요.', end: '종료 시각을 00:00~23:59 형식으로 입력해 주세요.' });
  expect(validateQuietWindow('22:00', '22:00')).toEqual({ end: '시작과 종료 시각이 같을 수 없어요.' });
  expect([quietWindowLabel('22:00', '08:00'), quietWindowLabel('13:00', '15:30')]).toEqual(['22:00 ~ 다음 날 08:00', '13:00 ~ 15:30']);

  const stored = { ...defaultNotificationSettings, quiet_start: '22:00:00', quiet_end: '08:00:00', version: 0 };
  rpc().mockResolvedValueOnce({ data: [stored], error: null } as never);
  expect(await getNotificationSettings()).toEqual({ ...defaultNotificationSettings, version: 0 });
  rpc().mockResolvedValueOnce({ data: [{ ...stored, task_enabled: false, version: 1 }], error: null } as never);
  expect((await saveNotificationSettings(0, { ...defaultNotificationSettings, task_enabled: false })).version).toBe(1);
  expect(rpc()).toHaveBeenLastCalledWith('save_notification_settings', {
    p_expected_version: 0, p_push_enabled: true, p_task_enabled: false, p_consumable_enabled: true, p_deadline_enabled: true,
    p_family_activity_enabled: false, p_quiet_enabled: false, p_quiet_start: '22:00', p_quiet_end: '08:00',
  });
  // S23-J-B: a server with the news switch gives it and is sent it back; reset turns it on only there.
  rpc().mockResolvedValueOnce({ data: [{ ...stored, news_enabled: true, version: 1 }], error: null } as never);
  const withNews = await getNotificationSettings();
  expect(withNews).toEqual({ ...defaultNotificationSettings, news_enabled: true, version: 1 });
  rpc().mockResolvedValueOnce({ data: [{ ...stored, news_enabled: false, version: 2 }], error: null } as never);
  expect((await saveNotificationSettings(1, { ...defaultNotificationSettings, news_enabled: false })).news_enabled).toBe(false);
  expect(rpc()).toHaveBeenLastCalledWith('save_notification_settings', {
    p_expected_version: 1, p_push_enabled: true, p_task_enabled: true, p_consumable_enabled: true, p_deadline_enabled: true,
    p_family_activity_enabled: false, p_quiet_enabled: false, p_quiet_start: '22:00', p_quiet_end: '08:00', p_news_enabled: false,
  });
  expect([resetSettings(withNews), resetSettings({ ...defaultNotificationSettings, version: 3 })])
    .toEqual([{ ...defaultNotificationSettings, news_enabled: true }, defaultNotificationSettings]);
  expect(settingsErrorMessage({ code: 'PT409', message: 'SETTINGS_CHANGED' })).toBe('다른 기기에서 설정이 바뀌어 최신 설정을 다시 불러왔어요. 다시 확인해 주세요.');
  expect(settingsErrorMessage({ code: '22023', message: 'QUIET_WINDOW' })).toBe('방해금지 시작과 종료 시각을 확인해 주세요.');
  expect(settingsErrorMessage(new Error('boom'))).toBe('알림 설정을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.');
});

test('S23-F the reminder of a birthday is worded as one: its day, that it has passed, that it was deleted, and where it opens', () => {
  const birthday = row({ kind: 'DEADLINE', subject_id: 'b1', title: '엄마 생일', due_on: '2026-12-18', due_time: null, days_before: 7, category: 'BIRTHDAY' });
  expect([notificationTitle(birthday, 'me'), notificationDetail(birthday, today)]).toEqual(['엄마 생일', '생일 12월 18일 (금) · 안 읽음 · 12월 11일 09:30']);
  expect(notificationDetail(row({ ...birthday, due_on: today }), today)).toBe('생일 오늘 · 안 읽음 · 12월 11일 09:30');
  // A yearly birthday that moved on to its next year was not "renewed".
  expect(notificationDetail(row({ ...birthday, source_state: 'DONE', read_at: today }), today)).toBe('생일 12월 18일 (금) · 지난 생일 · 읽음 · 12월 11일 09:30');
  expect([notificationTitle(row({ ...birthday, source_state: 'DELETED', title: null }), 'me'), notificationDetail(row({ ...birthday, source_state: 'DELETED', title: null }), today)])
    .toEqual(['삭제된 생일', '생일 12월 18일 (금) · 삭제되어 열 수 없음 · 안 읽음 · 12월 11일 09:30']);
  expect(notificationTitle(row({ ...birthday, title: null }), 'me')).toBe('삭제된 생일');
  expect(notificationPath(birthday)).toBe('/deadlines/b1?category=BIRTHDAY');
  expect(notificationPath(row({ ...birthday, source_state: 'DELETED' }))).toBeNull();
  // Its new day is set on its detail (or by itself), so it only opens or snoozes, like any deadline.
  expect([canComplete(birthday), canSnooze(birthday)]).toEqual([false, true]);

  // An expiry, a row of an older server (no category) and another kind keep their words.
  const expiry = row({ ...birthday, title: '여권', category: 'DOCUMENT' });
  expect([notificationDetail(expiry, today), notificationPath(expiry)]).toEqual(['만료일 12월 18일 (금) · 안 읽음 · 12월 11일 09:30', '/deadlines/b1']);
  const older = row({ kind: 'DEADLINE', subject_id: 'd1', title: '여권', due_on: '2026-12-18', due_time: null });
  expect([notificationDetail(older, today), notificationPath(older), notificationTitle(row({ ...older, title: null }), 'me')])
    .toEqual(['만료일 12월 18일 (금) · 안 읽음 · 12월 11일 09:30', '/deadlines/d1', '삭제된 만료일']);
  expect(notificationDetail(row({ ...older, category: null, source_state: 'DONE' }), today)).toContain('갱신됨');
  const task = row({ category: 'BIRTHDAY' as never });
  expect([notificationDetail(task, today), notificationPath(task), notificationTitle(row({ ...task, title: null }), 'me')])
    .toEqual(['집안일 · 오늘 18:30까지 · 안 읽음 · 12월 11일 09:30', '/tasks/o1', '삭제된 집안일']);
});
