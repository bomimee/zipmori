import { AvatarEditor } from '@/features/avatar/AvatarEditor';
import { useReloadMemberNames } from '@/features/household/MemberNames';
import { AccountStackRoute } from '@/features/profile/AccountStackRoute';

// S21-B: choosing your character, opened from SET-001. Saving refreshes the faces shown in the household in use.
export default function AvatarRoute() {
  const reloadMembers = useReloadMemberNames();
  return <AccountStackRoute title="내 아바타" bare>
    {(session) => <AvatarEditor key={session.user.id} title="내 아바타" userId={session.user.id} onSaved={reloadMembers} />}
  </AccountStackRoute>;
}
