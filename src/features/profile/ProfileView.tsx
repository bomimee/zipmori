import { useState } from 'react';
import { Image, StyleSheet, Text } from 'react-native';
import type { Session } from '@supabase/supabase-js';
import { listIdentities, socialPictures, socialProviders, type SocialPicture } from '@/features/auth/socialAuth';
import { useHousehold } from '@/features/household/HouseholdProvider';
import { useReloadMemberNames } from '@/features/household/MemberNames';
import { useHouseholdMembers } from '@/features/household/useMembers';
import { pickPhoto, type PhotoSource, type PickResult } from '@/features/photos/pickPhoto';
import { useCommand } from '@/shared/commands';
import { useLoaded } from '@/shared/data';
import { Body, Button, Card, ChoiceGroup, Field, Heading, StatusMessage } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';
import {
  changeProfilePhoto, getMyLook, getMyProfile, importSocialPhoto, profileErrorMessage, profilePhotoUrl, removeProfilePhoto, setMyFace,
  updateMyProfile, validateNickname, type Look, type PhotoOrigin, type Profile,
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
const fetchLook = ({ userId }: { userId: string }) => getMyLook(userId);
// S18-J: the pictures the linked social logins gave; none when they cannot be read.
const fetchPictures = () => listIdentities().then(socialPictures, () => [] as SocialPicture[]);
const noMessage = () => '';
/** S18-K: what the household sees: the avatar, a photo by where it came from, or a photo of unknown source. */
type Shown = 'avatar' | PhotoOrigin | 'photo';
const photoName = (origin: PhotoOrigin | null) =>
  origin === null ? '프로필 사진' : origin === 'upload' ? '내가 올린 사진' : `${socialProviders[origin].name} 프로필 사진`;

/** SET001_Role: my role in the household in use. */
function RoleLine({ householdId, householdName, userId, signal }: { householdId: string; householdName: string; userId: string; signal: number }) {
  const { members } = useHouseholdMembers(householdId, signal);
  const role = members.find((member) => member.user_id === userId)?.role;
  return <Body>{`역할: ${householdName} ${role === 'ADMIN' ? '관리자' : role === 'MEMBER' ? '구성원' : '(확인 중)'}`}</Body>;
}

/**
 * SET-001: nickname and photo, the same in every household (MVP policy); email, sign-up date and role read-only.
 * S18-J·K: whether the households see the avatar or a photo, chosen by where the photo comes from: a social login's
 * picture, copied when chosen, or the photo uploaded from the album or camera. It can be changed back and forth.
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
  // S22-H: a stored file that is no image (an upload before the fix) asks for a new photo instead of an empty circle.
  const [brokenPhoto, setBrokenPhoto] = useState<string | null>(null);
  const photoUrl = photo.value && photo.value !== brokenPhoto ? photo.value : null;
  // Null before migration 29 reaches the server: the choice stays hidden and the photo shows as before.
  const loadedLook = useLoaded(fetchLook, { userId }, noMessage, refreshSignal + reload);
  const [keptLook, setKeptLook] = useState<Look | null>(null);
  if (loadedLook.value && loadedLook.value !== keptLook) setKeptLook(loadedLook.value);
  const look = loadedLook.status === 'loading' ? keptLook : loadedLook.value;
  const pictures = useLoaded(fetchPictures, {}, noMessage, refreshSignal).value ?? [];
  const shown: Shown | '' = !look ? '' : look.face === 'avatar' ? 'avatar' : look.origin ?? 'photo';
  // The kept photo is a choice of its own, unless it is the copy of a social picture that is offered anyway.
  const keptOrigin = look && profile?.avatar_path && !pictures.some((picture) => picture.provider === look.origin) ? look.origin : undefined;
  const lookChoices: { value: Shown; label: string }[] = [
    { value: 'avatar', label: '집모리 아바타' },
    ...pictures.map((picture) => ({ value: picture.provider, label: `${picture.name} 프로필 사진` })),
    ...(keptOrigin !== undefined ? [{ value: keptOrigin ?? 'photo' as Shown, label: keptOrigin === null ? '지금 프로필 사진' : photoName(keptOrigin) }] : []),
  ];
  // The social picture shown now can be copied again, after it changed at Kakao, Google or Naver.
  const refreshable = pictures.find((picture) => picture.provider === shown);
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
  const importPicture = (picture: SocialPicture, again = false) => act(async () => {
    await importSocialPhoto(userId, picture);
    reloadNames();
    return again ? `${picture.name} 프로필 사진을 다시 가져왔어요.` : `이제 가족에게 ${picture.name} 프로필 사진으로 보여요.`;
  });
  const chooseLook = (next: Shown) => {
    if (next === shown || !look) return;
    const picture = pictures.find((item) => item.provider === next);
    // A social picture is copied when chosen, unless the photo kept now is already its copy.
    if (picture && !(profile?.avatar_path && look.origin === next)) {
      importPicture(picture);
      return;
    }
    act(async () => {
      if (next === 'avatar') {
        await setMyFace('avatar');
        reloadNames();
        return '이제 가족에게 집모리 아바타로 보여요.';
      }
      await setMyFace('photo');
      reloadNames();
      return `이제 가족에게 ${photoName(look.origin)}으로 보여요.`;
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
    {!!look && <Card>
      <Heading>가족에게 보일 모습</Heading>
      <Body>가족 화면과 홈, 할 일 담당자 옆에 이 모습으로 보여요. 아바타를 고르면 프로필 사진은 나만 봐요. 언제든 다시 바꿀 수 있어요.</Body>
      <ChoiceGroup label="보일 모습" options={lookChoices} value={shown} disabled={busy} onChange={chooseLook} />
      {pictures.length > 0 && <Body>{`${pictures.map((picture) => picture.name).join('·')} 프로필 사진은 고를 때 집모리로 복사해 와요. `
        + '사진은 한 장만 둘 수 있어서, 앨범이나 카메라로 올린 사진이 있으면 바뀌어요.'}</Body>}
      {refreshable && <Button variant="outline" label={`${refreshable.name} 프로필 사진 다시 가져오기`} disabled={busy}
        onPress={() => importPicture(refreshable, true)} />}
    </Card>}
    {onEditAvatar && <Card>
      <Heading>내 아바타</Heading>
      <Body>사진 대신 가족에게 보이는 캐릭터예요.</Body>
      <Button variant="outline" label="아바타 꾸미기" onPress={onEditAvatar} />
    </Card>}
    <Card>
      <Heading>프로필 사진</Heading>
      {photoUrl ? <Image source={{ uri: photoUrl }} resizeMethod="resize" style={styles.photo} accessibilityLabel="내 프로필 사진"
        onError={() => setBrokenPhoto(photoUrl)} />
        : <Body>{!profile.avatar_path ? '아직 프로필 사진이 없어요.' : photo.status === 'loading' ? '사진을 불러오고 있어요.'
          : photo.value ? '저장된 사진이 깨졌어요. 사진을 다시 골라 주세요.' : '사진을 불러오지 못했어요.'}</Body>}
      {!!look && !!profile.avatar_path && <Body>{`지금 사진: ${photoName(look.origin)}`}</Body>}
      <Body>{'JPG·PNG·WEBP, 10MB까지예요. 앨범이나 카메라로 정한 사진은 \'내가 올린 사진\'이 되고, 내가 속한 모든 가족 공간에 보여요.'}</Body>
      <Button variant="outline" label="앨범에서 사진 고르기" disabled={busy} onPress={() => changePhoto('library')} />
      <Button variant="outline" label="사진 찍기" disabled={busy} onPress={() => changePhoto('camera')} />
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
