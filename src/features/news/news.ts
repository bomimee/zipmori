import { stickerName } from '@/features/stickers/room';
import { stickerCatalog, type StickerId } from '@/features/stickers/stickerCatalog';
import { supabase } from '@/lib/supabase';
import { addDays, householdToday, weekStart } from '@/shared/dates';
import { commonErrorMessage, errorCode } from '@/shared/errors';

/** A task done more than once in the week and how many times, for the whole household. */
export type TopTask = { title: string; count: number };
/**
 * S23-J: one week of the household, Monday to Sunday, told as one family: nobody is named and nothing is counted per
 * person. Only what all of the household may read is counted, so every member sees the same numbers.
 */
export type FamilyWeek = {
  /** The Monday and the Sunday of the week, household days. */
  from: string; to: string;
  tasks_done: number;
  /** The tasks done most often, the most first, three at most. */
  top_tasks: TopTask[];
  replaced: number; renewed: number; bought: number; items_added: number;
  /** Thanks sent for tasks of the household. */
  thanks: number;
  /** The wishes that came true, in the order they did. */
  wishes: string[];
  /** The stickers that unlocked, in the order they did. */
  stickers: StickerId[];
};
/** This week so far and the week before it; `today` is the household's day. */
export type FamilyNews = { today: string; thisWeek: FamilyWeek; lastWeek: FamilyWeek };

/** The kinds of work a week counts, in the order they are told. Thanks, wishes and stickers are told apart from them. */
export const workKinds = [
  { key: 'tasks_done', emoji: '✅', say: (count: number) => `할 일 ${count}개를 끝냈어요` },
  { key: 'replaced', emoji: '🧻', say: (count: number) => `소모품 ${count}개를 교체했어요` },
  { key: 'renewed', emoji: '⏰', say: (count: number) => `만료일 ${count}개를 갱신했어요` },
  { key: 'bought', emoji: '🛒', say: (count: number) => `살 것 ${count}개를 샀어요` },
  { key: 'items_added', emoji: '📦', say: (count: number) => `물건 ${count}개를 등록했어요` },
] as const satisfies readonly { key: keyof FamilyWeek; emoji: string; say: (count: number) => string }[];

const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0);
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const record = (value: unknown) => (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
const list = (value: unknown) => (Array.isArray(value) ? value : []);
const day = (value: unknown) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) ? value : '');
const knownSticker = (id: unknown): id is StickerId => stickerCatalog.some((sticker) => sticker.id === id);

/** One week as the app uses it; days the server did not give are counted from `monday`. */
function parseWeek(value: unknown, monday: string): FamilyWeek {
  const week = record(value);
  const from = day(week.from) || monday;
  return {
    from, to: day(week.to) || addDays(from, 6),
    tasks_done: count(week.tasks_done),
    top_tasks: list(week.top_tasks).flatMap((entry): TopTask[] => {
      const row = record(entry);
      return text(row.title) && count(row.count) > 0 ? [{ title: text(row.title), count: count(row.count) }] : [];
    }).slice(0, 3),
    replaced: count(week.replaced), renewed: count(week.renewed), bought: count(week.bought), items_added: count(week.items_added),
    thanks: count(week.thanks),
    wishes: list(week.wishes).map(text).filter(Boolean),
    // A sticker this app version does not know is left out: it has no picture or name to show.
    stickers: list(week.stickers).filter(knownSticker),
  };
}

/** The server's news as the app uses it: what is missing or malformed counts as nothing done. */
export function parseFamilyNews(value: unknown, now = new Date()): FamilyNews {
  const news = record(value);
  const today = day(news.today) || householdToday(now);
  const monday = weekStart(today);
  const [thisWeek, lastWeek] = list(news.weeks);
  return { today, thisWeek: parseWeek(thisWeek, monday), lastWeek: parseWeek(lastWeek, addDays(monday, -7)) };
}

/** "12월 21일 ~ 12월 27일". */
export const weekRange = (week: Pick<FamilyWeek, 'from' | 'to'>) => {
  const label = (value: string) => `${Number(value.slice(5, 7))}월 ${Number(value.slice(8, 10))}일`;
  return `${label(week.from)} ~ ${label(week.to)}`;
};
/** Every piece of work of the week: tasks finished, consumables replaced, deadlines renewed, things bought and added. */
export const weekWork = (week: FamilyWeek) => workKinds.reduce((sum, kind) => sum + week[kind.key], 0);
/** Anything to tell about the week. */
export const weekHasNews = (week: FamilyWeek) => weekWork(week) > 0 || week.thanks > 0 || week.wishes.length > 0 || week.stickers.length > 0;
/** The lines of the work done, each kind with an emoji; a kind with nothing done is left out. */
export const workLines = (week: FamilyWeek) =>
  workKinds.filter((kind) => week[kind.key] > 0).map((kind) => ({ key: kind.key, emoji: kind.emoji, text: kind.say(week[kind.key]) }));
/** The tasks done more than once: "설거지 3번 · 빨래 2번". A task done once is not "often", so it is left out. */
export const oftenDone = (week: FamilyWeek) => week.top_tasks.filter((task) => task.count > 1).map((task) => `${task.title} ${task.count}번`).join(' · ');
/** "액자, 스탠드". */
export const stickerNames = (week: FamilyWeek) => week.stickers.map(stickerName).join(', ');

/** What the week comes to in a few words, e.g. "함께 한 일 12개 · 고마워요 3번"; '' for a week with nothing to tell. */
export function weekSummary(week: FamilyWeek) {
  return [
    weekWork(week) > 0 && `함께 한 일 ${weekWork(week)}개`,
    week.thanks > 0 && `고마워요 ${week.thanks}번`,
    week.wishes.length > 0 && `소원 ${week.wishes.length}개 이룸`,
    week.stickers.length > 0 && `새 스티커 ${week.stickers.length}개`,
  ].filter(Boolean).slice(0, 2).join(' · ');
}

/** The second line of the home row: this week, or last week while this one has nothing yet (a Monday morning). */
export function newsRowDetail(news: FamilyNews) {
  if (weekHasNews(news.thisWeek)) return `이번 주 ${weekSummary(news.thisWeek)}`;
  if (weekHasNews(news.lastWeek)) return `지난주 ${weekSummary(news.lastWeek)}`;
  return '한 주 동안 가족이 함께 한 일을 모아 보여요';
}

export function newsErrorMessage(error: unknown): string {
  const common = commonErrorMessage(error);
  if (common) return common;
  if (errorCode(error) === '42501') return '이 가족 공간의 소식을 볼 권한이 없어요. 가족 정보를 새로 확인해 주세요.';
  return '가족 소식을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.';
}

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

export async function getFamilyNews(householdId: string): Promise<FamilyNews> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('get_family_news', { p_household_id: householdId });
  if (error) throw error;
  return parseFamilyNews(data);
}
