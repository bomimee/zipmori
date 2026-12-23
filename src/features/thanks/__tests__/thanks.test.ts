import { randomUUID } from 'expo-crypto';
import { supabase } from '@/lib/supabase';
import {
  createThanksRequestId, homeThanksLimit, listTaskThanks, listThankableTasks, sendTaskThanks, thankableDetail, thanksErrorMessage,
  thanksSenders, thanksSentMessage, type ThankableTask,
} from '../thanks';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));

const rpc = () => jest.mocked(supabase!.rpc);
const answer = (data: unknown, error: unknown = null) => ({ data, error }) as never;
const finished = (extra: Partial<ThankableTask> = {}): ThankableTask => ({
  occurrence_id: 'o1', title: '설거지', completed_by: 'dad-account', completed_at: '2026-12-23T03:10:00Z', ...extra,
});
const names = new Map([['dad-account', '아빠'], ['mom-account', '엄마']]);
beforeEach(() => { jest.resetAllMocks(); });

test('the home asks for the finished tasks, the detail for the thanks of one task, and a thanks carries its request', async () => {
  expect(homeThanksLimit).toBe(3);
  rpc().mockResolvedValueOnce(answer([finished()]));
  expect(await listThankableTasks('home')).toEqual([finished()]);
  expect(rpc()).toHaveBeenLastCalledWith('list_thankable_tasks', { p_household_id: 'home', p_limit: 3 });
  rpc().mockResolvedValueOnce(answer(null));
  expect(await listThankableTasks('home', 5)).toEqual([]);
  expect(rpc()).toHaveBeenLastCalledWith('list_thankable_tasks', { p_household_id: 'home', p_limit: 5 });

  const thanks = [{ sender_id: 'mom-account', created_at: '2026-12-23T04:00:00Z' }];
  rpc().mockResolvedValueOnce(answer(thanks));
  expect(await listTaskThanks('home', 'o1')).toEqual(thanks);
  expect(rpc()).toHaveBeenLastCalledWith('list_task_thanks', { p_household_id: 'home', p_occurrence_id: 'o1' });
  rpc().mockResolvedValueOnce(answer(null));
  expect(await listTaskThanks('home', 'o1')).toEqual([]);

  const receipt = { household_id: 'home', occurrence_id: 'o1', recipient_id: 'dad-account', sent: true };
  rpc().mockResolvedValueOnce(answer(receipt));
  expect(await sendTaskThanks({ householdId: 'home', occurrenceId: 'o1' }, 'request-1')).toEqual(receipt);
  expect(rpc()).toHaveBeenLastCalledWith('send_task_thanks', { p_request_id: 'request-1', p_household_id: 'home', p_occurrence_id: 'o1' });
  expect(rpc()).toHaveBeenCalledTimes(5);

  // A refusal is thrown as the server gave it, for the screen to put into words.
  const refused = { code: 'PT409', message: 'NOT_DONE' };
  for (const call of [() => listThankableTasks('home'), () => listTaskThanks('home', 'o1'), () => sendTaskThanks({ householdId: 'home', occurrenceId: 'o1' }, 'r')]) {
    rpc().mockResolvedValueOnce(answer(null, refused));
    await expect(call()).rejects.toBe(refused);
  }
  jest.mocked(randomUUID).mockReturnValueOnce('11111111-1111-4111-8111-111111111111');
  expect(createThanksRequestId()).toBe('11111111-1111-4111-8111-111111111111');
});

test('a row says who finished it and on which household day; senders are named with me first; the answer names who was thanked', () => {
  const today = '2026-12-23';
  expect(thankableDetail(finished(), 'me-account', today, names)).toBe('아빠 · 오늘 완료');
  // The day is the household's (Asia/Seoul): 15:00 UTC is already the next day there.
  expect(thankableDetail(finished({ completed_at: '2026-12-22T14:59:59Z' }), 'me-account', today, names)).toBe('아빠 · 어제 완료');
  expect(thankableDetail(finished({ completed_at: '2026-12-22T15:00:00Z' }), 'me-account', today, names)).toBe('아빠 · 오늘 완료');
  expect(thankableDetail(finished({ completed_at: '2026-12-19T23:00:00Z', completed_by: 'mom-account' }), 'me-account', today, names))
    .toBe('엄마 · 12월 20일 (일) 완료');
  expect(thankableDetail(finished({ completed_by: 'guest-account-id' }), 'me-account', today)).toBe('구성원 guest-ac · 오늘 완료');

  const thanks = [{ sender_id: 'mom-account', created_at: '1' }, { sender_id: 'me-account', created_at: '2' }, { sender_id: 'dad-account', created_at: '3' }];
  expect(thanksSenders(thanks, 'me-account', names)).toBe('나, 엄마, 아빠');
  expect(thanksSenders(thanks.slice(0, 1), 'me-account', names)).toBe('엄마');
  expect(thanks.map((entry) => entry.sender_id)).toEqual(['mom-account', 'me-account', 'dad-account']);

  const receipt = { household_id: 'home', occurrence_id: 'o1', recipient_id: 'dad-account', sent: true };
  expect(thanksSentMessage(receipt, 'me-account', names)).toBe('아빠님에게 고마워요를 보냈어요.');
  expect(thanksSentMessage({ ...receipt, sent: false }, 'me-account', names)).toBe('아빠님에게 이미 고마워요를 보낸 일이에요.');
});

test('each refusal is put into words that say what happened', () => {
  const refusal = (code: string, message: string) => thanksErrorMessage({ code, message });
  expect(refusal('PT409', 'NOT_DONE')).toBe('완료가 취소된 할 일이에요. 다시 끝나면 고마워요를 보낼 수 있어요.');
  expect(refusal('PT409', 'OWN_TASK')).toBe('내가 끝낸 일에는 고마워요를 보낼 수 없어요.');
  expect(refusal('PT409', 'DOER_GONE')).toBe('이 일을 끝낸 가족이 지금 가족 공간에 없어서 고마워요를 보낼 수 없어요.');
  expect(refusal('PT404', 'NOT_FOUND')).toBe('할 일을 찾을 수 없어요. 삭제됐거나 더 이상 볼 수 없어요.');
  expect(refusal('42501', 'FORBIDDEN')).toBe('이 가족 공간에서 고마워요를 보낼 권한이 없어요. 가족 정보를 새로 확인해 주세요.');
  expect(refusal('42501', 'NOT_MEMBER')).toBe('이 가족 공간에서 고마워요를 보낼 권한이 없어요. 가족 정보를 새로 확인해 주세요.');
  // Shared words first: a server without the feature yet, a lost connection, an ended sign-in, no server at all.
  expect(refusal('PGRST202', 'Could not find the function public.send_task_thanks')).toBe('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.');
  expect(thanksErrorMessage(new TypeError('Network request failed'))).toBe('네트워크를 확인하고 다시 시도해 주세요.');
  expect(refusal('28000', 'x')).toBe('로그인이 만료됐어요. 다시 로그인해 주세요.');
  expect(thanksErrorMessage(new Error('Supabase is not configured'))).toBe('가족 공간 서버 설정이 아직 준비되지 않았어요.');
  expect(refusal('PT409', 'CONFLICT')).toBe('고마워요를 보내지 못했어요. 잠시 후 다시 시도해 주세요.');
  expect(thanksErrorMessage(null)).toBe('고마워요를 보내지 못했어요. 잠시 후 다시 시도해 주세요.');
});
