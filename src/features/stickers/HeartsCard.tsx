import { useLoaded } from '@/shared/data';
import { Body, Button, Card, Heading } from '@/shared/ui/components';
import { fetchStickerBook, HeartProgress } from './StickerBook';
import { stickerErrorMessage } from './stickers';

/**
 * S21-C on home: the household's hearts and the next sticker. Like the unread badge it is a hint: while it loads or
 * when it cannot (for example before the server has the feature), it explains hearts instead, and the sticker book
 * still opens and shows the error there.
 */
export function HeartsCard({ householdId, refreshSignal = 0, onOpen }: { householdId: string; refreshSignal?: number; onOpen: () => void }) {
  const state = useLoaded(fetchStickerBook, { householdId }, stickerErrorMessage, refreshSignal);
  const book = state.status === 'ready' ? state.value : null;
  return <Card>
    <Heading>함께 모은 하트</Heading>
    {book ? <>
      <Body>{`하트 ${book.hearts}개 · 오늘 ${book.today}개`}</Body>
      <HeartProgress book={book} />
    </> : <Body>할 일을 마치면 가족 하트가 쌓이고, 하트가 모이면 스티커가 열려요.</Body>}
    <Button variant="outline" label="스티커북 보기" onPress={onOpen} />
  </Card>;
}
