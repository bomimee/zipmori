import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Share } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { InviteShareActions } from '../InviteShareActions';
import { createInviteLink } from '../inviteLinks';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.setTimeout(30_000);
const invite = { household_id: 'home', invite_id: 'invite', token: 'a'.repeat(64), code: 'ABCD2345', expires_at: '2026-11-22T00:00:00Z' };

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-11-19T00:00:00Z') });
  jest.mocked(Clipboard.setStringAsync).mockResolvedValue(true);
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

test('copy failures remain retryable and both actions use the same issued link', async () => {
  jest.mocked(Clipboard.setStringAsync).mockResolvedValueOnce(false);
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
  await render(<InviteShareActions invite={invite} disabled={false} />);
  await fireEvent.press(screen.getByRole('button', { name: '초대 링크 복사' }));
  expect(screen.getByText('링크를 복사하지 못했어요. 다시 시도해 주세요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '초대 링크 복사' }));
  expect(screen.getByText('초대 링크를 복사했어요.')).toBeTruthy();
  expect(Clipboard.setStringAsync).toHaveBeenLastCalledWith(createInviteLink(invite.token));
  await fireEvent.press(screen.getByRole('button', { name: '초대 링크 공유' }));
  expect(share).toHaveBeenCalledWith({ message: `집모리 가족 공간 초대\n${createInviteLink(invite.token)}`, title: '집모리 가족 초대' });
  expect(screen.getByText('초대 링크를 공유했어요.')).toBeTruthy();
});

test('share dismissal reports no success, duplicate taps are blocked, and rejection is recoverable', async () => {
  let finish!: (value: Awaited<ReturnType<typeof Share.share>>) => void;
  const share = jest.spyOn(Share, 'share').mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  await render(<InviteShareActions invite={invite} disabled={false} />);
  await fireEvent.press(screen.getByRole('button', { name: '초대 링크 공유' }));
  await fireEvent.press(screen.getByRole('button', { name: '초대 링크 공유' }));
  expect(share).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: '초대 링크 복사' })).toBeDisabled();
  await act(async () => { finish({ action: Share.dismissedAction, activityType: undefined }); });
  expect(screen.queryByText('초대 링크를 공유했어요.')).toBeNull();
  share.mockRejectedValueOnce(new Error('sensitive native detail'));
  await fireEvent.press(screen.getByRole('button', { name: '초대 링크 공유' }));
  expect(screen.getByText('공유 창을 열지 못했어요. 링크 복사를 이용해 주세요.')).toBeTruthy();
  expect(screen.queryByText('sensitive native detail')).toBeNull();
  expect(screen.getByRole('button', { name: '초대 링크 복사' })).toBeEnabled();
});

test('expiration at the exact boundary and disabled management block export', async () => {
  const share = jest.spyOn(Share, 'share');
  const view = await render(<InviteShareActions invite={invite} disabled />);
  await fireEvent.press(screen.getByRole('button', { name: '초대 링크 복사' }));
  expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
  await view.rerender(<InviteShareActions invite={invite} disabled={false} />);
  await act(async () => { jest.advanceTimersByTime(72 * 3600_000); });
  expect(screen.getByText('초대가 만료됐어요. 새 초대를 발급해 주세요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '초대 링크 공유' }));
  expect(share).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '초대 링크 복사' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '초대 코드 복사' })).toBeDisabled();
  expect(screen.queryByText('초대 코드: ABCD-2345')).toBeNull();
});

test('manual code copy preserves the invitation and copy failures remain visible', async () => {
  jest.mocked(Clipboard.setStringAsync).mockResolvedValueOnce(false);
  await render(<InviteShareActions invite={invite} disabled={false} />);
  expect(screen.getByText('초대 코드: ABCD-2345')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '초대 코드 복사' }));
  expect(screen.getByText('코드를 복사하지 못했어요. 다시 시도해 주세요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '초대 코드 복사' }));
  expect(Clipboard.setStringAsync).toHaveBeenLastCalledWith('ABCD2345');
  expect(screen.getByText('초대 코드를 복사했어요.')).toBeTruthy();
  expect(screen.queryByText(invite.token)).toBeNull();
});
