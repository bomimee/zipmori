import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { usePathname } from 'expo-router';
import { openBrowserAsync } from 'expo-web-browser';
import { useAuth } from '@/features/auth/AuthProvider';
import { needsSignupConsent } from '@/features/auth/socialAuth';
import { useCommand } from '@/shared/commands';
import { useForegroundReload } from '@/shared/data';
import { Body, Button, Card, Heading, Screen } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';
import {
  getMyAppNotices, noticeDay, noticeErrorMessage, noticeIsGone, noticeParagraphs, readAppNotice, type AppNotice,
} from './notices';

export type NoticeApi = {
  get: () => Promise<AppNotice[]>;
  read: (noticeId: string) => Promise<void>;
  open: (url: string) => Promise<unknown>;
};
const defaultApi: NoticeApi = { get: getMyAppNotices, read: readAppNotice, open: openBrowserAsync };

/**
 * S18-N: a notice the operator posts (such as an unfavorable change to the terms) covers the app once per account
 * until confirmed, oldest first. It is read again when the app returns to the foreground. It waits behind the
 * sign-up agreements, the age question and account restore, and stays off the password reset screen. When the
 * check fails or the server has no S18-N yet, nothing shows: a notice is never required to use the app.
 */
export function NoticeGate({ api = defaultApi }: { api?: NoticeApi }) {
  const { session } = useAuth();
  const user = session?.user;
  if (!user || needsSignupConsent(user)) return null;
  return <NoticeCheck key={user.id} api={api} />;
}

function NoticeCheck({ api }: { api: NoticeApi }) {
  const pathname = usePathname();
  const [reload] = useForegroundReload();
  const [notices, setNotices] = useState<AppNotice[]>([]);
  // A check that started before a confirmation may still list that notice: never show it again.
  const confirmed = useRef(new Set<string>());
  const [error, setError] = useState('');
  const [busy, run] = useCommand();

  useEffect(() => {
    let active = true;
    api.get().then(
      (next) => { if (active) setNotices(next.filter((notice) => !confirmed.current.has(notice.id))); },
      () => undefined,
    );
    return () => { active = false; };
  }, [api, reload]);

  const notice = notices[0];
  if (!notice || pathname.startsWith('/reset-password')) return null;

  const confirm = () => run(async () => {
    setError('');
    try {
      await api.read(notice.id);
    } catch (failure) {
      if (!noticeIsGone(failure)) return setError(noticeErrorMessage(failure));
    }
    confirmed.current.add(notice.id);
    setNotices((list) => list.filter((item) => item.id !== notice.id));
  });
  // Not a command: on some platforms the call waits until the browser closes, and confirming must stay possible.
  const link = notice.link_url;
  const openLink = (url: string) => {
    setError('');
    api.open(url).catch(() => setError('링크를 열지 못했어요. 잠시 후 다시 시도해 주세요.'));
  };

  return <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.background }]}>
    <Screen title="공지"><Card>
      <Heading>{notice.title}</Heading>
      <Body>{`${noticeDay(notice.starts_at)} 공지`}</Body>
      {noticeParagraphs(notice.body).map((paragraph, index) => <Body key={index}>{paragraph}</Body>)}
      {notices.length > 1 && <Body>{`확인하지 않은 공지가 ${notices.length}개 있어요. 확인하면 다음 공지를 보여 드려요.`}</Body>}
      {!!link && <Button variant="outline" label="자세히 보기" onPress={() => openLink(link)} />}
      <Button label={busy ? '처리 중…' : '확인했어요'} disabled={busy} onPress={confirm} />
      {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    </Card></Screen>
  </View>;
}
