import { useRouter } from 'expo-router';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { resultPath } from '@/features/search/search';
import { SearchView } from '@/features/search/SearchView';

// COM-003, from the home tab (HOM001_BTN_Search). A result opens its own detail screen.
export default function SearchRoute() {
  const router = useRouter();
  return <HouseholdStackRoute title="검색">{(household) => <SearchView key={household.id} householdId={household.id}
    onOpen={(result) => router.push(resultPath(result))} />}</HouseholdStackRoute>;
}
