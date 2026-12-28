import type { ReactElement } from 'react';
import { AppState } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NotificationSettingsView } from '../NotificationSettingsView';
import { getDevicePushState, registerDevicePush } from '../devicePush';
import { defaultNotificationSettings, getNotificationSettings, saveNotificationSettings, type NotificationSettings } from '../notifications';

// Real Reusables components (Switch included); only the Supabase API and the device's push module are replaced.
jest.setTimeout(30_000);
jest.mock('../notifications', () => ({ ...jest.requireActual('../notifications'), getNotificationSettings: jest.fn(), saveNotificationSettings: jest.fn() }));
jest.mock('../devicePush', () => ({ ...jest.requireActual('../devicePush'), getDevicePushState: jest.fn(), registerDevicePush: jest.fn() }));

const stored = (extra: Partial<NotificationSettings> = {}): NotificationSettings => ({ ...defaultNotificationSettings, version: 0, ...extra });
const show = (element: ReactElement) => render(<SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>);
const toggle = (name: string) => screen.getByRole('switch', { name });

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  jest.mocked(getNotificationSettings).mockResolvedValue(stored());
  jest.mocked(saveNotificationSettings).mockImplementation(async (version, values) => ({ ...values, version: version + 1 }));
  jest.mocked(getDevicePushState).mockResolvedValue('GRANTED');
});
afterEach(() => { jest.restoreAllMocks(); });

test('SET-002 shows the defaults and saves each toggle at once with the version it read', async () => {
  await show(<NotificationSettingsView />);
  expect(await screen.findByRole('switch', { name: '푸시 알림 받기, 꺼도 알림함에는 남아요' })).toBeTruthy();
  expect(toggle('푸시 알림 받기, 꺼도 알림함에는 남아요').props.accessibilityState).toMatchObject({ checked: true });
  expect(toggle('가족 활동, 구성원 참여와 관리자 변경').props.accessibilityState).toMatchObject({ checked: false });
  expect(toggle('방해금지 사용, 22:00 ~ 다음 날 08:00').props.accessibilityState).toMatchObject({ checked: false });
  // S23-D: a thanks has no switch of its own, and the screen says so.
  expect(screen.getByText('끈 종류는 알림함에도 새로 쌓이지 않아요. 가족이 보낸 고마워요는 종류와 상관없이 항상 알림함에 와요.')).toBeTruthy();
  expect(screen.getAllByRole('switch').map((entry) => entry.props.accessibilityLabel).filter((name: string) => name.includes('고마워요'))).toEqual([]);
  // S23-J-B: a server without the news switch (before migration 41) shows none, and is sent the nine values it knows.
  expect(screen.queryByRole('switch', { name: /주간 가족 소식/ })).toBeNull();

  await fireEvent.press(toggle('집안일 알림, 기한이 다가온 내 집안일'));
  expect(await screen.findByText('집안일 알림을 껐어요.')).toBeTruthy();
  expect(saveNotificationSettings).toHaveBeenLastCalledWith(0, { ...defaultNotificationSettings, task_enabled: false });
  await waitFor(() => expect(toggle('집안일 알림, 기한이 다가온 내 집안일').props.accessibilityState).toMatchObject({ checked: false }));
  await fireEvent.press(toggle('푸시 알림 받기, 꺼도 알림함에는 남아요'));
  expect(await screen.findByText('푸시 알림을 껐어요. 알림함에서는 계속 볼 수 있어요.')).toBeTruthy();
  expect(saveNotificationSettings).toHaveBeenLastCalledWith(1, { ...defaultNotificationSettings, task_enabled: false, push_enabled: false });
});

test('quiet hours are checked before saving and may cross midnight; another device saving first reloads', async () => {
  await show(<NotificationSettingsView />);
  // S23-A: the start is picked from the evening choices; the end is typed as before.
  await screen.findByLabelText('시작 시각 (예: 22:00)');
  await fireEvent.press(screen.getByRole('button', { name: '시작 시각: 오후 11시' }));
  expect(screen.getByLabelText('시작 시각 (예: 22:00)').props.value).toBe('23:00');
  expect(screen.getByRole('button', { name: '종료 시각: 오전 7시' })).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('종료 시각 (예: 08:00)'), '23:00');
  await fireEvent.press(screen.getByRole('button', { name: '방해금지 시간 저장' }));
  expect(await screen.findByText('시작과 종료 시각이 같을 수 없어요.')).toBeTruthy();
  expect(saveNotificationSettings).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('종료 시각 (예: 08:00)'), '7시');
  await fireEvent.press(screen.getByRole('button', { name: '방해금지 시간 저장' }));
  expect(await screen.findByText('종료 시각을 00:00~23:59 형식으로 입력해 주세요.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('종료 시각 (예: 08:00)'), '06:30');
  await fireEvent.press(screen.getByRole('button', { name: '방해금지 시간 저장' }));
  expect(await screen.findByText('방해금지 시간을 저장했어요: 23:00 ~ 다음 날 06:30')).toBeTruthy();
  expect(saveNotificationSettings).toHaveBeenLastCalledWith(0, { ...defaultNotificationSettings, quiet_start: '23:00', quiet_end: '06:30' });
  await fireEvent.press(screen.getByRole('switch', { name: '방해금지 사용, 23:00 ~ 다음 날 06:30' }));
  expect(await screen.findByText('방해금지를 켰어요. 이 시간의 푸시는 끝나는 시각에 보내요.')).toBeTruthy();

  // Another device saved first: the screen says so and shows the newer settings.
  jest.mocked(saveNotificationSettings).mockRejectedValueOnce({ code: 'PT409', message: 'SETTINGS_CHANGED' });
  jest.mocked(getNotificationSettings).mockResolvedValue(stored({ deadline_enabled: false, version: 5 }));
  await fireEvent.press(toggle('교체 알림, 교체일이 다가온 소모품'));
  expect(await screen.findByText('다른 기기에서 설정이 바뀌어 최신 설정을 다시 불러왔어요. 다시 확인해 주세요.')).toBeTruthy();
  await waitFor(() => expect(toggle('만료·생일·소비기한 알림, 만료일, 가족 생일, 냉장고 소비기한').props.accessibilityState).toMatchObject({ checked: false }));
  await fireEvent.press(toggle('교체 알림, 교체일이 다가온 소모품'));
  await waitFor(() => expect(saveNotificationSettings).toHaveBeenLastCalledWith(5, { ...defaultNotificationSettings, deadline_enabled: false, consumable_enabled: false }));
});

test('reset asks first; the device settings open for an OS refusal (TC-020); a failed load can be retried', async () => {
  const openSystemSettings = jest.fn(async () => undefined);
  jest.mocked(getNotificationSettings).mockResolvedValue(stored({ task_enabled: false, quiet_enabled: true, version: 3 }));
  await show(<NotificationSettingsView openSystemSettings={openSystemSettings} />);
  await fireEvent.press(await screen.findByRole('button', { name: '기기 알림 설정 열기' }));
  expect(openSystemSettings).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('button', { name: '기본값으로 되돌리기' }));
  expect(screen.getByText('모든 알림 설정을 처음 값으로 되돌릴까요? 푸시·집안일·교체·만료·생일·소비기한 알림은 켜지고 가족 활동·방해금지는 꺼져요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  expect(saveNotificationSettings).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '기본값으로 되돌리기' }));
  await fireEvent.press(screen.getAllByRole('button', { name: '기본값으로 되돌리기' })[0]);
  expect(await screen.findByText('알림 설정을 기본값으로 되돌렸어요.')).toBeTruthy();
  expect(saveNotificationSettings).toHaveBeenLastCalledWith(3, defaultNotificationSettings);

  openSystemSettings.mockRejectedValueOnce(new Error('unsupported'));
  await fireEvent.press(screen.getByRole('button', { name: '기기 알림 설정 열기' }));
  expect(await screen.findByText('기기 설정을 열지 못했어요. 설정 앱에서 집모리 알림을 확인해 주세요.')).toBeTruthy();

  jest.mocked(getNotificationSettings).mockRejectedValueOnce(new Error('offline'));
  await screen.unmount();
  await show(<NotificationSettingsView />);
  await fireEvent.press(await screen.findByRole('button', { name: '다시 시도' }));
  expect(await screen.findByRole('switch', { name: '푸시 알림 받기, 꺼도 알림함에는 남아요' })).toBeTruthy();
});

test('S23-J-B the week\'s news has its own switch where the server has it; it is saved, kept and reset with the rest', async () => {
  jest.mocked(getNotificationSettings).mockResolvedValue(stored({ news_enabled: true, version: 2 }));
  await show(<NotificationSettingsView />);
  const news = '주간 가족 소식, 일요일 저녁 7시, 한 주 동안 가족이 함께 한 일';
  expect((await screen.findByRole('switch', { name: news })).props.accessibilityState).toMatchObject({ checked: true });
  // The kinds in their order, the news last.
  expect(screen.getAllByRole('switch').map((entry) => entry.props.accessibilityLabel)).toEqual([
    '푸시 알림 받기, 꺼도 알림함에는 남아요', '집안일 알림, 기한이 다가온 내 집안일', '교체 알림, 교체일이 다가온 소모품',
    '만료·생일·소비기한 알림, 만료일, 가족 생일, 냉장고 소비기한', '가족 활동, 구성원 참여와 관리자 변경', news, '방해금지 사용, 22:00 ~ 다음 날 08:00',
  ]);
  await fireEvent.press(toggle(news));
  expect(await screen.findByText('주간 가족 소식을 껐어요.')).toBeTruthy();
  expect(saveNotificationSettings).toHaveBeenLastCalledWith(2, { ...defaultNotificationSettings, news_enabled: false });
  await waitFor(() => expect(toggle(news).props.accessibilityState).toMatchObject({ checked: false }));
  // Another switch saves it as it is.
  await fireEvent.press(toggle('가족 활동, 구성원 참여와 관리자 변경'));
  expect(await screen.findByText('가족 활동을 켰어요.')).toBeTruthy();
  expect(saveNotificationSettings).toHaveBeenLastCalledWith(3, { ...defaultNotificationSettings, family_activity_enabled: true, news_enabled: false });
  // Reset says it turns the news on again, and does.
  await fireEvent.press(screen.getByRole('button', { name: '기본값으로 되돌리기' }));
  expect(screen.getByText('모든 알림 설정을 처음 값으로 되돌릴까요? 푸시·집안일·교체·만료·생일·소비기한 알림과 주간 가족 소식은 켜지고 가족 활동·방해금지는 꺼져요.'))
    .toBeTruthy();
  await fireEvent.press(screen.getAllByRole('button', { name: '기본값으로 되돌리기' })[0]);
  expect(await screen.findByText('알림 설정을 기본값으로 되돌렸어요.')).toBeTruthy();
  expect(saveNotificationSettings).toHaveBeenLastCalledWith(4, { ...defaultNotificationSettings, news_enabled: true });
  await waitFor(() => expect(toggle(news).props.accessibilityState).toMatchObject({ checked: true }));
});

test('S17-C this device: ask the OS only from here; a refusal points to the device settings (TC-020)', async () => {
  const openSystemSettings = jest.fn(async () => undefined);
  jest.mocked(getDevicePushState).mockResolvedValue('ASK');
  jest.mocked(registerDevicePush).mockImplementationOnce(async () => {
    jest.mocked(getDevicePushState).mockResolvedValue('GRANTED');
    return 'GRANTED';
  });
  await show(<NotificationSettingsView openSystemSettings={openSystemSettings} />);
  expect(await screen.findByText('이 기기에서는 아직 알림을 허용하지 않았어요. 허용해야 푸시가 와요.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '기기 알림 설정 열기' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '이 기기에서 알림 받기' }));
  expect(await screen.findByText('이 기기에서 알림을 받을 수 있어요.')).toBeTruthy();
  expect(registerDevicePush).toHaveBeenCalledWith({ ask: true });
  expect(await screen.findByText('이 기기에서 푸시 알림을 받을 수 있어요.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '이 기기에서 알림 받기' })).toBeNull();

  // The OS said no for good: only the device settings can turn it on; the inbox still collects everything.
  await screen.unmount();
  jest.mocked(getDevicePushState).mockResolvedValue('ASK');
  jest.mocked(registerDevicePush).mockImplementationOnce(async () => {
    jest.mocked(getDevicePushState).mockResolvedValue('BLOCKED');
    return 'BLOCKED';
  });
  await show(<NotificationSettingsView openSystemSettings={openSystemSettings} />);
  await fireEvent.press(await screen.findByRole('button', { name: '이 기기에서 알림 받기' }));
  expect(await screen.findByText('알림을 허용하지 않았어요. 푸시 없이 알림함에서 확인할 수 있어요.')).toBeTruthy();
  expect(await screen.findByText('기기 설정에서 집모리 알림이 꺼져 있어요. 켜기 전까지 푸시는 오지 않고 알림함에만 쌓여요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '기기 알림 설정 열기' }));
  expect(openSystemSettings).toHaveBeenCalledTimes(1);

  // The token could not reach the server.
  await screen.unmount();
  jest.mocked(getDevicePushState).mockResolvedValue('ASK');
  jest.mocked(registerDevicePush).mockRejectedValueOnce(new Error('Network request failed'));
  await show(<NotificationSettingsView />);
  await fireEvent.press(await screen.findByRole('button', { name: '이 기기에서 알림 받기' }));
  expect(await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeTruthy();
});

test('S17-C builds without push say so, and a failed device check can be retried', async () => {
  for (const [state, words] of [['UNCONFIGURED', '이 앱 빌드에는 아직 푸시 설정이 없어요. 알림함에서 확인해 주세요.'],
    ['UNSUPPORTED', '이 기기에서는 푸시를 받을 수 없어요. 알림함에서 확인해 주세요.']] as const) {
    jest.mocked(getDevicePushState).mockResolvedValue(state);
    await show(<NotificationSettingsView />);
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '이 기기에서 알림 받기' })).toBeNull();
    expect(screen.queryByRole('button', { name: '기기 알림 설정 열기' })).toBeNull();
    await screen.unmount();
  }
  jest.mocked(getDevicePushState).mockResolvedValue('GRANTED');
  jest.mocked(getDevicePushState).mockRejectedValueOnce(new Error('native module missing'));
  await show(<NotificationSettingsView />);
  expect(await screen.findByText('이 기기의 알림 허용 상태를 확인하지 못했어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '기기 상태 다시 확인' }));
  expect(await screen.findByText('이 기기에서 푸시 알림을 받을 수 있어요.')).toBeTruthy();
});
