import { useEffect, useState } from 'react';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { InviteScreen } from '@/features/household/InviteScreen';
import { normalizeInviteToken } from '@/features/household/inviteLinks';

export default function InviteRoute() {
  const router = useRouter();
  const navigation = useNavigation();
  const { token: incomingToken } = useLocalSearchParams<{ token?: string | string[] }>();
  const [token, setToken] = useState(() => normalizeInviteToken(incomingToken));
  const currentToken = incomingToken === undefined ? token : normalizeInviteToken(incomingToken);
  if (incomingToken !== undefined && token !== currentToken) setToken(currentToken);

  useEffect(() => {
    if (incomingToken === undefined) return;
    // Retain only in this screen's memory while authenticating; remove from the visible URL.
    navigation.replaceParams(undefined);
  }, [incomingToken, navigation]);

  return <InviteScreen key={currentToken ?? 'invalid'} token={currentToken}
    onClose={() => { setToken(null); router.replace('/start'); }}
    onJoined={() => { setToken(null); router.replace('/(tabs)/family'); }} />;
}
