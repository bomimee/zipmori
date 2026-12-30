import { photoErrorMessage, readCheckedPhoto, type PickedPhoto } from '@/features/photos/photos';
import type { BoughtItem, ShoppingItem, ShoppingList, ShoppingSupply } from '@/features/shopping/shopping';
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

/**
 * The line of the shopping list that a receipt line is: bought (put away or not yet), still waiting to be bought, or the
 * part of a consumable whose replacement is near (S24-L). `sure`: the names say so; otherwise they are only alike, and it
 * is for the person to say.
 */
export type Match = { kind: 'BOUGHT'; line: BoughtItem; sure: true } | { kind: 'WAITING'; line: ShoppingItem; sure: boolean } | { kind: 'SUPPLY'; line: ShoppingSupply; sure: boolean };
/** Still to be marked as bought. */
export type Mark = Exclude<Match, { kind: 'BOUGHT' }>;
/** What tells the line apart on the list. A waiting line keeps it when it is bought. */
export const lineId = (match: Match) => (match.kind === 'SUPPLY' ? match.line.consumable_id : match.line.id);

/** Two words for one thing, of which a list says one and a receipt often the other. */
const sameThing: readonly (readonly [RegExp, string])[] = [[/달걀$/, '계란'], [/화장지$/, '휴지'], [/키친타올$/, '키친타월'], [/^쇠고기/, '소고기'], [/^물$/, '생수']];
const wordsIn = (title: string) => foodName(title).split(' ').map((word) => sameThing.reduce((said, [one, other]) => said.replace(one, other), word));
const joined = (title: string) => wordsIn(title).join('');
const lastWord = (title: string) => wordsIn(title).at(-1)!;
/** The last part of a Korean name says what it is, as in "서울우유" and "우유". One letter says too little (양파, 파), but for bread. */
const endsWith = (long: string, short: string) => long === short || ((short.length > 1 || short === '빵') && long.endsWith(short));
/** One name ends with the other, whichever says more. */
const isNear = (one: string, other: string) => endsWith(lastWord(one), lastWord(other)) || endsWith(lastWord(other), lastWord(one));
/** What was read says all that was written, and maybe more: "서울우유" for "우유", but not "공기청정기 필터" for "정수기 필터". */
const isKindOf = (read: string, written: string) => endsWith(lastWord(read), lastWord(written)) && wordsIn(written).every((word) => joined(read).includes(word));

/**
 * Which lines of the list the receipt's are, each once, so that nothing is put in or marked twice. The same name first:
 * bought and not put away, then put away since the day of the receipt, then waiting, then a consumable's part. What is
 * left may be a line whose name is near: a bought one, then one still to buy that the receipt names more closely, and at
 * last one that is only alike.
 */
export function matchReceipt(lines: readonly ReceiptLine[], list: ShoppingList): ReadonlyMap<string, Match> {
  const matches = new Map<string, Match>();
  const used = new Set<string>();
  // A consumable's part is not food: the server says nothing of it.
  const written = list.bought.filter((line) => line.stored !== undefined);
  const toBuy: readonly Mark[] = [...list.items.map((line) => ({ kind: 'WAITING' as const, line, sure: true })), ...list.supplies.map((line) => ({ kind: 'SUPPLY' as const, line, sure: true }))];
  const pass = (find: (line: ReceiptLine) => Match | undefined) => {
    for (const line of lines) {
      if (line.done || matches.has(line.id)) continue;
      const match = find(line);
      if (!match) continue;
      matches.set(line.id, match);
      used.add(lineId(match));
    }
  };
  const bought = (test: (line: ReceiptLine, entry: BoughtItem) => boolean) => pass((line) => {
    const entry = written.find((candidate) => !used.has(candidate.id) && test(line, candidate));
    return entry && { kind: 'BOUGHT', line: entry, sure: true };
  });
  const waiting = (test: (read: string, written: string) => boolean, sure: boolean) => pass((line) => {
    const mark = toBuy.find((candidate) => !used.has(lineId(candidate)) && test(line.title, candidate.line.title));
    return mark && { ...mark, sure };
  });
  const isSame = (one: string, other: string) => joined(one) === joined(other);
  bought((line, entry) => !entry.stored && isSame(line.title, entry.title));
  bought((line, entry) => !!entry.stored && isSame(line.title, entry.title) && householdToday(new Date(entry.bought_at)) >= line.boughtOn);
  waiting(isSame, true);
  bought((line, entry) => !entry.stored && isNear(line.title, entry.title));
  waiting(isKindOf, true);
  waiting(isNear, false);
  return matches;
}
