import { supabase } from '@/lib/supabase';
import {
  activityDetail, activityErrorMessage, activityPageSize, activityPath, defaultActivityFilters, listFamilyActivity, validateActivityRange,
  type Activity,
} from '../activity';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));

const today = '2026-12-11';
const row = (extra: Partial<Activity>): Activity => ({
  kind: 'ITEM', action: 'CREATED', actor_id: 'me', occurred_at: '2026-12-11T00:30:00.123456+00:00', target_id: 't1', title: '공기청정기',
  item_name: null, detail: null, source_deleted: false, cursor_key: 'I-1', total_count: 1, ...extra,
});
beforeEach(() => { jest.resetAllMocks(); });

test('the default period is the last 30 days; dates must be real and in order', () => {
  expect(defaultActivityFilters(today)).toEqual({ type: 'ALL', member: null, from: '2026-11-11', to: today });
  expect(validateActivityRange('2026-11-11', today)).toEqual({});
  expect(validateActivityRange(today, today)).toEqual({});
  expect(validateActivityRange('2026-02-30', today)).toEqual({ from: '시작 날짜를 2026-03-01처럼 입력해 주세요.' });
  expect(validateActivityRange(today, '내일')).toEqual({ to: '종료 날짜를 2026-03-31처럼 입력해 주세요.' });
  expect(validateActivityRange(today, '2026-12-10')).toEqual({ to: '종료 날짜는 시작 날짜와 같거나 뒤여야 해요.' });
});

test('a row says who did what, the change, when, and whether its source is gone; a gone source cannot be opened', () => {
  expect(activityDetail(row({}), 'me', today)).toBe('나 · 물건 등록 · 12월 11일 09:30');
  expect(activityDetail(row({ action: 'MOVED', actor_id: 'other-account', detail: { from: '거실', to: '안방' } }), 'me', today))
    .toBe('구성원 other-ac · 위치 이동 · 거실 → 안방 · 12월 11일 09:30');
  expect(activityDetail(row({ action: 'MOVED', detail: { from: null, to: '안방' } }), 'me', today)).toContain('알 수 없는 장소 → 안방');
  expect(activityDetail(row({ kind: 'CONSUMABLE', action: 'REPLACED', item_name: '공기청정기', detail: { replaced_on: today, next_replace_on: '2027-01-11' } }), 'me', today))
    .toBe('나 · 소모품 교체 · 물건 공기청정기 · 다음 교체 2027년 1월 11일 (월) · 12월 11일 09:30');
  expect(activityDetail(row({ kind: 'DEADLINE', action: 'RENEWED', detail: { previous_expires_on: today, expires_on: '2027-12-11' } }), 'me', today))
    .toBe('나 · 만료일 갱신 · 새 만료일 2027년 12월 11일 (토) · 12월 11일 09:30');
  expect(activityDetail(row({ kind: 'TASK', action: 'STEP_COMPLETED', actor_id: null, source_deleted: true }), 'me', today))
    .toBe('탈퇴한 구성원 · 단계 완료 · 12월 11일 09:30 · 삭제된 항목');
  expect(activityDetail(row({ kind: 'TASK', action: 'SKIPPED' }), 'me', today)).toBe('나 · 집안일 넘기기 · 12월 11일 09:30');
  expect(activityDetail(row({ kind: 'TASK', action: 'REOPENED' }), 'me', today)).toBe('나 · 다시 할 것으로 · 12월 11일 09:30');
  expect(activityDetail(row({ kind: 'TASK', action: 'SOMETHING_NEW' }), 'me', today)).toBe('나 · 기록 · 12월 11일 09:30');

  expect(['TASK', 'ITEM', 'CONSUMABLE', 'DEADLINE'].map((kind) => activityPath(row({ kind: kind as Activity['kind'] }))))
    .toEqual(['/tasks/t1', '/items/t1', '/consumables/t1', '/deadlines/t1']);
  expect(activityPath(row({ source_deleted: true }))).toBeNull();
});

test('pages pass the last row\'s time and key back unchanged; a full page means there may be more', async () => {
  const filters = { type: 'TASK' as const, member: 'other-account', from: '2026-11-11', to: today };
  // Newest first: each row its own minute, so the cursor must take the last row's time.
  const full = Array.from({ length: activityPageSize }, (_, n) => row({
    cursor_key: `T${n}`, occurred_at: `2026-12-11T00:${String(59 - n).padStart(2, '0')}:00.123456+00:00`,
  }));
  jest.mocked(supabase!.rpc).mockResolvedValueOnce({ data: full, error: null } as never);
  const first = await listFamilyActivity({ householdId: 'home', filters });
  expect(supabase!.rpc).toHaveBeenLastCalledWith('list_family_activity', {
    p_household_id: 'home', p_type: 'TASK', p_member_id: 'other-account', p_from: '2026-11-11', p_to: today,
    p_before_at: null, p_before_key: null, p_limit: activityPageSize,
  });
  expect(first.next).toEqual({ at: '2026-12-11T00:40:00.123456+00:00', key: `T${activityPageSize - 1}` });
  jest.mocked(supabase!.rpc).mockResolvedValueOnce({ data: [row({})], error: null } as never);
  const second = await listFamilyActivity({ householdId: 'home', filters, after: first.next });
  expect(supabase!.rpc).toHaveBeenLastCalledWith('list_family_activity', expect.objectContaining({
    p_before_at: '2026-12-11T00:40:00.123456+00:00', p_before_key: `T${activityPageSize - 1}`,
  }));
  expect(second.next).toBeNull();
  jest.mocked(supabase!.rpc).mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'FORBIDDEN' } } as never);
  await expect(listFamilyActivity({ householdId: 'home', filters })).rejects.toEqual({ code: '42501', message: 'FORBIDDEN' });
  expect(activityErrorMessage({ code: '22023' })).toBe('조건을 확인해 주세요.');
  expect(activityErrorMessage(new Error('offline'))).toBe('가족 활동을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
  expect(activityErrorMessage({ code: 'PGRST202', message: 'missing' })).toBe('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.');
});
