import { photoErrorMessage, readCheckedPhoto, type PickedPhoto } from '@/features/photos/photos';
import type { BoughtItem, ShoppingItem, ShoppingList } from '@/features/shopping/shopping';
import { supabase } from '@/lib/supabase';
import { addDays, householdToday, isCalendarDate } from '@/shared/dates';
import { commonErrorMessage, errorText } from '@/shared/errors';
import { fridgePlaces } from './fridge';
import { foodName, type PutPlace } from './foodGuide';

/*
 * S24-J-B: what was bought, read from a photo of the receipt by Claude (the `receipt-reader` function; docs/FRIDGE_DB.md).
 * What it read only fills the list on the screen: the person checks it, and nothing is kept before they put it in.
 */

/** How many photos an account reads a day, as the server counts them. */
export const receiptsADay = 10;
/** What the function takes: 7.5 MB, and no side longer than 8000 pixels. */
const maxReceiptBytes = 7_500_000;
const maxReceiptPixels = 8000;
/** Smaller than other photos, as only the letters matter. */
export const receiptQuality = 0.6;
/** The function answers within 150 seconds or not at all; a phone without a connection would wait for ever. */
const patienceMs = 160_000;
/** A receipt older than this has a date that was read wrong, or food whose recommended days are long over. */
const oldestDays = 30;

export type ReceiptRead = {
  items: { title: string; hint: PutPlace | null }[];
  /** The date on the receipt; null when it was not there. */
  boughtOn: string | null;
  /** Lines that were seen but not read. */
  unread: number;
};
/** A line read from a receipt, as it stays on the screen. `done`: it is in the fridge, or was found to be. */
export type ReceiptLine = { id: string; title: string; hint: PutPlace | null; boughtOn: string; done: boolean };
/** All that the photos so far gave. Of the last one: how many were on an earlier photo already, and whether it had none at all. */
export type Receipt = { lines: ReceiptLine[]; photos: number; unread: number; repeated: number; empty: boolean };
export const noReceipt: Receipt = { lines: [], photos: 0, unread: 0, repeated: 0, empty: false };

const record = (value: unknown) => (value ?? {}) as Record<string, unknown>;
const whole = (value: unknown) => (typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0);
const hints: readonly unknown[] = [...fridgePlaces.map(({ value }) => value), 'NONE'];

/** The function's answer as the app uses it: "우유" bought twice is "우유 2개". */
export function parseReceiptRead(value: unknown): ReceiptRead {
  const { items, bought_on: boughtOn, unread } = record(value);
  return {
    items: (Array.isArray(items) ? items.map(record) : []).flatMap(({ name, count, place }) => {
      const title = typeof name === 'string' ? name.trim() : '';
      return title ? [{ title: whole(count) > 1 ? `${title} ${whole(count)}개` : title, hint: hints.includes(place) ? place as PutPlace : null }] : [];
    }),
    boughtOn: typeof boughtOn === 'string' && isCalendarDate(boughtOn) ? boughtOn : null,
    unread: whole(unread),
  };
}

const failure = (message: string, code = '') => Object.assign(new Error(message), { code });
/** What the function, or the server in front of it, refused, named like the errors of the other commands. */
async function refusalOf(error: unknown): Promise<Error> {
  const { name, context } = record(error);
  // It never got there, or no answer came back.
  if (name === 'FunctionsFetchError') return failure('Network request failed');
  const { status } = record(context);
  const said = await Promise.resolve().then(() => (context as Response).json()).then((body) => record(body).error, () => undefined);
  if (status === 401) return failure('UNAUTHENTICATED', '28000');
  // Not deployed yet, or without its key or migration 49.
  if (status === 404 || status === 503) return failure('NOT_READY', 'PGRST202');
  return failure(typeof said === 'string' ? said : 'RECEIPT_UNAVAILABLE');
}

/** Sends one photo to be read. It counts as one of the day's, unless it could not be read for a reason of ours. */
export async function readReceipt(householdId: string, photo: PickedPhoto): Promise<ReceiptRead> {
  if (!supabase) throw new Error('Supabase is not configured');
  if (Math.max(photo.width ?? 0, photo.height ?? 0) > maxReceiptPixels) throw failure('RECEIPT_TOO_LONG');
  const { body } = await readCheckedPhoto(photo);
  if (body.byteLength > maxReceiptBytes) throw failure('RECEIPT_TOO_LONG');
  const { data, error } = await supabase.functions.invoke('receipt-reader', { body, headers: { 'x-household-id': householdId }, timeout: patienceMs });
  if (error) throw await refusalOf(error);
  return parseReceiptRead(data);
}

export function receiptErrorMessage(error: unknown): string {
  const common = commonErrorMessage(error);
  if (common) return common;
  const message = errorText(error);
  if (message === 'RECEIPT_LIMIT') return `영수증은 하루에 ${receiptsADay}장까지 읽을 수 있어요. 내일 다시 쓸 수 있어요.`;
  if (message === 'RECEIPT_BUSY') return '오늘은 영수증 읽기를 많이 써서 더 읽을 수 없어요. 내일 다시 시도해 주세요.';
  if (message === 'RECEIPT_AGE') return receiptAgeMessage;
  if (message === 'RECEIPT_TOO_LONG' || message === 'PHOTO_TOO_LARGE') return '사진이 너무 크거나 길어요. 잘라서 나누어 골라 주세요.';
  if (message === 'RECEIPT_UNREADABLE') return '영수증을 읽지 못했어요. 글자가 크고 또렷하게 나오게 다시 찍어 주세요.';
  if (message === 'NOT_MEMBER') return '이 가족 공간의 구성원만 쓸 수 있어요. 가족 정보를 새로 확인해 주세요.';
  if (message === 'PHOTO_TYPE' || message === 'PHOTO_UNREADABLE') return photoErrorMessage(error);
  return '지금은 영수증을 읽을 수 없어요. 잠시 후 다시 시도해 주세요.';
}
export const receiptAgeMessage = '영수증 읽기는 만 14세 이상만 쓸 수 있어요.';

/**
 * One more photo's lines after those of the photos before it. A long receipt is taken in parts that overlap, so a name
 * that an earlier photo had is left out. The day is the receipt's when it can be right, or today.
 */
export function withRead(receipt: Receipt, read: ReceiptRead, today: string): Receipt {
  const known = new Set(receipt.lines.map((line) => foodName(line.title)));
  const fresh = read.items.filter((item) => !known.has(foodName(item.title)));
  const boughtOn = read.boughtOn && read.boughtOn <= today && read.boughtOn >= addDays(today, -oldestDays) ? read.boughtOn : today;
  return {
    lines: [...receipt.lines, ...fresh.map((item, index) => ({ ...item, id: `receipt-${receipt.lines.length + index}`, boughtOn, done: false }))],
    photos: receipt.photos + 1, unread: receipt.unread + read.unread, repeated: read.items.length - fresh.length, empty: !read.items.length,
  };
}
export const withDone = (receipt: Receipt, ids: ReadonlySet<string>): Receipt =>
  ({ ...receipt, lines: receipt.lines.map((line) => (ids.has(line.id) ? { ...line, done: true } : line)) });

/** The line of the shopping list that a receipt line is: bought (put away or not yet), or still waiting to be bought. */
export type Match = { kind: 'BOUGHT'; line: BoughtItem } | { kind: 'WAITING'; line: ShoppingItem };
const joined = (title: string) => foodName(title).replace(/ /g, '');
const lastWord = (title: string) => foodName(title).split(' ').at(-1)!;
/** One name ends with the other, as "서울우유" and "우유": the last part of a Korean name says what it is. */
const isNear = (one: string, other: string) => {
  const [short, long] = [lastWord(one), lastWord(other)].sort((a, b) => a.length - b.length);
  return short.length > 1 && long.endsWith(short);
};
/**
 * Which lines of the list the receipt's are, each once, so that nothing is put in twice. The same name first: bought and
 * not put away, then put away since the day of the receipt, then waiting. What is left may be a bought line whose name
 * is only near. A waiting line is matched by the same name alone, as it is marked as bought by that.
 */
export function matchReceipt(lines: readonly ReceiptLine[], list: ShoppingList): ReadonlyMap<string, Match> {
  const matches = new Map<string, Match>();
  const used = new Set<string>();
  // A consumable's part is not food: the server says nothing of it.
  const written = list.bought.filter((line) => line.stored !== undefined);
  const pass = (find: (line: ReceiptLine) => Match | undefined) => {
    for (const line of lines) {
      if (line.done || matches.has(line.id)) continue;
      const match = find(line);
      if (!match) continue;
      matches.set(line.id, match);
      used.add(match.line.id);
    }
  };
  const bought = (test: (line: ReceiptLine, entry: BoughtItem) => boolean) => pass((line) => {
    const entry = written.find((candidate) => !used.has(candidate.id) && test(line, candidate));
    return entry && { kind: 'BOUGHT', line: entry };
  });
  const isSame = (line: ReceiptLine, entry: { title: string }) => joined(line.title) === joined(entry.title);
  bought((line, entry) => !entry.stored && isSame(line, entry));
  bought((line, entry) => !!entry.stored && isSame(line, entry) && householdToday(new Date(entry.bought_at)) >= line.boughtOn);
  pass((line) => {
    const entry = list.items.find((candidate) => !used.has(candidate.id) && isSame(line, candidate));
    return entry && { kind: 'WAITING', line: entry };
  });
  bought((line, entry) => !entry.stored && isNear(line.title, entry.title));
  return matches;
}
