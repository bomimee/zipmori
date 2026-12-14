import { useRouter } from 'expo-router';
import { AccountStackRoute } from '@/features/profile/AccountStackRoute';
import { DeleteAccountView } from '@/features/profile/DeleteAccountView';

// SET003_BTN_Withdraw (S18-D). After the request every device signs out; AccountStackRoute then opens the sign-in.
export default function DeleteAccountRoute() {
  const router = useRouter();
  return <AccountStackRoute title="탈퇴">{(session) =>
    <DeleteAccountView session={session} onHousehold={() => router.dismissTo('/family')} />}</AccountStackRoute>;
}
