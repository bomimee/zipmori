import { celebrateHearts, type HeartBurst } from './heartBurst';
import { heartRules, type HeartSource } from './stickerCatalog';
import { getStickerBook, type StickerBook } from './stickers';

// S21-C: what finishing a task, a replacement or a renewal added to the family hearts, said right after it.

/** How close to now a sticker's recorded time must be to count as opened by the work just finished. */
const justOpenedMs = 2 * 60 * 1000;

/** 이 after a final consonant, 가 otherwise ('스탠드가', '책장이'). */
const subjectParticle = (word: string) => {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  return code >= 0 && code < 11172 && code % 28 !== 0 ? '이' : '가';
};

/**
 * S21-C: the sentence added after finishing work that earns hearts, from the book read right after it. The command
 * does not say what it earned, so: below the daily limit the hearts surely came (a capped award would have reached the
 * limit); at the limit they may or may not have, and the sentence says only that today's hearts are all in. A sticker
 * whose mark these hearts crossed and whose recorded time is a moment ago is named as just opened.
 */
export function heartNotice(book: StickerBook, source: HeartSource, now = Date.now()) {
  if (book.daily_limit <= 0) return '';
  if (book.today >= book.daily_limit) return `오늘 모을 수 있는 하트 ${book.daily_limit}개를 다 모았어요.`;
  const earned = heartsFor(source);
  const opened = justOpened(book, earned, now);
  const hearts = `가족 하트 +${earned} (오늘 ${book.today}/${book.daily_limit}).`;
  return opened ? `${hearts} 새 스티커 '${opened.name}'${subjectParticle(opened.name)} 열렸어요!` : hearts;
}

const heartsFor = (source: HeartSource) => heartRules.find((rule) => rule.source === source)!.hearts;
const justOpened = (book: StickerBook, earned: number, now: number) => book.stickers.find((sticker) => sticker.unlocked
  && !!sticker.unlocked_at && sticker.hearts_needed > book.hearts - earned && sticker.hearts_needed <= book.hearts
  && Math.abs(now - Date.parse(sticker.unlocked_at)) < justOpenedMs);

/**
 * S22-C: the flying hearts for the same work, only when the hearts surely came (below the daily limit, as the notice
 * says); null otherwise.
 */
export function heartBurst(book: StickerBook, source: HeartSource, now = Date.now()): HeartBurst | null {
  if (book.daily_limit <= 0 || book.today >= book.daily_limit) return null;
  const earned = heartsFor(source);
  const opened = justOpened(book, earned, now);
  return opened ? { earned, total: book.hearts, sticker: opened.id } : { earned, total: book.hearts };
}

/**
 * After work that earns hearts: reads the book and adds the notice to the message the screen shows, unless the message
 * has changed meanwhile. A book that cannot be read adds nothing; the work itself is done either way.
 */
export function addHeartNotice(
  householdId: string, message: string, source: HeartSource, setMessage: (update: (current: string) => string) => void,
) {
  // Never throws into the command that called it: any failure on the way reads as no notice.
  void Promise.resolve().then(() => getStickerBook(householdId)).then((book) => {
    const burst = heartBurst(book, source);
    if (burst) celebrateHearts(burst);
    return heartNotice(book, source);
  }).catch(() => '')
    .then((notice) => { if (notice) setMessage((current) => (current === message ? `${message} ${notice}` : current)); });
}
