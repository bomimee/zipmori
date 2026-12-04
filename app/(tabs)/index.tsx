import { HomeScreen } from '@/features/home/HomeScreen';
import { useHousehold } from '@/features/household/HouseholdProvider';

export default function Home() {
  const { selected } = useHousehold();
  return <HomeScreen householdName={selected?.name} />;
}
