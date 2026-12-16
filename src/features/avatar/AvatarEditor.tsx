import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useCommand } from '@/shared/commands';
import { useLoaded } from '@/shared/data';
import { Body, Button, Card, ChoiceGroup, Heading, StatusMessage } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';
import { Avatar } from './Avatar';
import { avatarErrorMessage, defaultAvatarStyle, describeAvatar, getMyAvatar, setMyAvatar } from './avatars';
import { avatarPartNames, avatarParts, type AvatarPart, type AvatarStyle } from './avatarOptions';

const partLabels: Record<AvatarPart, string> = { hair: '머리 모양', hair_color: '머리색', skin: '피부색', outfit: '옷 색', accessory: '소품' };
const fetchMine = ({ userId }: { userId: string }) => getMyAvatar(userId);

/**
 * S21-B: choose your character. The preview follows every choice; nothing is saved until 저장. One avatar for every
 * household, like the nickname.
 */
export function AvatarEditor({ userId, onSaved }: { userId: string; onSaved?: () => void }) {
  const [reload, setReload] = useState(0);
  const loaded = useLoaded(fetchMine, { userId }, avatarErrorMessage, reload);
  // Choices made since the saved avatar `base` was read; a new read (after a save) starts over from it.
  const [draft, setDraft] = useState<{ base: AvatarStyle | null; style: AvatarStyle } | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useCommand();

  if (loaded.status !== 'ready') {
    return <Card>{loaded.status === 'error' ? <>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{loaded.error}</Text>
      <Button label="다시 시도" onPress={loaded.retry} />
    </> : <Body>아바타를 불러오고 있어요.</Body>}</Card>;
  }
  const saved = loaded.value;
  const style = draft && draft.base === saved ? draft.style : saved ?? defaultAvatarStyle(userId);
  const changed = JSON.stringify(style) !== JSON.stringify(saved ?? null);
  const choose = <P extends AvatarPart>(part: P, value: AvatarStyle[P]) => {
    setNotice('');
    setDraft({ base: saved, style: { ...style, [part]: value } });
  };
  const store = (next: AvatarStyle | null, done: string) => run(async () => {
    setNotice('');
    setError('');
    try {
      await setMyAvatar(next);
      setDraft(null);
      setReload((value) => value + 1);
      onSaved?.();
      setNotice(done);
    } catch (failure) {
      setError(avatarErrorMessage(failure));
    }
  });

  return <>
    {!!notice && <StatusMessage>{notice}</StatusMessage>}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
    <Card>
      <View style={styles.preview}>
        <Avatar style={style} size={120} label={`내 아바타 미리보기: ${describeAvatar(style)}`} />
      </View>
      <Body>{saved ? '가족 화면에서 내 이름 옆에 이 모습으로 보여요.' : '아직 고르지 않아 기본 모습으로 보여요. 마음에 드는 모습을 골라 저장해 주세요.'}</Body>
    </Card>
    {avatarPartNames.map((part) => <Card key={part}>
      <Heading>{partLabels[part]}</Heading>
      <ChoiceGroup label={partLabels[part]} options={avatarParts[part]} value={style[part]} disabled={busy}
        onChange={(value) => choose(part, value as AvatarStyle[typeof part])} />
    </Card>)}
    <Button label="저장" disabled={busy || !changed} onPress={() => store(style, '아바타를 저장했어요. 모든 가족 공간에서 이 모습으로 보여요.')} />
    {saved && <Button variant="outline" label="기본 모습으로 되돌리기" disabled={busy}
      onPress={() => store(null, '기본 모습으로 되돌렸어요.')} />}
  </>;
}

const styles = StyleSheet.create({
  preview: { alignItems: 'center' },
  error: { color: colors.danger, fontSize: 14 },
});
