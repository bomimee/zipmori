import { useState } from 'react';
import { Image, StyleSheet, Text } from 'react-native';
import type { Session } from '@supabase/supabase-js';
import { listIdentities, socialPictures, type SocialPicture } from '@/features/auth/socialAuth';
import { useHousehold } from '@/features/household/HouseholdProvider';
import { useReloadMemberNames } from '@/features/household/MemberNames';
import { useHouseholdMembers } from '@/features/household/useMembers';
import { pickPhoto, type PhotoSource, type PickResult } from '@/features/photos/pickPhoto';
import { useCommand } from '@/shared/commands';
import { useLoaded } from '@/shared/data';
import { Body, Button, Card, ChoiceGroup, Field, Heading, StatusMessage } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';
import {
  changeProfilePhoto, getMyFace, getMyProfile, importSocialPhoto, profileErrorMessage, profilePhotoUrl, removeProfilePhoto, setMyFace,
  updateMyProfile, validateNickname, type Face, type Profile,
} from './profile';

type Props = {
  session: Session;
  refreshSignal?: number;
  /** SET001_BTN_AccountSettings → SET-003 */
  onAccountSettings?: () => void;
  /** S21-B: the character editor. */
  onEditAvatar?: () => void;
  choosePhoto?: (source: PhotoSource) => Promise<PickResult>;
};
const fetchProfile = () => getMyProfile();
const fetchPhoto = ({ path }: { path: string | null }) => profilePhotoUrl(path);
const fetchFace = ({ userId }: { userId: string }) => getMyFace(userId);
// S18-J: the pictures the linked social logins gave; none when they cannot be read.
const fetchPictures = () => listIdentities().then(socialPictures, () => [] as SocialPicture[]);
const noMessage = () => '';
const faceChoices: readonly { value: Face; label: string }[] = [{ value: 'avatar', label: '집모리 아바타' }, { value: 'photo', label: '프로필 사진' }];

/** SET001_Role: my role in the household in use. */
function RoleLine({ householdId, householdName, userId, signal }: { householdId: string; householdName: string; userId: string; signal: number }) {
  const { members } = useHouseholdMembers(householdId, signal);
  const role = members.find((member) => member.user_id === userId)?.role;
  return <Body>{`역할: ${householdName} ${role === 'ADMIN' ? '관리자' : role === 'MEMBER' ? '구성원' : '(확인 중)'}`}</Body>;
}

/**
 * SET-001: nickname and photo, the same in every household (MVP policy); email, sign-up date and role read-only.
 * S18-J: whether the households see the avatar or the photo, and a social login's picture as the photo.
 */
export function ProfileView({ session, refreshSignal = 0, onAccountSettings, onEditAvatar, choosePhoto = pickPhoto }: Props) {
  const userId = session.user.id;
  const { selected } = useHousehold();
  const reloadNames = useReloadMemberNames();
  const [reload, setReload] = useState(0);
  const loaded = useLoaded(fetchProfile, {}, profileErrorMessage, refreshSignal + reload);
  // A reload after a save keeps the last profile on screen instead of flashing the loading card.
  const [kept, setKept] = useState<Profile | null>(null);
  if (loaded.value && loaded.value !== kept) setKept(loaded.value);
  const profile = loaded.value ?? kept;
  const photo = useLoaded(fetchPhoto, { path: profile?.avatar_path ?? null }, noMessage, refreshSignal);
  // Null before migration 29 reaches the server: the choice stays hidden and the photo shows as before.
  const loadedFace = useLoaded(fetchFace, { userId }, noMessage, refreshSignal + reload);
  const [keptFace, setKeptFace] = useState<Face | null>(null);
  if (loadedFace.value && loadedFace.value !== keptFace) setKeptFace(loadedFace.value);
  const face = loadedFace.status === 'loading' ? keptFace : loadedFace.value;
  const pictures = useLoaded(fetchPictures, {}, noMessage, refreshSignal).value ?? [];
  const [faceError, setFaceError] = useState<string>();
  // The nickname being typed, against the saved name it started from (a photo change keeps it); the sign-up name until one is saved.
  const [draft, setDraft] = useState<{ base: string | null; name: string } | null>(null);
  const signUpName = typeof session.user.user_metadata?.display_name === 'string' ? session.user.user_metadata.display_name.trim() : '';
  const nickname = draft && draft.base === (profile?.display_name ?? null) ? draft.name : profile?.display_name ?? signUpName;
  const [nameError, setNameError] = useState<string>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useCommand();

  const act = (action: () => Promise<string | null>) => run(async () => {
    setNotice('');
    setError('');
    try {
      const done = await action();
      if (done) {
        setNotice(done);
        setReload((value) => value + 1);
      }
    } catch (failure) {
      setError(profileErrorMessage(failure));
    }
  });
  const save = () => {
    const found = validateNickname(nickname);
    setNameError(found);
    if (found) return;
    act(async () => {
      await updateMyProfile(nickname);
      setDraft(null);
      reloadNames();
      return '닉네임을 저장했어요. 모든 가족 공간에서 이 이름으로 보여요.';
    });
  };
  const changePhoto = (source: PhotoSource) => act(async () => {
    const picked = await choosePhoto(source);
    if (picked.kind === 'canceled') return null;
    if (picked.kind === 'denied') throw { code: '22023', message: 'CAMERA_DENIED' };
    await changeProfilePhoto(userId, picked.photo);
    reloadNames();
    return '프로필 사진을 바꿨어요. 가족에게 이 사진으로 보여요.';
  });
  const importPhoto = (picture: SocialPicture) => act(async () => {
    await importSocialPhoto(userId, picture.url);
    reloadNames();
    return `${picture.name} 프로필 사진을 가져왔어요. 가족에게 이 사진으로 보여요.`;
  });
  const chooseFace = (next: Face) => {
    setFaceError(undefined);
    if (next === face) return;
    if (next === 'photo' && !profile?.avatar_path) {
      setFaceError('먼저 아래에서 프로필 사진을 정해 주세요.');
      return;
    }
    act(async () => {
      await setMyFace(next);
      reloadNames();
      return next === 'photo' ? '이제 가족에게 프로필 사진으로 보여요.' : '이제 가족에게 집모리 아바타로 보여요.';
    });
  };

  if (!profile) {
    return <Card>
      {loaded.status === 'error' ? <>
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{loaded.error}</Text>
        <Button label="다시 시도" onPress={loaded.retry} />
      </> : <Body>프로필을 불러오고 있어요.</Body>}
    </Card>;
  }
  const joined = new Date(session.user.created_at);
  return <>
    {!!notice && <StatusMessage>{notice}</StatusMessage>}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    {!!face && <Card>
      <Heading>가족에게 보일 모습</Heading>
      <Body>가족 화면과 홈, 할 일 담당자 옆에 이 모습으로 보여요. 아바타를 고르면 프로필 사진은 나만 봐요.</Body>
      <ChoiceGroup label="보일 모습" options={faceChoices} value={face} error={faceError} disabled={busy} onChange={chooseFace} />
    </Card>}
    {onEditAvatar && <Card>
      <Heading>내 아바타</Heading>
      <Body>사진 대신 가족에게 보이는 캐릭터예요.</Body>
      <Button variant="outline" label="아바타 꾸미기" onPress={onEditAvatar} />
    </Card>}
    <Card>
      <Heading>프로필 사진</Heading>
      {photo.value ? <Image source={{ uri: photo.value }} style={styles.photo} accessibilityLabel="내 프로필 사진" />
        : <Body>{!profile.avatar_path ? '아직 프로필 사진이 없어요.' : photo.status === 'loading' ? '사진을 불러오고 있어요.' : '사진을 불러오지 못했어요.'}</Body>}
      <Body>JPG·PNG·WEBP, 10MB까지예요. 새 사진을 정하면 내가 속한 모든 가족 공간에 이 사진으로 보여요.</Body>
      <Button variant="outline" label="앨범에서 사진 고르기" disabled={busy} onPress={() => changePhoto('library')} />
      <Button variant="outline" label="사진 찍기" disabled={busy} onPress={() => changePhoto('camera')} />
      {pictures.map((picture) => <Button key={picture.provider} variant="outline" label={`${picture.name} 프로필 사진 가져오기`}
        disabled={busy} onPress={() => importPhoto(picture)} />)}
      {!!profile.avatar_path && <Button variant="outline" label="사진 지우기" disabled={busy}
        onPress={() => act(async () => { await removeProfilePhoto(); reloadNames(); return '프로필 사진을 지웠어요. 가족에게 집모리 아바타로 보여요.'; })} />}
    </Card>
    <Card>
      <Heading>닉네임</Heading>
      <Field label="닉네임 (1~30자)" value={nickname} error={nameError} onChangeText={(name) => setDraft({ base: profile.display_name, name })} />
      {!profile.display_name && <Body>가족에게 보일 이름을 정해 주세요. 정하기 전에는 계정 앞자리로 보여요.</Body>}
      <Button label="저장" disabled={busy} onPress={save} />
    </Card>
    <Card>
      <Heading>계정 정보</Heading>
      <Body>{`이메일: ${session.user.email ?? '없음'}`}</Body>
      <Body>{`가입일: ${Number.isNaN(joined.getTime()) ? '확인할 수 없음' : joined.toLocaleDateString('ko-KR')}`}</Body>
      {selected ? <RoleLine householdId={selected.id} householdName={selected.name} userId={userId} signal={refreshSignal} />
        : <Body>역할: 사용 중인 가족 공간이 없어요.</Body>}
    </Card>
    {onAccountSettings && <Button variant="outline" label="계정 설정" onPress={onAccountSettings} />}
  </>;
}

const styles = StyleSheet.create({
  photo: { width: 96, height: 96, borderRadius: 48, backgroundColor: colors.border },
});
