import { useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { Button, Body, Card, Field, Heading, Screen, StatusMessage } from '@/shared/ui/components';
import { useAuth } from '@/features/auth/AuthProvider';
import { checkPickedPhoto, type PickedPhoto } from '@/features/photos/photos';
import { pickPhoto, type PhotoSource, type PickResult } from '@/features/photos/pickPhoto';
import { MemberFace } from '@/features/avatar/MemberFace';
import { ChildInviteConsent } from '@/features/guardian/ChildInviteConsent';
import { guardianErrorMessage, issueChildInvite } from '@/features/guardian/guardian';
import { leaveHousehold, profileErrorMessage } from '@/features/profile/profile';
import { householdToday } from '@/shared/dates';
import {
  createHousehold, createHouseholdRequestId, householdErrorMessage, issueHouseholdInvite,
  joinHousehold, listHouseholdMembers, removeHouseholdMember,
  renameHousehold, revokeHouseholdInvite, transferHouseholdAdmin,
  type AdminTransferRequest, type Household, type HouseholdInvite, type HouseholdMember,
} from './household';
import { HouseholdCover } from './HouseholdCover';
import { changeHouseholdPhoto, householdPhotoErrorMessage, removeHouseholdPhoto } from './householdPhoto';
import { InviteShareActions } from './InviteShareActions';
import { inviteJoinErrorMessage, isFinalInviteError, parseInviteInput } from './inviteLinks';
import { useHousehold } from './HouseholdProvider';
import { HouseholdStatus } from './HouseholdStatus';
import { useMemberNames } from './MemberNames';

type MemberSnapshot = { householdId: string; actorId: string; revision: number; rows: HouseholdMember[] };
type BusyAction = 'create' | 'join' | 'manage' | 'transfer' | 'photo';

// `onOpenActivity`: FAM-003, offered while managing the selected household. `onOpenProfile` (FAM001_BTN_Profile → SET-001)
// and `onOpenSettings` (SET-003) open the account screens. `onOpenMemberActivity`: FAM001_EVT_SelectMember, that member's activity.
// `choosePhoto`: the album or camera for COM002_GroupImage (replaced in tests). `onOpenBirthdays` (S23-F): the family
// birthdays, which are kept with the deadlines.
type FamilyScreenProps = {
  mode?: 'manage' | 'entry'; onContinue?: () => void; onOpenActivity?: () => void; onOpenProfile?: () => void; onOpenSettings?: () => void;
  onOpenMemberActivity?: (userId: string) => void; choosePhoto?: (source: PhotoSource) => Promise<PickResult>;
  onOpenBirthdays?: () => void;
};

export function FamilyScreen(props: FamilyScreenProps = {}) {
  const { session } = useAuth();
  return <FamilyContent key={session?.user.id ?? ''} {...props} />;
}

function FamilyContent({
  mode = 'manage', onContinue, onOpenActivity, onOpenProfile, onOpenSettings, onOpenMemberActivity, choosePhoto = pickPhoto, onOpenBirthdays,
}: FamilyScreenProps) {
  const { configured, session } = useAuth();
  const actorId = session?.user.id ?? '';
  const { households, selected, status, refreshing, revision, refresh: load, select } = useHousehold();
  const [name, setName] = useState('');
  // COM002_GroupImage: chosen with the name, uploaded once the household exists.
  const [newPhoto, setNewPhoto] = useState<PickedPhoto | null>(null);
  const [editName, setEditName] = useState<{ householdId: string; name: string } | null>(null);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState<BusyAction | null>(null);
  const actionInFlight = useRef(false);
  const pendingJoin = useRef<{ token: string; actorId: string; requestId: string } | null>(null);
  const pendingCreate = useRef<{ name: string; requestId: string } | null>(null);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const selectedId = selected?.id ?? '';
  const selectedName = editName?.householdId === selectedId ? editName.name : selected?.name ?? '';
  const [memberSnapshot, setMemberSnapshot] = useState<MemberSnapshot | null>(null);
  const [memberRevision, setMemberRevision] = useState(0);
  // `child`: an S18-L 아이 초대, made after the guardian's consent (ChildInviteConsent, open for `childConsentFor`).
  const [invite, setInvite] = useState<(HouseholdInvite & { actorId: string; child?: boolean }) | null>(null);
  const [childConsentFor, setChildConsentFor] = useState<string | null>(null);
  const [pendingTransfer, setPendingTransfer] = useState<(AdminTransferRequest & { actorId: string }) | null>(null);
  const [transferAttempted, setTransferAttempted] = useState(false);
  const [transferNeedsRefresh, setTransferNeedsRefresh] = useState(false);
  // Leaving keeps one request ID per confirmation, so a retry gets the first receipt (D-08).
  const [leaving, setLeaving] = useState<{ householdId: string; requestId: string } | null>(null);
  // Removing a member is confirmed first (FAM002_BTN_RemoveMember '확인·권한 철회'), with one request ID per confirmation.
  const [removing, setRemoving] = useState<{ householdId: string; userId: string; requestId: string } | null>(null);
  const names = useMemberNames();
  const who = (userId: string) => names.get(userId) ?? userId.slice(0, 8);

  // Never carry role information from another household or signed-in account.
  const members = !refreshing && memberSnapshot?.householdId === selectedId && memberSnapshot.actorId === actorId && memberSnapshot.revision === revision ? memberSnapshot.rows : [];
  const isAdmin = members.some((member) => member.user_id === actorId && member.role === 'ADMIN');
  const confirmation = pendingTransfer?.householdId === selectedId && pendingTransfer.actorId === actorId ? pendingTransfer : null;
  const managementDisabled = busy !== null || refreshing || confirmation !== null || !isAdmin;
  const currentInvite = isAdmin && invite?.household_id === selectedId && invite.actorId === actorId ? invite : null;
  const leaveConfirm = leaving?.householdId === selectedId ? leaving : null;
  const removeConfirm = removing?.householdId === selectedId && members.some((member) => member.user_id === removing.userId) ? removing : null;
  const mustTransfer = isAdmin && members.length > 1;
  const leaveWords = mustTransfer ? '관리자는 다른 구성원에게 관리자를 먼저 넘겨야 나갈 수 있어요. 위에서 관리자를 이전해 주세요.'
    : members.length === 1 ? '혼자 남은 가족 공간이에요. 나가면 이 가족 공간이 닫히고 물건·할 일·기록을 다시 볼 수 없어요.'
      : '나가면 이 가족 공간의 물건·할 일·알림을 더는 볼 수 없어요. 맡고 있던 끝나지 않은 할 일은 담당에서 빠지고, 끝낸 기록은 남아요.';

  useEffect(() => {
    if (!selectedId || !configured || !actorId || mode === 'entry' || refreshing) return;
    let active = true;
    void listHouseholdMembers(selectedId).then((rows) => {
      if (active) setMemberSnapshot({ householdId: selectedId, actorId, revision, rows });
    }).catch((nextError) => {
      if (active) { setMemberSnapshot(null); setError(householdErrorMessage(nextError)); }
    });
    return () => { active = false; };
  }, [actorId, configured, selectedId, memberRevision, mode, refreshing, revision]);

  const refreshMembers = () => {
    setMemberSnapshot(null);
    setMemberRevision((current) => current + 1);
  };

  const manage = async (action: () => Promise<void>, kind: BusyAction = 'manage', describe = householdErrorMessage) => {
    if (actionInFlight.current || refreshing || !active.current) return;
    actionInFlight.current = true;
    setBusy(kind); setError(''); setMessage('');
    try { await action(); } catch (nextError) { if (active.current) setError(describe(nextError)); }
    finally { actionInFlight.current = false; if (active.current) setBusy(null); }
  };

  const selectHousehold = (household: Household) => {
    select(household.id); setEditName(null);
    setMemberSnapshot(null); setInvite(null); setPendingTransfer(null); setChildConsentFor(null);
    setError(''); setMessage('');
    setMemberRevision((current) => current + 1);
  };

  const leave = () => manage(async () => {
    if (!leaveConfirm) return;
    try {
      const result = await leaveHousehold(leaveConfirm.householdId, leaveConfirm.requestId);
      setLeaving(null); setInvite(null); setMemberSnapshot(null);
      setMessage(result.closed ? '가족 공간을 닫고 나왔어요.' : '가족 공간에서 나왔어요.');
      await load();
    } catch (nextError) {
      if (active.current) setError(profileErrorMessage(nextError));
    }
  });

  const create = () => manage(async () => {
    const value = name.trim();
    if (value.length < 1 || value.length > 50) { setError('가족 공간 이름은 1~50자로 입력해 주세요.'); return; }
    if (pendingCreate.current?.name !== value) pendingCreate.current = { name: value, requestId: createHouseholdRequestId() };
    const result = await createHousehold(value, pendingCreate.current.requestId);
    if (!active.current) return;
    const photo = newPhoto;
    pendingCreate.current = null; setName(''); setNewPhoto(null); setEditName(null); setInvite(null);
    // The household is made either way: a photo that fails is reported and can be added from its management.
    let photoError = '';
    if (photo) {
      try { await changeHouseholdPhoto(result.household_id, photo); } catch (nextError) { photoError = householdPhotoErrorMessage(nextError); }
      if (!active.current) return;
    }
    setMessage(photo && !photoError ? '가족 공간을 만들고 대표 사진도 올렸어요.' : '가족 공간을 만들었어요.');
    if (photoError) setError(`대표 사진은 올리지 못했어요. ${photoError} 가족 탭의 관리에서 다시 올릴 수 있어요.`);
    await load(result.household_id);
    if (!active.current) return;
    refreshMembers();
  }, 'create');

  // The photo for a household being made is only checked now (type, size) and uploaded after creation.
  const pickNewPhoto = (source: PhotoSource) => manage(async () => {
    const picked = await choosePhoto(source);
    if (picked.kind === 'canceled') return;
    if (picked.kind === 'denied') throw { code: '22023', message: 'CAMERA_DENIED' };
    checkPickedPhoto(picked.photo);
    if (active.current) setNewPhoto(picked.photo);
  }, 'photo', householdPhotoErrorMessage);

  // COM002_GroupImage for the selected household: its admin replaces or removes it.
  const changeCover = (householdId: string, source: PhotoSource) => manage(async () => {
    const picked = await choosePhoto(source);
    if (picked.kind === 'canceled') return;
    if (picked.kind === 'denied') throw { code: '22023', message: 'CAMERA_DENIED' };
    await changeHouseholdPhoto(householdId, picked.photo);
    if (!active.current) return;
    setMessage('대표 사진을 바꿨어요.'); await load();
  }, 'manage', householdPhotoErrorMessage);
  const removeCover = (householdId: string) => manage(async () => {
    await removeHouseholdPhoto(householdId);
    if (!active.current) return;
    setMessage('대표 사진을 지웠어요.'); await load();
  }, 'manage', householdPhotoErrorMessage);

  const join = () => manage(async () => {
    const normalized = parseInviteInput(token);
    if (!normalized) { setError('초대 링크 또는 8자리 코드를 확인해 주세요.'); return; }
    if (pendingJoin.current?.token !== normalized || pendingJoin.current.actorId !== actorId) {
      pendingJoin.current = { token: normalized, actorId, requestId: createHouseholdRequestId() };
    }
    try {
      const result = await joinHousehold(normalized, pendingJoin.current.requestId);
      if (!active.current) return;
      pendingJoin.current = null; setToken(''); setEditName(null); setInvite(null);
      setMessage('가족 공간에 참여했어요.'); await load(result.household_id);
      if (!active.current) return;
      refreshMembers();
    } catch (nextError) {
      if (!active.current) return;
      if (isFinalInviteError(nextError)) pendingJoin.current = null;
      setError(inviteJoinErrorMessage(nextError));
    }
  }, 'join');

  const prepareTransfer = (member: HouseholdMember) => {
    if (!selected || !isAdmin || actionInFlight.current) return;
    try {
      setPendingTransfer({ requestId: createHouseholdRequestId(), householdId: selected.id, userId: member.user_id, expectedVersion: selected.version, actorId });
      setTransferAttempted(false); setTransferNeedsRefresh(false); setError(''); setMessage('');
    } catch (nextError) { setError(householdErrorMessage(nextError)); }
  };

  const transfer = () => {
    if (!confirmation || !isAdmin || refreshing) return;
    return manage(async () => {
      setTransferAttempted(true);
      try { await transferHouseholdAdmin(confirmation); }
      catch (nextError) {
        if (typeof nextError === 'object' && nextError !== null && 'code' in nextError &&
          ['PT409', 'PT404', '42501', '22023'].includes(String(nextError.code))) setTransferNeedsRefresh(true);
        throw nextError;
      }
      // A retry receipt may describe an older transfer. Re-read current roles.
      setPendingTransfer(null); setInvite(null); refreshMembers();
      setMessage('관리자 이전 요청이 처리됐어요. 현재 권한을 다시 확인하고 있어요.');
      await load();
    }, 'transfer');
  };

  if (status !== 'ready') return <HouseholdStatus />;

  return <Screen title={mode === 'entry' ? '가족 공간 시작' : '가족'}>
    {households.length === 0 ? <Card><Heading>함께할 가족 공간을 준비해요</Heading><Body>새 가족 공간을 만들거나 관리자가 보낸 초대로 참여해 주세요.</Body></Card> : <Card>
      <Heading>내 가족 공간</Heading>
      <Body>한 번에 한 가족 공간을 사용해요. 함께 관리할 공간을 선택해 주세요.</Body>
      {households.map((household) => <Button key={household.id} label={household.id === selectedId ? `선택됨 · ${household.name}` : household.name} disabled={busy !== null || refreshing} onPress={() => selectHousehold(household)} />)}
      {mode === 'entry' && <Button label="가족 공간으로 계속" disabled={!selected || busy !== null || refreshing} onPress={() => onContinue?.()} />}
    </Card>}
    {mode === 'manage' && (onOpenProfile || onOpenSettings) && <Card>
      <Heading>내 계정</Heading>
      {onOpenProfile && <Button variant="outline" label="내 프로필" onPress={onOpenProfile} />}
      {onOpenSettings && <Button variant="outline" label="계정 설정" onPress={onOpenSettings} />}
    </Card>}
    <Button label={refreshing ? '가족 공간 확인 중…' : '가족 공간 새로고침'} disabled={busy !== null || refreshing || confirmation !== null} onPress={() => { setEditName(null); setInvite(null); refreshMembers(); void load(); }} />
    {selected && mode === 'manage' && <Card>
      <Heading>{selected.name} 관리</Heading>
      <View className="flex-row items-center gap-3">
        <HouseholdCover path={selected.photo_path ?? null} name={selected.name} />
        {!selected.photo_path && <Body>아직 대표 사진이 없어요.</Body>}
      </View>
      {isAdmin && <>
        <Button variant="outline" label="앨범에서 대표 사진 고르기" disabled={managementDisabled} onPress={() => void changeCover(selected.id, 'library')} />
        <Button variant="outline" label="대표 사진 찍기" disabled={managementDisabled} onPress={() => void changeCover(selected.id, 'camera')} />
        {!!selected.photo_path && <Button variant="outline" label="대표 사진 지우기" disabled={managementDisabled} onPress={() => void removeCover(selected.id)} />}
      </>}
      {onOpenActivity && <Button variant="outline" label="가족 활동 보기" onPress={onOpenActivity} />}
      {onOpenBirthdays && <Button variant="outline" label="🎂 가족 생일 보기" accessibilityLabel="가족 생일 보기" onPress={onOpenBirthdays} />}
      <Field label="가족 공간 이름" value={selectedName} onChangeText={(name) => setEditName({ householdId: selected.id, name })} />
      <Button label="이름 저장" disabled={managementDisabled} onPress={() => void manage(async () => {
        const value = selectedName.trim();
        if (value.length < 1 || value.length > 50) { setError('가족 공간 이름은 1~50자로 입력해 주세요.'); return; }
        await renameHousehold(selected.id, value); setEditName(null); setMessage('가족 공간 이름을 바꿨어요.'); await load();
      })} />
      <Heading>{members.length ? `구성원 ${members.length}명` : '구성원'}</Heading>
      {members.length === 0 && <Body>구성원과 권한을 확인하고 있어요.</Body>}
      {members.map((member) => <View key={member.user_id} className="gap-3">
        <View className="flex-row items-center gap-3">
          <MemberFace userId={member.user_id} size={44} label={`${who(member.user_id)} 프로필 사진`} />
          <View className="flex-1">
            <Body>{who(member.user_id)} · {member.role === 'ADMIN' ? '관리자' : '구성원'}{member.user_id === actorId ? ' · 나' : ''}</Body>
            <Body>{`${householdToday(new Date(member.joined_at))} 가입`}</Body>
          </View>
        </View>
        {onOpenMemberActivity && <Button variant="outline" label={member.user_id === actorId ? '내 활동 보기' : `${who(member.user_id)}님 활동 보기`}
          onPress={() => onOpenMemberActivity(member.user_id)} />}
        {isAdmin && member.user_id !== actorId && member.role === 'MEMBER' && <>
          <Button label={`${who(member.user_id)}에게 관리자 이전`} disabled={managementDisabled} onPress={() => prepareTransfer(member)} />
          {removeConfirm?.userId === member.user_id ? <View className="gap-3">
            <Body>{`${who(member.user_id)}님을 이 가족 공간에서 제거할까요? 이 가족 공간의 물건·할 일·알림을 더는 볼 수 없고, 맡고 있던 끝나지 않은 할 일은 담당에서 빠져요. 다시 함께하려면 새 초대가 필요해요.`}</Body>
            <Button variant="danger" label="제거 확인" disabled={managementDisabled} onPress={() => void manage(async () => {
              await removeHouseholdMember(removeConfirm.householdId, removeConfirm.userId, removeConfirm.requestId);
              setRemoving(null); refreshMembers(); setMessage('구성원을 제거했어요.');
            })} />
            <Button variant="outline" label="제거 취소" disabled={busy !== null} onPress={() => setRemoving(null)} />
          </View> : <Button variant="outline" label={`${who(member.user_id)}님 제거`} disabled={managementDisabled}
            onPress={() => { setError(''); setMessage(''); setRemoving({ householdId: selected.id, userId: member.user_id, requestId: createHouseholdRequestId() }); }} />}
        </>}
      </View>)}
      {confirmation && <View className="gap-3">
        <Heading>관리자 권한 이전 확인</Heading>
        <Body>선택한 구성원: {names.get(confirmation.userId) ?? confirmation.userId}</Body>
        <Body>이전하면 나는 일반 구성원이 되고, 선택한 구성원이 가족 관리 권한을 받아요. 내가 발급한 미사용 초대는 취소돼요.</Body>
        {!transferNeedsRefresh && <Button label={busy === 'transfer' ? '이전하는 중…' : transferAttempted ? '같은 요청으로 다시 확인' : '관리자 이전 확정'} disabled={busy !== null || refreshing || !isAdmin} onPress={() => void transfer()} />}
        <Button label="이전 닫고 새로고침" disabled={busy !== null} onPress={() => {
          setPendingTransfer(null); refreshMembers(); void load();
        }} />
      </View>}
      <Button label="초대 발급" disabled={managementDisabled} onPress={() => void manage(async () => {
        setInvite({ ...await issueHouseholdInvite(selected.id), actorId }); setMessage('새 초대를 발급했어요. 링크를 공유하거나 코드를 알려 주세요.');
      })} />
      {childConsentFor === selected.id ? <ChildInviteConsent disabled={managementDisabled} onCancel={() => setChildConsentFor(null)}
        onAgree={() => void manage(async () => {
          setInvite({ ...await issueChildInvite(selected.id), actorId, child: true }); setChildConsentFor(null);
          setMessage('아이 초대를 만들었어요. 아이에게 링크를 공유하거나 코드를 알려 주세요.');
        }, 'manage', guardianErrorMessage)} />
        : <Button variant="outline" label="아이 초대 만들기 (만 14세 미만)" disabled={managementDisabled}
          onPress={() => { setError(''); setMessage(''); setChildConsentFor(selected.id); }} />}
      {currentInvite && <>
        {currentInvite.child && <Body>아이 초대예요. 만 14세 미만이라고 답한 아이만 쓸 수 있고, 쓰면 보호자 동의가 함께 기록돼요.</Body>}
        <Body>초대는 72시간 동안 한 명이 사용할 수 있어요. 새로 발급하면 이전 초대는 사용할 수 없어요.</Body>
        <Body>집모리 앱이 설치된 기기에서 링크를 열어 주세요.</Body>
        <Body>만료: {new Date(currentInvite.expires_at).toLocaleString('ko-KR')}</Body>
        <InviteShareActions key={currentInvite.invite_id} invite={currentInvite} disabled={managementDisabled} />
        <Button label="초대 취소" disabled={managementDisabled} onPress={() => void manage(async () => {
          await revokeHouseholdInvite(selected.id, currentInvite.invite_id); setInvite(null); setMessage('초대를 취소했어요.');
        })} />
      </>}
      {leaveConfirm ? <View className="gap-3">
        <Heading>가족 공간 나가기 확인</Heading>
        <Body>{leaveWords}</Body>
        {!mustTransfer && <Button variant="danger" label={busy === 'manage' ? '나가는 중…' : '나가기'} disabled={busy !== null || refreshing} onPress={() => void leave()} />}
        <Button variant="outline" label="취소" disabled={busy !== null} onPress={() => setLeaving(null)} />
      </View> : <Button variant="outline" label="이 가족 공간에서 나가기" disabled={busy !== null || refreshing || confirmation !== null || members.length === 0}
        onPress={() => { setError(''); setMessage(''); setLeaving({ householdId: selected.id, requestId: createHouseholdRequestId() }); }} />}
    </Card>}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    {!!message && <StatusMessage>{message}</StatusMessage>}
    <Card>
      <Heading>가족 공간 만들기</Heading>
      <Field label="이름" value={name} onChangeText={setName} />
      <Body>대표 사진(선택) · JPG·PNG·WEBP, 10MB까지</Body>
      {newPhoto && <Image source={{ uri: newPhoto.uri }} style={styles.preview} accessibilityLabel="고른 대표 사진" />}
      <Button variant="outline" label={newPhoto ? '앨범에서 다른 사진 고르기' : '앨범에서 사진 고르기'} disabled={!configured || busy !== null || refreshing || confirmation !== null}
        onPress={() => void pickNewPhoto('library')} />
      <Button variant="outline" label="사진 찍기" disabled={!configured || busy !== null || refreshing || confirmation !== null} onPress={() => void pickNewPhoto('camera')} />
      {newPhoto && <Button variant="outline" label="고른 사진 빼기" disabled={busy !== null} onPress={() => setNewPhoto(null)} />}
      <Button label={busy === 'create' ? '만드는 중…' : '가족 공간 만들기'} onPress={() => void create()} disabled={!configured || busy !== null || refreshing || confirmation !== null} />
    </Card>
    <Card><Heading>초대로 참여하기</Heading><Body>관리자가 보낸 초대 링크를 붙여 넣거나 8자리 코드를 입력해 주세요.</Body><Field label="초대 링크 또는 코드" value={token} onChangeText={setToken} /><Button label={busy === 'join' ? '참여하는 중…' : '참여하기'} onPress={() => void join()} disabled={!configured || busy !== null || refreshing || confirmation !== null} /></Card>
  </Screen>;
}

const styles = StyleSheet.create({
  preview: { width: 96, height: 96, borderRadius: 16 },
});
