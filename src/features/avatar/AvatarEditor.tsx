import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useCommand } from '@/shared/commands';
import { useLoaded } from '@/shared/data';
import { a11yState } from '@/shared/ui/a11y';
import { Body, Button, Card, Heading, PinnedScreen, StatusMessage } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';
import { Avatar } from './Avatar';
import { avatarErrorMessage, defaultAvatarStyle, describeAvatar, getMyAvatar, setMyAvatar } from './avatars';
import { avatarPartNames, avatarParts, type AvatarPart, type AvatarStyle } from './avatarOptions';

const partLabels: Record<AvatarPart, string> = { hair: '머리 모양', hair_color: '머리색', skin: '피부색', outfit: '옷 색', accessory: '소품' };
// S22-A: shapes are chosen from small drawings of yourself, colors from swatches.
const drawnParts: ReadonlySet<AvatarPart> = new Set(['hair', 'accessory']);
const fetchMine = ({ userId }: { userId: string }) => getMyAvatar(userId);
type Option = { value: string; label: string; color?: string; tint?: string };

/** One part's choices as pictures: each is a radio named by its label, the chosen one ringed and checked. */
function PartChoices<P extends AvatarPart>({ part, style, disabled, onChange }: {
  part: P; style: AvatarStyle; disabled: boolean; onChange: (value: AvatarStyle[P]) => void;
}) {
  const options = avatarParts[part] as readonly Option[];
  return <View role="radiogroup" accessibilityLabel={partLabels[part]} style={styles.choices}>
    {options.map((option) => {
      const checked = style[part] === option.value;
      // Built outside the JSX: Reanimated's dev check reads `.value` inside a `style` prop as a shared value.
      const drawn: AvatarStyle = { ...style, [part]: option.value };
      return <Pressable key={option.value} accessibilityRole="radio" accessibilityLabel={option.label}
        {...a11yState({ checked, disabled })} disabled={disabled} onPress={() => onChange(option.value as AvatarStyle[P])}
        style={({ pressed }) => [styles.choice, checked && styles.checked, pressed && styles.pressed, disabled && styles.disabled]}>
        {drawnParts.has(part) ? <Avatar style={drawn} size={52} />
          : <View style={[styles.swatch, { backgroundColor: option.color, borderColor: option.tint ?? colors.surface }]} />}
        {checked && <View style={styles.badge}><Text style={styles.badgeText}>✓</Text></View>}
      </Pressable>;
    })}
  </View>;
}

/**
 * S21-B: choose your character. The preview follows every choice; nothing is saved until 저장. One avatar for every
 * household, like the nickname. S22-A: the preview and 저장 stay at the top while the choices scroll under them.
 */
export function AvatarEditor({ userId, onSaved, title = '내 아바타' }: { userId: string; onSaved?: () => void; title?: string }) {
  const [reload, setReload] = useState(0);
  const loaded = useLoaded(fetchMine, { userId }, avatarErrorMessage, reload);
  // Choices made since the saved avatar `base` was read; a new read (after a save) starts over from it.
  const [draft, setDraft] = useState<{ base: AvatarStyle | null; style: AvatarStyle } | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useCommand();

  if (loaded.status !== 'ready') {
    return <PinnedScreen title={title} pinned={null} belowHeader><Card>{loaded.status === 'error' ? <>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{loaded.error}</Text>
      <Button label="다시 시도" onPress={loaded.retry} />
    </> : <Body>아바타를 불러오고 있어요.</Body>}</Card></PinnedScreen>;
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

  const pinned = <>
    <View style={styles.top}>
      <Avatar style={style} size={104} label={`내 아바타 미리보기: ${describeAvatar(style)}`} />
      <View style={styles.side}>
        <Body>{saved ? '가족에게 이 모습으로 보여요.' : '아직 기본 모습이에요. 골라서 저장해 보세요.'}</Body>
        <Button label="저장" disabled={busy || !changed} onPress={() => store(style, '저장했어요. 모든 가족 공간에서 이 모습으로 보여요.')} />
      </View>
    </View>
    {!!notice && <StatusMessage>{notice}</StatusMessage>}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
  </>;

  return <PinnedScreen title={title} pinned={pinned} belowHeader>
    {avatarPartNames.map((part) => <Card key={part}>
      <Heading>{partLabels[part]}</Heading>
      <PartChoices part={part} style={style} disabled={busy} onChange={(value) => choose(part, value)} />
    </Card>)}
    {saved && <Button variant="outline" label="기본 모습으로 되돌리기" disabled={busy}
      onPress={() => store(null, '기본 모습으로 되돌렸어요.')} />}
  </PinnedScreen>;
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  side: { flex: 1, gap: 8 },
  error: { color: colors.danger, fontSize: 14 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  choice: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: 'transparent' },
  checked: { borderColor: colors.primary },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.45 },
  swatch: { width: 46, height: 46, borderRadius: 23, borderWidth: 4 },
  badge: { position: 'absolute', right: -2, bottom: -2, width: 22, height: 22, borderRadius: 11, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.surface },
  badgeText: { color: colors.surface, fontSize: 12, fontWeight: '700' },
});
