import { MarkColorPicker } from '@/features/calendar/MarkColorPicker';
import { AccountStackRoute } from '@/features/profile/AccountStackRoute';

// S24-E: the colors of the home calendar's dots, from SET-003. They are mine on this device, whatever the household.
export default function CalendarColorsRoute() {
  return <AccountStackRoute title="달력 점 색">{(session) => <MarkColorPicker key={session.user.id} actorId={session.user.id} />}</AccountStackRoute>;
}
