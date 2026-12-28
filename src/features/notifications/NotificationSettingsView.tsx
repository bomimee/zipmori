import { useState } from 'react';
import { Linking, Text } from 'react-native';
import { useCommand } from '@/shared/commands';
import { useLoaded } from '@/shared/data';
import { errorCode } from '@/shared/errors';
import { Body, Button, Card, Heading, StatusMessage, ToggleRow } from '@/shared/ui/components';
import { TimeField, type TimePreset } from '@/shared/ui/DateField';
import { devicePushErrorMessage, getDevicePushState, registerDevicePush, type DevicePushState } from './devicePush';
import {
  getNotificationSettings, quietWindowLabel, resetSettings, saveNotificationSettings, settingsErrorMessage, typeToggles,
  validateQuietWindow, type NotificationSettings, type SettingsValues,
} from './notifications';

type Props = {
  refreshSignal?: number;
  /** SET002_BTN_SystemSettings: the device's own notification settings (OS push refusal, TC-020). */
  openSystemSettings?: () => Promise<void>;
};
// S23-A: quiet hours usually start late in the evening and end in the morning.
const nightTimes: TimePreset[] = [{ label: '오후 9시', time: '21:00' }, { label: '오후 10시', time: '22:00' }, { label: '오후 11시', time: '23:00' }];
const morningTimes: TimePreset[] = [{ label: '오전 6시', time: '06:00' }, { label: '오전 7시', time: '07:00' }, { label: '오전 8시', time: '08:00' }];
const fetchSettings = () => getNotificationSettings();
const fetchDevice = () => getDevicePushState();
const values = ({ version: _version, ...rest }: NotificationSettings): SettingsValues => rest;
const deviceWords: Record<DevicePushState, string> = {
  GRANTED: '이 기기에서 푸시 알림을 받을 수 있어요.',
  ASK: '이 기기에서는 아직 알림을 허용하지 않았어요. 허용해야 푸시가 와요.',
  BLOCKED: '기기 설정에서 집모리 알림이 꺼져 있어요. 켜기 전까지 푸시는 오지 않고 알림함에만 쌓여요.',
  UNCONFIGURED: '이 앱 빌드에는 아직 푸시 설정이 없어요. 알림함에서 확인해 주세요.',
  UNSUPPORTED: '이 기기에서는 푸시를 받을 수 없어요. 알림함에서 확인해 주세요.',
};

/** SET-002: push, each kind and quiet hours, saved on the server for this account (every device). */
export function NotificationSettingsView({ refreshSignal = 0, openSystemSettings = () => Linking.openSettings() }: Props) {
  const [reload, setReload] = useState(0);
  const loaded = useLoaded(fetchSettings, {}, settingsErrorMessage, refreshSignal + reload);
  // This device's OS permission, read again on return from the device settings (foreground reload).
  const [deviceReload, setDeviceReload] = useState(0);
  const device = useLoaded(fetchDevice, {}, devicePushErrorMessage, refreshSignal + deviceReload);
  // The last save's result while it answers the current load; a fresh load (foreground, conflict) replaces it.
  const [override, setOverride] = useState<{ from: NotificationSettings | null; value: NotificationSettings } | null>(null);
  const saved = override && override.from === loaded.value ? override.value : loaded.value;
  // The quiet-hours fields being typed, against the settings they started from.
  const [draft, setDraft] = useState<{ base: NotificationSettings; start: string; end: string } | null>(null);
  const quiet = draft && draft.base === saved ? draft : { start: saved?.quiet_start ?? '', end: saved?.quiet_end ?? '' };
  const setQuiet = (update: (value: { start: string; end: string }) => { start: string; end: string }) => {
    if (saved) setDraft({ base: saved, ...update(quiet) });
  };
  const [quietErrors, setQuietErrors] = useState<{ start?: string; end?: string }>({});
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, run] = useCommand();

  const save = (next: SettingsValues, done: string) => run(async () => {
    if (!saved) return;
    setNotice('');
    setError('');
    try {
      const result = await saveNotificationSettings(saved.version, next);
      setOverride({ from: loaded.value, value: result });
      setNotice(done);
    } catch (failure) {
      setError(settingsErrorMessage(failure));
      if (errorCode(failure) === 'PT409') setReload((value) => value + 1);
    }
  });

  if (!saved) {
    return <Card>
      {loaded.status === 'error' ? <>
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{loaded.error}</Text>
        <Button label="다시 시도" onPress={loaded.retry} />
      </> : <Body>알림 설정을 불러오고 있어요.</Body>}
    </Card>;
  }
  const current = values(saved);
  const deviceState = device.value;
  // SET002_BTN_AllowDevice: the OS prompt, then this device's token for this account.
  const allowDevice = () => run(async () => {
    setNotice('');
    setError('');
    try {
      const result = await registerDevicePush({ ask: true });
      if (result === 'GRANTED') setNotice('이 기기에서 알림을 받을 수 있어요.');
      else setError('알림을 허용하지 않았어요. 푸시 없이 알림함에서 확인할 수 있어요.');
    } catch (failure) {
      setError(devicePushErrorMessage(failure));
    }
    setDeviceReload((value) => value + 1);
  });
  const saveQuietWindow = () => {
    const start = quiet.start.trim();
    const end = quiet.end.trim();
    const found = validateQuietWindow(start, end);
    setQuietErrors(found);
    if (found.start || found.end) return;
    save({ ...current, quiet_start: start, quiet_end: end }, `방해금지 시간을 저장했어요: ${quietWindowLabel(start, end)}`);
  };

  return <>
    {!!notice && <StatusMessage>{notice}</StatusMessage>}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    <Card>
      <Heading>푸시 알림</Heading>
      <ToggleRow label="푸시 알림 받기" detail="꺼도 알림함에는 남아요" value={current.push_enabled} disabled={busy}
        onChange={(push_enabled) => save({ ...current, push_enabled }, push_enabled ? '푸시 알림을 켰어요.' : '푸시 알림을 껐어요. 알림함에서는 계속 볼 수 있어요.')} />
      <Body>{deviceState ? deviceWords[deviceState]
        : device.status === 'error' ? '이 기기의 알림 허용 상태를 확인하지 못했어요.' : '이 기기의 알림 허용 상태를 확인하고 있어요.'}</Body>
      {deviceState === 'ASK' && <Button label="이 기기에서 알림 받기" disabled={busy} onPress={allowDevice} />}
      {(deviceState === 'GRANTED' || deviceState === 'BLOCKED') && <Button variant="outline" label="기기 알림 설정 열기"
        onPress={() => { void openSystemSettings().catch(() => setError('기기 설정을 열지 못했어요. 설정 앱에서 집모리 알림을 확인해 주세요.')); }} />}
      {!deviceState && device.status === 'error' && <Button variant="outline" label="기기 상태 다시 확인" onPress={device.retry} />}
    </Card>
    <Card>
      <Heading>알림 종류</Heading>
      <Body>끈 종류는 알림함에도 새로 쌓이지 않아요. 가족이 보낸 고마워요는 종류와 상관없이 항상 알림함에 와요.</Body>
      {/* A switch the server does not have yet (the news before migration 41) is not shown. */}
      {typeToggles.filter((toggle) => current[toggle.key] !== undefined).map((toggle) => <ToggleRow key={toggle.key} label={toggle.label}
        detail={toggle.detail} value={current[toggle.key] === true} disabled={busy}
        onChange={(on) => save({ ...current, [toggle.key]: on }, `${toggle.label}을 ${on ? '켰어요' : '껐어요'}.`)} />)}
    </Card>
    <Card>
      <Heading>방해금지</Heading>
      <ToggleRow label="방해금지 사용" detail={quietWindowLabel(saved.quiet_start, saved.quiet_end)} value={current.quiet_enabled} disabled={busy}
        onChange={(quiet_enabled) => save({ ...current, quiet_enabled }, quiet_enabled ? '방해금지를 켰어요. 이 시간의 푸시는 끝나는 시각에 보내요.' : '방해금지를 껐어요.')} />
      <TimeField label="시작 시각 (예: 22:00)" value={quiet.start} error={quietErrors.start} presets={nightTimes} disabled={busy}
        onChangeText={(start) => setQuiet((value) => ({ ...value, start }))} />
      <TimeField label="종료 시각 (예: 08:00)" value={quiet.end} error={quietErrors.end} presets={morningTimes} disabled={busy}
        onChangeText={(end) => setQuiet((value) => ({ ...value, end }))} />
      <Body>종료가 시작보다 이르면 다음 날 그 시각까지예요.</Body>
      <Button label="방해금지 시간 저장" disabled={busy} onPress={saveQuietWindow} />
    </Card>
    <Card>
      {confirmReset ? <>
        <Body>{`모든 알림 설정을 처음 값으로 되돌릴까요? 푸시·집안일·교체·만료·생일·소비기한 알림${current.news_enabled === undefined ? '은' : '과 주간 가족 소식은'} 켜지고 가족 활동·방해금지는 꺼져요.`}</Body>
        <Button variant="danger" label="기본값으로 되돌리기" disabled={busy}
          onPress={() => { setConfirmReset(false); save(resetSettings(saved), '알림 설정을 기본값으로 되돌렸어요.'); }} />
        <Button variant="outline" label="취소" onPress={() => setConfirmReset(false)} />
      </> : <Button variant="outline" label="기본값으로 되돌리기" disabled={busy} onPress={() => setConfirmReset(true)} />}
    </Card>
  </>;
}
