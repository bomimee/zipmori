import { useEffect, useRef, useState } from 'react';
import { Share, Text } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Body, Button, StatusMessage } from '@/shared/ui/components';
import type { HouseholdInvite } from './household';
import { createInviteLink } from './inviteLinks';

export function InviteShareActions({ invite, disabled }: { invite: HouseholdInvite; disabled: boolean }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [expired, setExpired] = useState(() => !(Date.parse(invite.expires_at) > Date.now()));
  const inFlight = useRef(false);
  const active = useRef(true);

  useEffect(() => {
    active.current = true;
    const remaining = Date.parse(invite.expires_at) - Date.now();
    const timer = Number.isFinite(remaining) && remaining > 0 ? setTimeout(() => setExpired(true), remaining) : undefined;
    return () => { active.current = false; clearTimeout(timer); };
  }, [invite.expires_at]);

  const send = async (kind: 'copy' | 'share' | 'code') => {
    if (inFlight.current || disabled || expired) return;
    if (!(Date.parse(invite.expires_at) > Date.now())) { setExpired(true); return; }
    inFlight.current = true; setBusy(true); setNotice(''); setError('');
    try {
      const link = createInviteLink(invite.token);
      if (kind === 'copy' || kind === 'code') {
        if (!await Clipboard.setStringAsync(kind === 'code' ? invite.code : link)) throw new Error('Copy failed');
        if (active.current) setNotice(kind === 'code' ? '초대 코드를 복사했어요.' : '초대 링크를 복사했어요.');
      } else {
        const result = await Share.share({ message: `집모리 가족 공간 초대\n${link}`, title: '집모리 가족 초대' });
        if (active.current && result.action === Share.sharedAction) setNotice('초대 링크를 공유했어요.');
      }
    } catch {
      if (active.current) setError(kind === 'code' ? '코드를 복사하지 못했어요. 다시 시도해 주세요.' : kind === 'copy' ? '링크를 복사하지 못했어요. 다시 시도해 주세요.' : '공유 창을 열지 못했어요. 링크 복사를 이용해 주세요.');
    } finally {
      inFlight.current = false;
      if (active.current) setBusy(false);
    }
  };

  return <>
    {!expired && <Body>초대 코드: {invite.code.slice(0, 4)}-{invite.code.slice(4)}</Body>}
    <Button label="초대 코드 복사" disabled={disabled || busy || expired} onPress={() => void send('code')} />
    <Button label="초대 링크 복사" disabled={disabled || busy || expired} onPress={() => void send('copy')} />
    <Button label="초대 링크 공유" disabled={disabled || busy || expired} onPress={() => void send('share')} />
    {expired && <Text accessibilityRole="alert">초대가 만료됐어요. 새 초대를 발급해 주세요.</Text>}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    {!!notice && <StatusMessage>{notice}</StatusMessage>}
  </>;
}
