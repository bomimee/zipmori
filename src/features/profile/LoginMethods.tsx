import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { UserIdentity } from '@supabase/supabase-js';
import {
  enabledSocialProviders, linkSocial, listIdentities, socialErrorMessage, socialProviderOf, socialProviders, unlinkSocial,
  type SocialProvider, type SocialResult,
} from '@/features/auth/socialAuth';
import { useCommand } from '@/shared/commands';
import { Body, Button, Card, Heading, StatusMessage } from '@/shared/ui/components';

export type LoginMethodsApi = {
  list: () => Promise<UserIdentity[]>;
  link: (provider: SocialProvider) => Promise<SocialResult>;
  unlink: (identity: UserIdentity) => Promise<void>;
};
const defaultApi: LoginMethodsApi = { list: listIdentities, link: (provider) => linkSocial(provider), unlink: unlinkSocial };

const methodName = (identity: UserIdentity) => {
  if (identity.provider === 'email') return '이메일';
  const social = socialProviderOf(identity.provider);
  return social ? socialProviders[social].name : identity.provider;
};

/**
 * SET-003 (S18-C): the ways into this account, adding a provider (Supabase manual linking) and removing one.
 * Shown only in a build with social logins switched on; the last way in cannot be removed.
 */
export function LoginMethods({ providers = enabledSocialProviders(), api = defaultApi }: { providers?: SocialProvider[]; api?: LoginMethodsApi }) {
  return providers.length ? <LoginMethodsCard providers={providers} api={api} /> : null;
}

function LoginMethodsCard({ providers, api }: { providers: SocialProvider[]; api: LoginMethodsApi }) {
  const [identities, setIdentities] = useState<UserIdentity[] | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useCommand();

  const load = useCallback(async () => {
    try {
      setIdentities(await api.list());
    } catch (failure) {
      setError(socialErrorMessage(failure));
    }
  }, [api]);
  useEffect(() => {
    let active = true;
    api.list().then(
      (rows) => { if (active) setIdentities(rows); },
      (failure: unknown) => { if (active) setError(socialErrorMessage(failure)); },
    );
    return () => { active = false; };
  }, [api]);

  const link = (provider: SocialProvider) => run(async () => {
    setNotice(''); setError(''); setConfirm(null);
    const name = socialProviders[provider].name;
    try {
      const result = await api.link(provider);
      if (result === 'done') setNotice(`${name} 로그인을 연결했어요. 이제 ${name}로도 이 계정에 들어올 수 있어요.`);
      if (result === 'cancelled') setNotice(`${name} 연결을 취소했어요.`);
    } catch (failure) {
      setError(socialErrorMessage(failure));
    }
    await load();
  });
  const unlink = (identity: UserIdentity) => run(async () => {
    setNotice(''); setError('');
    try {
      await api.unlink(identity);
      setConfirm(null);
      setNotice(`${methodName(identity)} 로그인 연결을 해제했어요.`);
    } catch (failure) {
      setError(socialErrorMessage(failure));
    }
    await load();
  });

  const linked = new Set((identities ?? []).map((identity) => socialProviderOf(identity.provider)));
  const removable = (identities?.length ?? 0) > 1;
  return <Card>
    <Heading>로그인 방법</Heading>
    {!!notice && <StatusMessage>{notice}</StatusMessage>}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    {identities === null ? (!error && <Body>로그인 방법을 확인하고 있어요…</Body>) : identities.map((identity) => {
      const name = methodName(identity);
      const email = typeof identity.identity_data?.email === 'string' ? identity.identity_data.email : '';
      const social = socialProviderOf(identity.provider);
      return <View key={identity.identity_id}>
        <Body>{email ? `${name} · ${email}` : name}</Body>
        {social && removable && (confirm === identity.identity_id ? <>
          <Body>{`${name} 로그인을 이 계정에서 뺄까요? 다시 연결하기 전에는 ${name}로 이 계정에 들어올 수 없어요.`}</Body>
          <Button variant="danger" label="연결 해제" disabled={busy} onPress={() => unlink(identity)} />
          <Button variant="outline" label="취소" disabled={busy} onPress={() => setConfirm(null)} />
        </> : <Button variant="outline" label={`${name} 연결 해제`} disabled={busy} onPress={() => { setNotice(''); setError(''); setConfirm(identity.identity_id); }} />)}
      </View>;
    })}
    {identities !== null && providers.filter((provider) => !linked.has(provider)).map((provider) => (
      <Button key={provider} variant="outline" label={`${socialProviders[provider].name} 연결하기`} disabled={busy} onPress={() => link(provider)} />
    ))}
  </Card>;
}
