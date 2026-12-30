import { checkTitle, type ShoppingList } from '@/features/shopping/shopping';
import { householdToday } from '@/shared/dates';
import { keepsFor, suggestDay, type PutPlace, type Suggestion } from './foodGuide';
import { wrongUseBy, type FridgePlace } from './fridge';
import { placeFor, type PutPlaces } from './putPlaces';
import type { Match, ReceiptLine } from './receipt';

/** What the person changed on a row; the rest is as its name says, also a date that was not given or taken out (''). */
export type Change = { title?: string; place?: PutPlace; useBy?: string };
/** One thing to put away (S24-J): a bought line of the shopping list, or what only the receipt says (S24-J-B). */
export type PutRow = {
  id: string; title: string; place: PutPlace | null; useBy: string; suggestion: Suggestion | null;
  /** The day it was bought, or null when the person said that nobody knows. */
  boughtOn: string | null;
  /** A vegetable or fruit that goes where it keeps for a known time: its recommended date is counted from that day. */
  keeps: boolean;
  /** The line of the shopping list it is, if any. */
  shoppingItemId: string | null;
  /** That line still waits to be bought. */
  waiting: boolean;
  /** The receipt's line it stands for, if any. */
  receiptId: string | null;
  /** The name is one that was read, and may be wrong. */
  read: boolean;
};
const placeOrder: readonly (PutPlace | null)[] = [null, 'FRIDGE', 'FREEZER', 'PANTRY', 'NONE'];

/**
 * The rows, by the place each had when the screen was shown, so that a row stays where it is while it is changed. The
 * place is where this person put it before, or as its name says, or as the receipt's reader thinks. Each was bought on the
 * day the list or the receipt says, unless the person said another for all of them (`boughtOn`).
 */
export function putRows({ list, lines, matches, changes, kept, boughtOn }: {
  list: ShoppingList; lines: readonly ReceiptLine[]; matches: ReadonlyMap<string, Match>; changes: Readonly<Record<string, Change>>; kept: PutPlaces;
  boughtOn: string | null | undefined;
}): PutRow[] {
  const readAs = new Map([...matches].flatMap(([id, match]) => (match.kind === 'BOUGHT' ? [[match.line.id, lines.find((line) => line.id === id)!] as const] : [])));
  const row = (part: Pick<PutRow, 'id' | 'shoppingItemId' | 'waiting' | 'read'>, title: string, recorded: string, line: ReceiptLine | undefined) => {
    // What was changed on the receipt's line stays when that line is found on the list.
    const change = changes[part.id] ?? (line && changes[line.id]);
    const known = placeFor(title, kept) ?? line?.hint ?? null;
    const place = change?.place ?? known;
    const named = part.read ? change?.title ?? title : title;
    const day = boughtOn === undefined ? recorded : boughtOn;
    const goes = place && place !== 'NONE' ? place : null;
    const suggestion = goes && suggestDay(named, goes, day);
    return { known, value: { ...part, title: named, place, suggestion, boughtOn: day, keeps: goes !== null && keepsFor(named, goes) !== null, useBy: change?.useBy ?? suggestion?.day ?? '', receiptId: line?.id ?? null } };
  };
  return [
    ...list.bought.filter((line) => line.stored === false).map((line) =>
      row({ id: line.id, shoppingItemId: line.id, waiting: false, read: false }, line.title, householdToday(new Date(line.bought_at)), readAs.get(line.id))),
    ...lines.filter((line) => !line.done && matches.get(line.id)?.kind !== 'BOUGHT').map((line) => {
      const waiting = matches.get(line.id);
      return row({ id: line.id, shoppingItemId: waiting?.line.id ?? null, waiting: !!waiting, read: true }, line.title, line.boughtOn, line);
    }),
  ].sort((one, other) => placeOrder.indexOf(one.known) - placeOrder.indexOf(other.known)).map(({ value }) => value);
}

export const isSuggested = ({ useBy, suggestion }: PutRow) => !!useBy && useBy === suggestion?.day;
export const goesIn = (row: PutRow): row is PutRow & { place: FridgePlace } => row.place !== null && row.place !== 'NONE';
/** What keeps a row from being put in, by the field it is in. */
export function wrongIn(row: PutRow): { title?: string; useBy?: string } | null {
  const title = row.read ? checkTitle(row.title, '이름').error : undefined;
  const useBy = wrongUseBy(row.useBy);
  return title || useBy ? { title, useBy } : null;
}
