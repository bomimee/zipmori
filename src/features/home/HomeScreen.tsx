import { useState } from 'react';
import { useRouter } from 'expo-router';
import { useAuth } from '@/features/auth/AuthProvider';
import { CalendarSchedule } from '@/features/calendar/CalendarSchedule';
import { useHousehold } from '@/features/household/HouseholdProvider';
import { useFocusSignal } from '@/navigation/useFocusSignal';
import { Body, Card, Heading, Screen } from '@/shared/ui/components';
import { HomeDashboard } from './HomeDashboard';
import { HomeProfile } from './HomeProfile';
import { HouseholdSheet } from './HouseholdSheet';

/** Home tab (HOM-001, with CAL-001 on it since S24-A). The tab layout already requires a selected household; everything refreshes whenever the tab is shown. */
export function HomeScreen() {
  const router = useRouter();
  const signal = useFocusSignal();
  const { session } = useAuth();
  const { selected, households, refreshing, select } = useHousehold();
  const [switching, setSwitching] = useState(false);
  const me = session?.user.id;
  return <Screen title="집모리" trailing={selected && me
    ? <HomeProfile householdName={selected.name} me={me} onPress={() => router.push('/settings/profile')}
      onSwitch={households.length > 1 ? () => setSwitching(true) : undefined} /> : undefined}>
    {selected && switching && <HouseholdSheet households={households} selectedId={selected.id} disabled={refreshing} onClose={() => setSwitching(false)}
      onSelect={(householdId) => { select(householdId); setSwitching(false); }}
      onManage={() => { setSwitching(false); router.push('/family'); }} />}
    {selected ? <HomeDashboard key={selected.id} householdId={selected.id} refreshSignal={signal}
      schedule={<CalendarSchedule householdId={selected.id} refreshSignal={signal} />}
      onOpenTask={(occurrenceId) => router.push(`/tasks/${occurrenceId}`)}
      onOpenUpcoming={(entry) => router.push(entry.kind === 'CONSUMABLE' ? `/consumables/${entry.consumable.consumable_id}`
        : `/deadlines/${entry.deadline.deadline_id}${entry.deadline.category === 'BIRTHDAY' ? '?category=BIRTHDAY' : ''}`)}
      onAddTask={() => router.push('/tasks/new')} onAddItem={() => router.push('/items/new')} onAddDeadline={() => router.push('/deadlines/new')}
      onSearch={() => router.push('/search')} onNotifications={() => router.push('/notifications')}
      onOpenStickers={() => router.push('/stickers')} onOpenRoom={() => router.push('/room')}
      onOpenWish={() => router.push('/wish')} onOpenShopping={() => router.push('/shopping')}
      onOpenFridge={() => router.push('/shopping?view=fridge')}
      onOpenNews={() => router.push('/news')} />
      : <Card>
        <Heading>함께 관리할 가족 공간</Heading>
        <Body>가족 탭에서 공간을 선택하고 함께할 가족을 초대할 수 있어요.</Body>
      </Card>}
  </Screen>;
}
