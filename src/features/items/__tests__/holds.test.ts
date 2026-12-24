import { supabase } from '@/lib/supabase';
import { addDays, formatDay, householdToday } from '@/shared/dates';
import {
  holdErrorMessage, holdItem, holdLine, holderWords, isChangedHolderError, isMissingItemError, itemHoldLimit, listItemHolds,
  parseItemHolds, releaseItem, shownHoldCount, sinceWords,
} from '../holds';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));

const rpc = () => jest.mocked(supabase!.rpc);
const answer = (data: unknown, error: unknown = null) => ({ data, error }) as never;
const names = new Map([['dad-account', '아빠'], ['son-account', '하준']]);
const scissors = { item_id: 'i1', item_name: '가위', holder_id: 'son-account', held_at: '2027-01-03T01:00:00+00:00' };
const charger = { item_id: 'i2', item_name: '충전기', holder_id: 'me-account', held_at: '2027-01-02T09:30:00+00:00' };
beforeEach(() => { jest.resetAllMocks(); });

test('the marks are kept as the screens use them; a row that cannot be shown or acted on is left out', () => {
  expect(parseItemHolds([scissors, charger])).toEqual([scissors, charger]);
  // Only what the app uses is kept, in the order the server gave.
  expect(parseItemHolds([{ ...charger, household_id: 'home', note: 'x' }, scissors])).toEqual([charger, scissors]);
  // Without its item, its holder or a moment that can be read, a row is not a mark.
  expect(parseItemHolds([
    { ...scissors, item_id: '' }, { ...scissors, item_id: null }, { ...scissors, item_id: 7 },
    { ...scissors, holder_id: '' }, { ...scissors, holder_id: null }, { ...scissors, holder_id: undefined },
    { ...scissors, held_at: '' }, { ...scissors, held_at: null }, { ...scissors, held_at: 'yesterday' }, { ...scissors, held_at: 1_800_000_000 }, { ...scissors, held_at: 2027 },
    null, undefined, 'i1', 3, [], charger,
  ])).toEqual([charger]);
  // A name of another kind is no name: the mark stays, as the thing can still be put back.
  expect(parseItemHolds([{ ...scissors, item_name: null }, { ...charger, item_name: 12 }, { item_id: 'i3', holder_id: 'dad-account', held_at: scissors.held_at }]))
    .toEqual([{ ...scissors, item_name: '' }, { ...charger, item_name: '' }, { item_id: 'i3', item_name: '', holder_id: 'dad-account', held_at: scissors.held_at }]);
  for (const nothing of [null, undefined, '', 'rows', 0, {}, { rows: [scissors] }]) expect(parseItemHolds(nothing)).toEqual([]);
  expect([itemHoldLimit, shownHoldCount]).toEqual([100, 3]);
});

test('who has a thing is said by name, or as mine; since when by the household day', () => {
  expect(holderWords('me-account', 'me-account', names)).toBe('내가 쓰는 중');
  expect(holderWords('son-account', 'me-account', names)).toBe('하준 쓰는 중');
  expect(holderWords('dad-account', 'son-account', names)).toBe('아빠 쓰는 중');
  // Someone without a nickname, or before the names arrive: the fallback label.
  expect(holderWords('aunt-account-id', 'me-account', names)).toBe('구성원 aunt-acc 쓰는 중');
  expect(holderWords('son-account', 'me-account')).toBe('구성원 son-acco 쓰는 중');
  expect(holderWords('me-account', undefined, names)).toBe('구성원 me-accou 쓰는 중');

  const today = '2027-01-03';
  // The household day (UTC+9) of the moment: 14:59 UTC is still that day, 15:00 UTC the next.
  expect(sinceWords('2027-01-02T15:00:00+00:00', today)).toBe('오늘부터');
  expect(sinceWords('2027-01-03T14:59:59+00:00', today)).toBe('오늘부터');
  expect(sinceWords('2027-01-02T14:59:59+00:00', today)).toBe('어제부터');
  expect(sinceWords('2027-01-01T15:00:00+00:00', today)).toBe('어제부터');
  expect(sinceWords('2027-01-01T14:59:59+00:00', today)).toBe('1월 1일 (금)부터');
  expect(sinceWords('2026-12-20T03:00:00+00:00', today)).toBe('2026년 12월 20일 (일)부터');
  // A moment the device's clock has not reached reads as today, not as tomorrow or a later day.
  expect(sinceWords('2027-01-03T15:00:00+00:00', today)).toBe('오늘부터');
  expect(sinceWords('2027-01-09T03:00:00+00:00', today)).toBe('오늘부터');
  expect(sinceWords(new Date().toISOString(), householdToday())).toBe('오늘부터');
  expect(sinceWords(`${addDays(householdToday(), -5)}T03:00:00+00:00`, householdToday())).toBe(`${formatDay(addDays(householdToday(), -5))}부터`);

  expect(holdLine(scissors, 'me-account', today, names)).toBe('하준 쓰는 중 · 오늘부터');
  expect(holdLine(charger, 'me-account', today, names)).toBe('내가 쓰는 중 · 어제부터');
  expect(holdLine(charger, 'son-account', '2027-01-09')).toBe('구성원 me-accou 쓰는 중 · 1월 2일 (토)부터');
});

test('a refusal says what happened, and whether the mark or the thing has to be read again', () => {
  const changed = { code: 'PT409', message: 'HOLDER_CHANGED' };
  const full = { code: 'PT409', message: 'HOLDS_FULL' };
  const gone = { code: 'PT404', message: 'NOT_FOUND' };
  expect(holdErrorMessage(changed)).toBe('그사이 쓰는 사람이 바뀌었어요. 지금 상태를 확인한 뒤 다시 눌러 주세요.');
  expect(holdErrorMessage(full)).toBe('쓰는 중 표시는 한 가족에 100개까지 둘 수 있어요. 제자리에 둔 물건의 표시를 먼저 지워 주세요.');
  // Everything else reads as for any other item command.
  expect(holdErrorMessage(gone)).toBe('물건을 찾을 수 없어요. 삭제됐거나 더 이상 접근할 수 없어요.');
  expect(holdErrorMessage({ code: '42501', message: 'FORBIDDEN' })).toBe('이 가족 공간의 물건에 접근할 권한이 없어요. 가족 정보를 새로 확인해 주세요.');
  expect(holdErrorMessage({ code: '42501', message: 'NOT_MEMBER' })).toBe('이 가족 공간의 물건에 접근할 권한이 없어요. 가족 정보를 새로 확인해 주세요.');
  expect(holdErrorMessage({ code: '22023', message: 'VALIDATION_ERROR' })).toBe('입력값을 다시 확인해 주세요.');
  expect(holdErrorMessage({ code: 'PT409', message: 'CONFLICT' })).toBe('다른 가족이 먼저 이 물건을 바꿨어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.');
  expect(holdErrorMessage({ code: 'PGRST202', message: 'Could not find the function' })).toBe('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.');
  expect(holdErrorMessage({ code: '28000', message: 'UNAUTHENTICATED' })).toBe('로그인이 만료됐어요. 다시 로그인해 주세요.');
  expect(holdErrorMessage(new TypeError('Network request failed'))).toBe('네트워크를 확인하고 다시 시도해 주세요.');
  expect(holdErrorMessage(new Error('Supabase is not configured'))).toBe('가족 공간 서버 설정이 아직 준비되지 않았어요.');
  expect(holdErrorMessage({ code: 'XX000', message: 'boom' })).toBe('물건 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
  expect(holdErrorMessage(null)).toBe('물건 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');

  // Someone else was first: only that names the mark as changed. A full household changes nothing on screen.
  expect([changed, full, gone, { code: 'PT409', message: 'CONFLICT' }, { code: 'PT409' }, null].map(isChangedHolderError))
    .toEqual([true, false, false, false, false, false]);
  expect([gone, { code: 'PT404', message: 'LOCATION_NOT_FOUND' }, changed, full, { code: '42501', message: 'NOT_FOUND' }, undefined].map(isMissingItemError))
    .toEqual([true, true, false, false, false, false]);
});

test('the read and the two commands call the server by its names and pass what they are given', async () => {
  rpc().mockResolvedValueOnce(answer([scissors, { ...charger, holder_id: '' }]));
  expect(await listItemHolds('home')).toEqual([scissors]);
  expect(rpc()).toHaveBeenLastCalledWith('list_item_holds', { p_household_id: 'home', p_item_id: null });
  rpc().mockResolvedValueOnce(answer([charger]));
  expect(await listItemHolds('home', 'i2')).toEqual([charger]);
  expect(rpc()).toHaveBeenLastCalledWith('list_item_holds', { p_household_id: 'home', p_item_id: 'i2' });
  rpc().mockResolvedValueOnce(answer(null));
  expect(await listItemHolds('home', null)).toEqual([]);
  expect(rpc()).toHaveBeenLastCalledWith('list_item_holds', { p_household_id: 'home', p_item_id: null });

  rpc().mockResolvedValueOnce(answer({ household_id: 'home', item_id: 'i1', holder_id: 'me-account', held_at: '2027-01-03T02:00:00+00:00' }));
  expect(await holdItem({ householdId: 'home', itemId: 'i1', expectedHolderId: null }, 'request-1')).toEqual({ heldAt: '2027-01-03T02:00:00+00:00' });
  expect(rpc()).toHaveBeenLastCalledWith('hold_item', {
    p_request_id: 'request-1', p_household_id: 'home', p_item_id: 'i1', p_expected_holder_id: null,
  });
  // Taking over: the holder seen goes with the request. An answer without a readable moment has none.
  for (const data of [null, {}, { held_at: null }, { held_at: 'soon' }, { held_at: 5 }, 'ok']) {
    rpc().mockResolvedValueOnce(answer(data));
    expect(await holdItem({ householdId: 'home', itemId: 'i1', expectedHolderId: 'son-account' }, 'request-2')).toEqual({ heldAt: '' });
    expect(rpc()).toHaveBeenLastCalledWith('hold_item', {
      p_request_id: 'request-2', p_household_id: 'home', p_item_id: 'i1', p_expected_holder_id: 'son-account',
    });
  }

  rpc().mockResolvedValueOnce(answer({ household_id: 'home', item_id: 'i1', holder_id: null }));
  expect(await releaseItem({ householdId: 'home', itemId: 'i1', expectedHolderId: 'son-account' }, 'request-3')).toBeUndefined();
  expect(rpc()).toHaveBeenLastCalledWith('release_item', {
    p_request_id: 'request-3', p_household_id: 'home', p_item_id: 'i1', p_expected_holder_id: 'son-account',
  });
  expect(rpc()).toHaveBeenCalledTimes(11);
});

test('a refusal of the server is thrown as it came', async () => {
  const refused = { code: 'PT409', message: 'HOLDER_CHANGED' };
  for (const call of [
    () => listItemHolds('home'),
    () => listItemHolds('home', 'i1'),
    () => holdItem({ householdId: 'home', itemId: 'i1', expectedHolderId: null }, 'request-1'),
    () => releaseItem({ householdId: 'home', itemId: 'i1', expectedHolderId: 'son-account' }, 'request-2'),
  ]) {
    // Whatever came with it is not used.
    rpc().mockResolvedValueOnce(answer([scissors], refused));
    await expect(call()).rejects.toBe(refused);
  }
});
