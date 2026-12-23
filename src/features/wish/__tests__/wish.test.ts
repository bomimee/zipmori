import { randomUUID } from 'expo-crypto';
import { supabase } from '@/lib/supabase';
import {
  changeFamilyWish, checkWishTitle, createWishRequestId, defaultWishHearts, getFamilyWish, grantFamilyWish, grantedDetail, grantedWishLimit,
  isStaleWishError, makeFamilyWish, parseWishBoard, removeFamilyWish, wishDaysAtLeast, wishErrorMessage, wishHeartChoices, wishHeartOptions,
  wishHearts, wishProgress, wishReady, wishRemaining, wishRowDetail, wishSince, wishTitleLimit, wishWriter,
} from '../wish';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));

const rpc = () => jest.mocked(supabase!.rpc);
const answer = (data: unknown, error: unknown = null) => ({ data, error }) as never;
const open = { id: 'w1', title: '치킨 파티', hearts_needed: 100, hearts: 37, created_by: 'dad-account', created_at: '2026-12-20T03:00:00+00:00', version: 3 };
const came = { id: 'w0', title: '영화 보러 가기', hearts_needed: 30, created_at: '2026-12-01T00:00:00+00:00', granted_at: '2026-12-19T23:00:00+00:00' };
const names = new Map([['dad-account', '아빠'], ['mom-account', '엄마']]);
beforeEach(() => { jest.resetAllMocks(); });

test('the board is asked for by household, and each command carries its request and what the wish was when it was seen', async () => {
  rpc().mockResolvedValueOnce(answer({ daily_limit: 10, wish: open, granted: [came] }));
  expect(await getFamilyWish('home')).toEqual({ daily_limit: 10, wish: open, granted: [came] });
  expect(rpc()).toHaveBeenLastCalledWith('get_family_wish', { p_household_id: 'home' });
  // What the server answers is read as a board, not handed on as it came.
  rpc().mockResolvedValueOnce(answer({ wish: { ...open, created_by: undefined }, granted: [{ ...came, id: '' }, came] }));
  expect(await getFamilyWish('home')).toEqual({ daily_limit: 0, wish: { ...open, created_by: null }, granted: [came] });
  rpc().mockResolvedValueOnce(answer(null));
  expect(await getFamilyWish('home')).toEqual({ daily_limit: 0, wish: null, granted: [] });

  const receipt = { household_id: 'home', id: 'w1', title: '치킨 파티', hearts_needed: 100, version: 1, granted_at: null };
  // 200, not the number a new wish starts at: the hearts sent are the ones chosen.
  rpc().mockResolvedValueOnce(answer({ ...receipt, hearts_needed: 200 }));
  expect(await makeFamilyWish({ householdId: 'home', title: '치킨 파티', heartsNeeded: 200 }, 'request-1')).toEqual({ ...receipt, hearts_needed: 200 });
  expect(rpc()).toHaveBeenLastCalledWith('make_family_wish', { p_request_id: 'request-1', p_household_id: 'home', p_title: '치킨 파티', p_hearts_needed: 200 });

  rpc().mockResolvedValueOnce(answer({ ...receipt, title: '피자 파티', hearts_needed: 50, version: 4 }));
  expect(await changeFamilyWish({ householdId: 'home', wishId: 'w1', expectedVersion: 3, title: '피자 파티', heartsNeeded: 50 }, 'request-2'))
    .toEqual({ ...receipt, title: '피자 파티', hearts_needed: 50, version: 4 });
  expect(rpc()).toHaveBeenLastCalledWith('change_family_wish', {
    p_request_id: 'request-2', p_household_id: 'home', p_wish_id: 'w1', p_expected_version: 3, p_title: '피자 파티', p_hearts_needed: 50,
  });

  rpc().mockResolvedValueOnce(answer({ household_id: 'home', id: 'w1', removed: true }));
  expect(await removeFamilyWish({ householdId: 'home', wishId: 'w1', expectedVersion: 4 }, 'request-3')).toBeUndefined();
  expect(rpc()).toHaveBeenLastCalledWith('remove_family_wish', { p_request_id: 'request-3', p_household_id: 'home', p_wish_id: 'w1', p_expected_version: 4 });

  rpc().mockResolvedValueOnce(answer({ ...receipt, version: 5, granted_at: '2026-12-23T01:00:00+00:00' }));
  expect(await grantFamilyWish({ householdId: 'home', wishId: 'w1', expectedVersion: 4 }, 'request-4'))
    .toEqual({ ...receipt, version: 5, granted_at: '2026-12-23T01:00:00+00:00' });
  expect(rpc()).toHaveBeenLastCalledWith('grant_family_wish', { p_request_id: 'request-4', p_household_id: 'home', p_wish_id: 'w1', p_expected_version: 4 });
  expect(rpc()).toHaveBeenCalledTimes(7);

  // A refusal is thrown as the server gave it, for the screen to put into words.
  const refused = { code: 'PT409', message: 'WISH_CHANGED' };
  for (const call of [() => getFamilyWish('home'), () => makeFamilyWish({ householdId: 'home', title: '가', heartsNeeded: 30 }, 'r'),
    () => changeFamilyWish({ householdId: 'home', wishId: 'w1', expectedVersion: 1, title: '가', heartsNeeded: 30 }, 'r'),
    () => removeFamilyWish({ householdId: 'home', wishId: 'w1', expectedVersion: 1 }, 'r'),
    () => grantFamilyWish({ householdId: 'home', wishId: 'w1', expectedVersion: 1 }, 'r')]) {
    rpc().mockResolvedValueOnce(answer(null, refused));
    await expect(call()).rejects.toBe(refused);
  }
  jest.mocked(randomUUID).mockReturnValueOnce('11111111-1111-4111-8111-111111111111');
  expect(createWishRequestId()).toBe('11111111-1111-4111-8111-111111111111');
});

test('the board is read as the app uses it: what cannot be a wish is left out, a missing number counts as none', () => {
  expect(parseWishBoard({ daily_limit: 10, wish: open, granted: [came] })).toEqual({ daily_limit: 10, wish: open, granted: [came] });
  expect(parseWishBoard({ daily_limit: 10, wish: null, granted: [] })).toEqual({ daily_limit: 10, wish: null, granted: [] });
  for (const nothing of [null, undefined, 'board', 7, [], {}]) expect(parseWishBoard(nothing)).toEqual({ daily_limit: 0, wish: null, granted: [] });
  // The writer who left comes as null (or not at all); numbers that are not counts become 0, fractions are cut.
  expect(parseWishBoard({ daily_limit: '10', wish: { ...open, created_by: null, hearts: -3, hearts_needed: 99.9, version: 'x' } })).toEqual({
    daily_limit: 0, wish: { ...open, created_by: null, hearts: 0, hearts_needed: 99, version: 0 }, granted: [],
  });
  expect(parseWishBoard({ wish: { ...open, created_by: undefined, hearts: Number.NaN, hearts_needed: Number.POSITIVE_INFINITY } }).wish)
    .toEqual({ ...open, created_by: null, hearts: 0, hearts_needed: 0 });
  expect(parseWishBoard({ wish: { ...open, created_by: 42 } }).wish?.created_by).toBeNull();
  // Without an id, a title or the moment it counts from there is no wish to show.
  for (const broken of [{ ...open, id: '' }, { ...open, id: 5 }, { ...open, title: '' }, { ...open, title: null }, { ...open, created_at: '' },
    { ...open, created_at: 'someday' }, { ...open, created_at: 5 }, [open], 'wish']) {
    expect(parseWishBoard({ daily_limit: 10, wish: broken, granted: [] }).wish).toBeNull();
  }
  // A wish that came true needs its id, its title and when it came true; when it was made may be missing.
  expect(parseWishBoard({ granted: [came, { ...came, id: '' }, { ...came, title: 3 }, { ...came, granted_at: 'soon' }, { ...came, granted_at: null },
    null, 'x', [came], { ...came, id: 'w9', created_at: 'unknown', hearts_needed: '30' }] }).granted)
    .toEqual([came, { ...came, id: 'w9', created_at: '', hearts_needed: 0 }]);
  expect(parseWishBoard({ granted: { 0: came } }).granted).toEqual([]);
});

test('how far along a wish is: never more than it takes, ready only once every heart is gathered', () => {
  const wish = (hearts: number, hearts_needed = 100) => ({ hearts, hearts_needed });
  expect([wishHearts(wish(37)), wishRemaining(wish(37)), wishReady(wish(37)), wishProgress(wish(37))]).toEqual([37, 63, false, 37]);
  expect([wishHearts(wish(0)), wishRemaining(wish(0)), wishReady(wish(0)), wishProgress(wish(0))]).toEqual([0, 100, false, 0]);
  expect([wishHearts(wish(99)), wishRemaining(wish(99)), wishReady(wish(99)), wishProgress(wish(99))]).toEqual([99, 1, false, 99]);
  expect([wishHearts(wish(100)), wishRemaining(wish(100)), wishReady(wish(100)), wishProgress(wish(100))]).toEqual([100, 0, true, 100]);
  // More hearts than it takes still reads as full.
  expect([wishHearts(wish(140)), wishRemaining(wish(140)), wishReady(wish(140)), wishProgress(wish(140))]).toEqual([100, 0, true, 100]);
  expect([wishProgress(wish(1, 3)), wishProgress(wish(2, 3)), wishProgress(wish(1, 30)), wishProgress(wish(29, 30))]).toEqual([33, 67, 3, 97]);
  // A wish that takes nothing cannot be read: it is neither along nor ready.
  expect([wishHearts(wish(5, 0)), wishRemaining(wish(5, 0)), wishReady(wish(5, 0)), wishProgress(wish(5, 0))]).toEqual([0, 0, false, 0]);

  expect(wishRowDetail(wish(37))).toBe('하트 37/100 · 63개 남았어요');
  expect(wishRowDetail(wish(99))).toBe('하트 99/100 · 1개 남았어요');
  expect(wishRowDetail(wish(100))).toBe('하트 100/100 · 다 모았어요! 소원을 이뤄 보세요');
  expect(wishRowDetail(wish(140))).toBe('하트 100/100 · 다 모았어요! 소원을 이뤄 보세요');

  // Ten hearts a day at most: the fewest days a wish takes, rounded up.
  expect([wishDaysAtLeast(100, 10), wishDaysAtLeast(30, 10), wishDaysAtLeast(35, 10), wishDaysAtLeast(10, 10), wishDaysAtLeast(1, 10)]).toEqual([10, 3, 4, 1, 1]);
  expect([wishDaysAtLeast(100, 0), wishDaysAtLeast(100, -1)]).toEqual([null, null]);
});

test('a wish names who wrote it and the household day it counts from; one that came true says what it took and when', () => {
  // Not the day the tests run on: each text must come from the day it is given.
  const today = '2031-03-05';
  expect(wishWriter(open, 'me-account', names)).toBe('아빠님이 적은 소원이에요.');
  expect(wishWriter({ created_by: 'me-account' }, 'me-account', names)).toBe('내가 적은 소원이에요.');
  expect(wishWriter({ created_by: 'guest-account-id' }, 'me-account', names)).toBe('구성원 guest-ac님이 적은 소원이에요.');
  expect(wishWriter({ created_by: 'dad-account' }, undefined)).toBe('구성원 dad-acco님이 적은 소원이에요.');
  // Someone who left is not named, and nothing is said in their place.
  expect(wishWriter({ created_by: null }, 'me-account', names)).toBe('');

  expect(wishSince({ created_at: '2031-03-02T03:00:00Z' }, today)).toBe('3월 2일 (일)부터 모은 하트를 세요.');
  // The day is the household's (Asia/Seoul): 15:00 UTC is already the next day there.
  expect(wishSince({ created_at: '2031-03-04T14:59:59Z' }, today)).toBe('어제부터 모은 하트를 세요.');
  expect(wishSince({ created_at: '2031-03-04T15:00:00Z' }, today)).toBe('오늘부터 모은 하트를 세요.');
  expect(wishSince({ created_at: '2030-12-31T15:00:00Z' }, today)).toBe('1월 1일 (수)부터 모은 하트를 세요.');
  expect(wishSince({ created_at: '2030-12-30T15:00:00Z' }, today)).toBe('2030년 12월 31일 (화)부터 모은 하트를 세요.');

  expect(grantedDetail({ hearts_needed: 30, granted_at: '2031-03-01T23:00:00Z' }, today)).toBe('하트 30개 · 3월 2일 (일) 이룸');
  expect(grantedDetail({ hearts_needed: 100, granted_at: '2031-03-04T15:00:00Z' }, today)).toBe('하트 100개 · 오늘 이룸');
  expect(grantedDetail({ hearts_needed: 100, granted_at: '2031-03-04T14:59:59Z' }, today)).toBe('하트 100개 · 어제 이룸');
});

test('the hearts to choose from are the offered ones, with the wish\'s own number in its place when it is another', () => {
  expect(wishTitleLimit).toBe(40);
  expect(grantedWishLimit).toBe(20);
  expect([...wishHeartChoices]).toEqual([30, 50, 100, 200, 300]);
  expect(wishHeartChoices).toContain(defaultWishHearts);
  const offered = [{ value: '30', label: '30개' }, { value: '50', label: '50개' }, { value: '100', label: '100개' },
    { value: '200', label: '200개' }, { value: '300', label: '300개' }];
  expect(wishHeartOptions()).toEqual(offered);
  expect(wishHeartOptions(100)).toEqual(offered);
  expect(wishHeartOptions(120).map((option) => option.value)).toEqual(['30', '50', '100', '120', '200', '300']);
  expect(wishHeartOptions(10)[0]).toEqual({ value: '10', label: '10개' });
  expect(wishHeartOptions(1000).at(-1)).toEqual({ value: '1000', label: '1000개' });
  // The list of offered numbers itself is never changed.
  expect([...wishHeartChoices]).toEqual([30, 50, 100, 200, 300]);
});

test('a wish is one line of 1 to 40 letters, kept without the blanks around it', () => {
  expect(checkWishTitle('치킨 파티')).toEqual({ title: '치킨 파티' });
  expect(checkWishTitle('  치킨 파티 \n')).toEqual({ title: '치킨 파티' });
  expect(checkWishTitle('\u3000놀이공원\u00a0')).toEqual({ title: '놀이공원' });
  for (const empty of ['', ' ', ' \n\t ']) expect(checkWishTitle(empty)).toEqual({ error: '소원을 적어 주세요.' });
  expect(checkWishTitle('가'.repeat(40))).toEqual({ title: '가'.repeat(40) });
  expect(checkWishTitle(` ${'가'.repeat(40)} `)).toEqual({ title: '가'.repeat(40) });
  expect(checkWishTitle('가'.repeat(41))).toEqual({ error: '소원은 40자까지 적을 수 있어요.' });
  // Letters are counted as the server counts them: a picture is one letter.
  expect(checkWishTitle('🎉'.repeat(40))).toEqual({ title: '🎉'.repeat(40) });
  expect(checkWishTitle('🎉'.repeat(41))).toEqual({ error: '소원은 40자까지 적을 수 있어요.' });
  for (const lines of ['치킨\n파티', '치킨\t파티', '치킨\r파티', '치킨\u0000파티', '치킨\u001f파티', '치킨\u007f파티', '치킨\u0085파티', '치킨\u009f파티']) {
    expect(checkWishTitle(lines)).toEqual({ error: '소원은 한 줄로 적어 주세요.' });
  }
  // The letters next to the control characters are ordinary ones.
  for (const fine of ['치킨 파티!', '치킨~파티', '치킨\u00a0파티', '치킨\u00a1파티']) expect(checkWishTitle(fine)).toEqual({ title: fine });
});

test('a refusal is put into words, and the ones that mean the wish on screen is old are told apart', () => {
  const messages: [unknown, string, boolean][] = [
    [{ code: 'PT409', message: 'WISH_EXISTS' }, '가족이 이미 소원을 정했어요. 지금 소원을 확인해 주세요.', true],
    [{ code: 'PT409', message: 'WISH_CHANGED' }, '다른 가족이 소원을 먼저 고쳤어요. 지금 소원을 확인해 주세요.', true],
    [{ code: 'PT409', message: 'NOT_REACHED' }, '하트가 아직 모자라요. 하트를 다 모으면 소원을 이룰 수 있어요.', true],
    [{ code: 'PT404', message: 'NOT_FOUND' }, '소원을 찾을 수 없어요. 이미 이뤘거나 지워졌어요.', true],
    [{ code: '22023', message: 'VALIDATION_ERROR' }, '소원 이름과 하트 수를 확인해 주세요.', false],
    [{ code: '42501', message: 'FORBIDDEN' }, '이 가족 공간의 소원을 볼 권한이 없어요. 가족 정보를 새로 확인해 주세요.', false],
    [{ code: '42501', message: 'NOT_MEMBER' }, '이 가족 공간의 소원을 볼 권한이 없어요. 가족 정보를 새로 확인해 주세요.', false],
    [{ code: 'PT409', message: 'CONFLICT' }, '소원을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.', false],
    [{ code: 'XX000', message: 'boom' }, '소원을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.', false],
    [new Error('boom'), '소원을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.', false],
    [null, '소원을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.', false],
    // Shared by every feature: the session, a server without the feature yet, the network, a missing server setting.
    [{ code: '28000', message: 'UNAUTHENTICATED' }, '로그인이 만료됐어요. 다시 로그인해 주세요.', false],
    [{ code: 'PGRST202', message: 'Could not find the function' }, '서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.', false],
    [new TypeError('Network request failed'), '네트워크를 확인하고 다시 시도해 주세요.', false],
    [new Error('Supabase is not configured'), '가족 공간 서버 설정이 아직 준비되지 않았어요.', false],
  ];
  for (const [error, message, stale] of messages) {
    expect(wishErrorMessage(error)).toBe(message);
    expect(isStaleWishError(error)).toBe(stale);
  }
});
