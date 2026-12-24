import { supabase } from '@/lib/supabase';
import {
  getFamilyNews, newsErrorMessage, newsRowDetail, oftenDone, parseFamilyNews, stickerNames, weekHasNews, weekRange, weekSummary, weekWork,
  workKinds, workLines, type FamilyWeek,
} from '../news';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));

const rpc = () => jest.mocked(supabase!.rpc);
const answer = (data: unknown, error: unknown = null) => ({ data, error }) as never;
const quiet = (from: string, to: string): FamilyWeek => ({
  from, to, tasks_done: 0, top_tasks: [], replaced: 0, renewed: 0, bought: 0, items_added: 0, thanks: 0, wishes: [], stickers: [],
});
const busy: FamilyWeek = {
  from: '2026-12-21', to: '2026-12-27', tasks_done: 8, top_tasks: [{ title: '설거지', count: 3 }, { title: '빨래', count: 2 }, { title: '분리수거', count: 1 }],
  replaced: 1, renewed: 2, bought: 3, items_added: 4, thanks: 5, wishes: ['피자', '치킨 파티'], stickers: ['frame', 'lamp'],
};
beforeEach(() => { jest.resetAllMocks(); });

test('the news is asked for by household and read as two weeks, this one first', async () => {
  rpc().mockResolvedValueOnce(answer({ today: '2026-12-24', weeks: [busy, { ...quiet('2026-12-14', '2026-12-20'), tasks_done: 2 }] }));
  expect(await getFamilyNews('home')).toEqual({
    today: '2026-12-24', thisWeek: busy, lastWeek: { ...quiet('2026-12-14', '2026-12-20'), tasks_done: 2 },
  });
  expect(rpc()).toHaveBeenLastCalledWith('get_family_news', { p_household_id: 'home' });
  const failure = { code: '42501', message: 'NOT_MEMBER' };
  rpc().mockResolvedValueOnce(answer(null, failure));
  await expect(getFamilyNews('home')).rejects.toBe(failure);
});

test('what is missing or malformed counts as nothing done; the weeks then run from the Monday of the day the server gave', () => {
  expect(parseFamilyNews({ today: '2026-12-24' })).toEqual({
    today: '2026-12-24', thisWeek: quiet('2026-12-21', '2026-12-27'), lastWeek: quiet('2026-12-14', '2026-12-20'),
  });
  // A Monday is the first day of its own week; a Sunday the last.
  expect(parseFamilyNews({ today: '2026-12-28', weeks: [] }).thisWeek).toEqual(quiet('2026-12-28', '2027-01-03'));
  expect(parseFamilyNews({ today: '2027-01-03', weeks: [null, 'nothing'] }).lastWeek).toEqual(quiet('2026-12-21', '2026-12-27'));
  // Without a day from the server, the household's own day (Asia/Seoul): 23:30 UTC on the 27th is Monday the 28th there.
  expect(parseFamilyNews(null, new Date('2026-12-27T23:30:00Z'))).toEqual({
    today: '2026-12-28', thisWeek: quiet('2026-12-28', '2027-01-03'), lastWeek: quiet('2026-12-21', '2026-12-27'),
  });
  expect(parseFamilyNews({ today: '2026-12-32' }, new Date('2026-12-24T03:00:00Z')).today).toBe('2026-12-24');
  expect(parseFamilyNews({ today: '12/24/2026' }, new Date('2026-12-24T03:00:00Z')).today).toBe('2026-12-24');
  expect(parseFamilyNews({ today: 20261224 }, new Date('2026-12-24T03:00:00Z')).today).toBe('2026-12-24');

  const odd = parseFamilyNews({ today: '2026-12-24', weeks: [{
    from: '2026-12-21', to: 'Sunday', tasks_done: 2.7, replaced: -1, renewed: '3', bought: Number.NaN, items_added: Number.POSITIVE_INFINITY,
    thanks: null,
    top_tasks: [{ title: ' 설거지 ', count: 3 }, { title: '', count: 2 }, { title: '청소', count: 0 }, { count: 2 }, 'x',
      { title: '빨래', count: 2.5 }, { title: '물주기', count: 2 }, { title: '장보기', count: 2 }],
    wishes: [' 피자 ', '', '  ', 3, null, '치킨'],
    stickers: ['frame', 'rocket', 7, 'lamp', null],
  }, { from: 'last week', tasks_done: 1 }] });
  expect(odd.thisWeek).toEqual({
    from: '2026-12-21', to: '2026-12-27', tasks_done: 2, replaced: 0, renewed: 0, bought: 0, items_added: 0, thanks: 0,
    // The title without its blanks; nameless or never-done entries left out; three at most, in the server's order.
    top_tasks: [{ title: '설거지', count: 3 }, { title: '빨래', count: 2 }, { title: '물주기', count: 2 }],
    wishes: ['피자', '치킨'],
    // A sticker this app version does not know has no picture or name, so it is left out.
    stickers: ['frame', 'lamp'],
  });
  expect(odd.lastWeek).toEqual({ ...quiet('2026-12-14', '2026-12-20'), tasks_done: 1 });
  // The day the server gives for a week is kept even when it is not the one the app would count.
  expect(parseFamilyNews({ today: '2026-12-24', weeks: [{ from: '2026-12-20', to: '2026-12-26' }] }).thisWeek).toEqual(quiet('2026-12-20', '2026-12-26'));
  expect(parseFamilyNews({ today: '2026-12-24', weeks: [{ from: '2026-12-20' }] }).thisWeek).toEqual(quiet('2026-12-20', '2026-12-26'));
});

test('a week is told as one family: its days, the work of each kind, the tasks done more than once and the stickers by name', () => {
  expect(weekRange(busy)).toBe('12월 21일 ~ 12월 27일');
  expect(weekRange(quiet('2026-12-28', '2027-01-03'))).toBe('12월 28일 ~ 1월 3일');
  expect(weekRange(quiet('2027-03-01', '2027-03-07'))).toBe('3월 1일 ~ 3월 7일');
  // Thanks are told apart from the work: 8 + 1 + 2 + 3 + 4.
  expect(weekWork(busy)).toBe(18);
  expect(weekWork({ ...quiet('2026-12-21', '2026-12-27'), thanks: 9, wishes: ['피자'], stickers: ['lamp'] })).toBe(0);
  expect(workKinds.map((kind) => kind.key)).toEqual(['tasks_done', 'replaced', 'renewed', 'bought', 'items_added']);
  expect(workLines(busy)).toEqual([
    { key: 'tasks_done', emoji: '✅', text: '할 일 8개를 끝냈어요' },
    { key: 'replaced', emoji: '🧻', text: '소모품 1개를 교체했어요' },
    { key: 'renewed', emoji: '⏰', text: '만료일 2개를 갱신했어요' },
    { key: 'bought', emoji: '🛒', text: '살 것 3개를 샀어요' },
    { key: 'items_added', emoji: '📦', text: '물건 4개를 등록했어요' },
  ]);
  // A kind with nothing done is not a line.
  expect(workLines({ ...quiet('2026-12-21', '2026-12-27'), renewed: 1, items_added: 2 })).toEqual([
    { key: 'renewed', emoji: '⏰', text: '만료일 1개를 갱신했어요' },
    { key: 'items_added', emoji: '📦', text: '물건 2개를 등록했어요' },
  ]);
  expect(workLines(quiet('2026-12-21', '2026-12-27'))).toEqual([]);
  // A task done once is not "often".
  expect(oftenDone(busy)).toBe('설거지 3번 · 빨래 2번');
  expect(oftenDone({ ...busy, top_tasks: [{ title: '설거지', count: 1 }, { title: '빨래', count: 1 }] })).toBe('');
  expect(oftenDone(quiet('2026-12-21', '2026-12-27'))).toBe('');
  expect(stickerNames(busy)).toBe('액자, 스탠드');
  expect(stickerNames({ ...busy, stickers: ['tree', 'plant'] })).toBe('트리, 화분');
});

test('a week has news when anything was done, thanked, wished for or unlocked; its summary says the first two', () => {
  const none = quiet('2026-12-21', '2026-12-27');
  expect(weekHasNews(none)).toBe(false);
  expect(weekSummary(none)).toBe('');
  const parts: [Partial<FamilyWeek>, string][] = [
    [{ tasks_done: 1 }, '함께 한 일 1개'], [{ replaced: 2 }, '함께 한 일 2개'], [{ renewed: 3 }, '함께 한 일 3개'],
    [{ bought: 4 }, '함께 한 일 4개'], [{ items_added: 5 }, '함께 한 일 5개'], [{ thanks: 6 }, '고마워요 6번'],
    [{ wishes: ['피자'] }, '소원 1개 이룸'], [{ stickers: ['frame', 'lamp'] }, '새 스티커 2개'],
  ];
  for (const [part, summary] of parts) {
    expect(weekHasNews({ ...none, ...part })).toBe(true);
    expect(weekSummary({ ...none, ...part })).toBe(summary);
  }
  expect(weekSummary(busy)).toBe('함께 한 일 18개 · 고마워요 5번');
  expect(weekSummary({ ...busy, thanks: 0 })).toBe('함께 한 일 18개 · 소원 2개 이룸');
  expect(weekSummary({ ...none, wishes: ['피자'], stickers: ['frame'] })).toBe('소원 1개 이룸 · 새 스티커 1개');
  expect(weekSummary({ ...none, thanks: 1, stickers: ['frame'] })).toBe('고마워요 1번 · 새 스티커 1개');
});

test('the home row tells this week, or last week while this one has nothing yet', () => {
  const thisQuiet = quiet('2026-12-28', '2027-01-03');
  expect(newsRowDetail({ today: '2026-12-24', thisWeek: busy, lastWeek: busy })).toBe('이번 주 함께 한 일 18개 · 고마워요 5번');
  expect(newsRowDetail({ today: '2026-12-28', thisWeek: thisQuiet, lastWeek: busy })).toBe('지난주 함께 한 일 18개 · 고마워요 5번');
  expect(newsRowDetail({ today: '2026-12-28', thisWeek: { ...thisQuiet, thanks: 1 }, lastWeek: busy })).toBe('이번 주 고마워요 1번');
  expect(newsRowDetail({ today: '2026-12-28', thisWeek: thisQuiet, lastWeek: quiet('2026-12-21', '2026-12-27') }))
    .toBe('한 주 동안 가족이 함께 한 일을 모아 보여요');
});

test('a failed read says what to do', () => {
  expect(newsErrorMessage({ code: 'PGRST202', message: 'Could not find the function public.get_family_news' }))
    .toBe('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.');
  expect(newsErrorMessage({ code: '28000', message: 'UNAUTHENTICATED' })).toBe('로그인이 만료됐어요. 다시 로그인해 주세요.');
  expect(newsErrorMessage(new TypeError('Network request failed'))).toBe('네트워크를 확인하고 다시 시도해 주세요.');
  expect(newsErrorMessage({ code: '42501', message: 'NOT_MEMBER' })).toBe('이 가족 공간의 소식을 볼 권한이 없어요. 가족 정보를 새로 확인해 주세요.');
  expect(newsErrorMessage({ code: '22023', message: 'VALIDATION_ERROR' })).toBe('가족 소식을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
  expect(newsErrorMessage(new Error('boom'))).toBe('가족 소식을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
});
