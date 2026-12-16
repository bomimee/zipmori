import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { StickerBookView } from '@/features/stickers/StickerBook';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// S21-C, from the hearts card on home: the household's hearts and sticker book.
export default function StickersRoute() {
  const signal = useFocusSignal();
  return <HouseholdStackRoute title="우리집 스티커북">{(household) => <StickerBookView key={household.id} householdId={household.id}
    refreshSignal={signal} />}</HouseholdStackRoute>;
}
