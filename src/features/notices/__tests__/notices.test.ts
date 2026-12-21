import { supabase } from '@/lib/supabase';
import {
  getMyAppNotices, noticeDay, noticeErrorMessage, noticeIsGone, noticeParagraphs, readAppNotice, type AppNotice,
} from '../notices';

// S18-N: the two commands of migration 33 and how a notice is laid out.
jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));

const rpc = () => jest.mocked(supabase!.rpc);
const notice: AppNotice = { id: 'n1', title: '약관 변경', body: '내용', link_url: null, starts_at: '2026-12-21T01:00:00Z' };
beforeEach(() => jest.resetAllMocks());

test('the notices come from their command; a server without S18-N has none, other failures are thrown', async () => {
  rpc().mockResolvedValueOnce({ data: [notice], error: null } as never);
  await expect(getMyAppNotices()).resolves.toEqual([notice]);
  expect(rpc()).toHaveBeenLastCalledWith('get_my_app_notices');
  rpc().mockResolvedValueOnce({ data: null, error: null } as never);
  await expect(getMyAppNotices()).resolves.toEqual([]);
  rpc().mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } } as never);
  await expect(getMyAppNotices()).resolves.toEqual([]);
  const refused = { code: '42501', message: 'NOT_SIGNED_IN' };
  rpc().mockResolvedValueOnce({ data: null, error: refused } as never);
  await expect(getMyAppNotices()).rejects.toBe(refused);
});

test('confirming sends the notice id; a refusal is thrown, and NOT_FOUND alone means the notice is gone', async () => {
  rpc().mockResolvedValueOnce({ data: { notice_id: 'n1', read_at: '2026-12-21T02:00:00Z' }, error: null } as never);
  await expect(readAppNotice('n1')).resolves.toBeUndefined();
  expect(rpc()).toHaveBeenLastCalledWith('read_app_notice', { p_notice_id: 'n1' });
  const missing = { code: 'PT404', message: 'NOT_FOUND' };
  rpc().mockResolvedValueOnce({ data: null, error: missing } as never);
  await expect(readAppNotice('n1')).rejects.toBe(missing);
  expect(noticeIsGone(missing)).toBe(true);
  expect(noticeIsGone({ code: '22023', message: 'VALIDATION_ERROR' })).toBe(false);
  expect(noticeIsGone(new Error('Network request failed'))).toBe(false);
});

test('without Supabase settings both commands say the server is not ready', async () => {
  const settings = jest.requireMock<{ supabase: unknown }>('@/lib/supabase');
  const configured = settings.supabase;
  settings.supabase = null;
  try {
    await expect(getMyAppNotices()).rejects.toThrow('Supabase is not configured');
    await expect(readAppNotice('n1')).rejects.toThrow('Supabase is not configured');
  } finally {
    settings.supabase = configured;
  }
  expect(noticeErrorMessage(new Error('Supabase is not configured'))).toBe('가족 공간 서버 설정이 아직 준비되지 않았어요.');
});

test('blank lines split paragraphs, single breaks stay, and spaces around are trimmed', () => {
  expect(noticeParagraphs('첫 줄\n둘째 줄\n\n  다음 문단  \r\n \r\n\n마지막')).toEqual(['첫 줄\n둘째 줄', '다음 문단', '마지막']);
  expect(noticeParagraphs('한 문단')).toEqual(['한 문단']);
  expect(noticeParagraphs('\n\n가운데\n\n')).toEqual(['가운데']);
});

test('the posting day is the Seoul calendar day', () => {
  expect(noticeDay('2026-12-21T01:00:00Z')).toBe('2026년 12월 21일');
  expect(noticeDay('2026-12-31T14:59:59Z')).toBe('2026년 12월 31일');
  expect(noticeDay('2026-12-31T15:00:00Z')).toBe('2027년 1월 1일');
  expect(noticeDay('2027-03-05T00:00:00+09:00')).toBe('2027년 3월 5일');
});

test('messages: the shared ones first, then a retry', () => {
  expect(noticeErrorMessage(new Error('Network request failed'))).toBe('네트워크를 확인하고 다시 시도해 주세요.');
  expect(noticeErrorMessage({ code: '28000', message: 'JWT expired' })).toBe('로그인이 만료됐어요. 다시 로그인해 주세요.');
  expect(noticeErrorMessage({ code: '42501', message: 'NOT_SIGNED_IN' })).toBe('공지를 확인 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
});
