import { memberLabel } from '@/features/household/members';
import { addMonths, dDay, daysBetween, formatDay, isCalendarDate } from '@/shared/dates';
import { commonErrorMessage, errorCode, errorText } from '@/shared/errors';
import { describeReminders } from '@/shared/reminders';
import {
  deadlineStatusText, maxDeadlineReminders, maxSelectedMembers, type Deadline, type DeadlineDraft, type Visibility,
} from './deadlines';

// S23-F: a family birthday. It is stored as a deadline of the category BIRTHDAY and read under the deadline's own
// visibility (P-05, D-11): a member's birthday is kept from that member, so the others can prepare without being
// seen; the birthday of someone outside the household is everyone's. The server reminds everyone who reads it except
// its person, never names it in a push, and moves a yearly one to its next year by itself.

/** `who` for someone who is not a member of this household (a grandparent, a friend). */
export const outsideHousehold = 'OUTSIDE';
export type BirthdayDraft = {
  /** A member's id, `outsideHousehold`, or null while not chosen. */
  who: string | null; name: string; day: string;
  /** The same day every year. Off for a day that changes each year (a lunar birthday), which is set by hand. */
  yearly: boolean; reminders: number[]; memo: string;
};
export type BirthdayFieldErrors = Partial<Record<'who' | 'name' | 'day' | 'reminders' | 'memo', string>>;
/** A week before, to prepare, and on the day. */
export const defaultBirthdayReminders = [0, 7];
export const newBirthdayDraft = (): BirthdayDraft => ({
  who: null, name: '', day: '', yearly: true, reminders: [...defaultBirthdayReminders], memo: '',
});
export const draftOfBirthday = (deadline: Deadline): BirthdayDraft => ({
  who: deadline.target_member_id ?? outsideHousehold, name: deadline.title, day: deadline.expires_on,
  yearly: deadline.repeat_value !== null, reminders: [...deadline.reminders], memo: deadline.description ?? '',
});
/** The name offered once a member is chosen; it is replaced only while nobody typed over it. */
export const birthdayTitle = (name: string) => `${name} 생일`;
/** What the family may want to prepare: each opens a prep task with this name. */
export const birthdayPrepIdeas = [
  { emoji: '🎁', title: '선물 준비' }, { emoji: '🎂', title: '케이크 예약' }, { emoji: '🍲', title: '미역국 끓이기' }, { emoji: '💌', title: '편지 쓰기' },
] as const;

/**
 * When a yearly birthday comes next: the month and day of `day` on or after `today`, whatever year was entered
 * (a birth date works). 29 February falls on the 28th in a year without it, as on the server.
 */
export function comingBirthday(day: string, today: string) {
  const years = Number(today.slice(0, 4)) - Number(day.slice(0, 4));
  const thisYear = addMonths(day, 12 * years);
  return thisYear >= today ? thisYear : addMonths(day, 12 * (years + 1));
}
/** The date that is saved: a yearly birthday's next coming day, otherwise the day as entered. */
export function birthdayDay(draft: Pick<BirthdayDraft, 'day' | 'yearly'>, today: string) {
  const day = draft.day.trim();
  return draft.yearly && isCalendarDate(day) ? comingBirthday(day, today) : day;
}

/**
 * Who reads a birthday besides the one registering it. A member's: every other active member, never the member
 * (alone when nobody else is there). Anyone else's, a member who has left included: the whole household.
 */
export function birthdayAccess(who: string | null, ownerId: string | null, activeMembers: readonly string[]):
{ target: string | null; visibility: Visibility; members: string[] } {
  if (!who || who === outsideHousehold || !activeMembers.includes(who)) return { target: null, visibility: 'HOUSEHOLD', members: [] };
  const members = activeMembers.filter((id) => id !== ownerId && id !== who);
  return { target: who, visibility: members.length ? 'SELECTED' : 'PRIVATE', members };
}

type Saving = {
  ownerId: string | null; activeMembers: readonly string[]; today: string;
  /** Edit mode by someone who is not its owner: who it is about and who reads it stay as stored (D-11). */
  fixed?: Pick<Deadline, 'target_member_id' | 'visibility' | 'members'>;
};
/** The deadline a birthday is saved as: no assignee (everyone who reads it is reminded), a year's period when yearly. */
export function deadlineOfBirthday(draft: BirthdayDraft, { ownerId, activeMembers, today, fixed }: Saving): DeadlineDraft {
  const access = fixed
    ? { target: fixed.target_member_id && activeMembers.includes(fixed.target_member_id) ? fixed.target_member_id : null,
      visibility: fixed.visibility, members: [...fixed.members] }
    : birthdayAccess(draft.who, ownerId, activeMembers);
  return {
    category: 'BIRTHDAY', title: draft.name, expiresOn: birthdayDay(draft, today), target: access.target, assignee: null,
    repeatEnabled: draft.yearly, repeatValue: '1', repeatUnit: 'YEAR', reminders: [...draft.reminders], description: draft.memo,
    visibility: access.visibility, members: access.members,
  };
}

/** The form's checks before the server's. `storedDay`: a past day already saved may stay while other fields change. */
export function validateBirthdayDraft(draft: BirthdayDraft, { ownerId, activeMembers, today, fixed, storedDay }: Saving & { storedDay?: string }) {
  const errors: BirthdayFieldErrors = {};
  if (!fixed) {
    if (!draft.who) errors.who = '누구의 생일인지 골라 주세요.';
    else if (draft.who === ownerId) errors.who = '내 생일은 다른 가족이 등록해 주세요. 그래야 준비하는 모습이 나에게 보이지 않아요.';
    else if (birthdayAccess(draft.who, ownerId, activeMembers).members.length > maxSelectedMembers) {
      errors.who = `함께 볼 가족이 ${maxSelectedMembers}명을 넘어 이 생일을 등록할 수 없어요.`;
    }
  }
  const name = draft.name.trim();
  if (!name || name.length > 100) errors.name = '생일 이름은 1~100자로 입력해 주세요.';
  const day = draft.day.trim();
  if (!isCalendarDate(day)) errors.day = '생일 날짜를 2027-05-03 형식으로 입력해 주세요.';
  else if (!draft.yearly && day < today && day !== storedDay) errors.day = '지난 날짜예요. 다가오는 생일 날짜를 입력해 주세요.';
  if (new Set(draft.reminders).size > maxDeadlineReminders) errors.reminders = `알림 시점은 ${maxDeadlineReminders}개까지 고를 수 있어요.`;
  if (draft.memo.trim().length > 1000) errors.memo = '메모는 1000자까지 입력할 수 있어요.';
  return errors;
}

/** Under the date field: the day that will be saved and how far it is. */
export function describeBirthdayDay(draft: Pick<BirthdayDraft, 'day' | 'yearly'>, today: string) {
  const typed = draft.day.trim();
  if (!isCalendarDate(typed)) return null;
  const day = birthdayDay(draft, today);
  const when = `${formatDay(day, today)} · ${dDay(daysBetween(today, day))}`;
  if (!draft.yearly) return day < today ? `${when} · 지난 날짜예요.` : `생일: ${when}`;
  return `다가오는 생일: ${when}${day === typed ? '' : ' · 연도는 상관없어요. 해마다 같은 날짜로 알려요.'}`;
}

/** P-05: who will see it, said before it is saved. */
export function describeBirthdayReaders(
  who: string | null, ownerId: string | null, activeMembers: readonly string[], actorId: string | undefined, names?: ReadonlyMap<string, string>,
) {
  const label = (id: string | null) => memberLabel(id, actorId, names);
  if (!who) return ['누구의 생일인지 고르면 누가 보게 되는지 알려 드려요.'];
  if (who === outsideHousehold) return ['가족 모두가 보고, 가족 모두에게 미리 알려요.', '가족 누구나 고치고 지울 수 있어요.'];
  if (!activeMembers.includes(who)) return [`${label(who)}님은 가족 공간에서 나갔어요. 저장하면 가족 모두가 보는 생일이 돼요.`];
  const { members } = birthdayAccess(who, ownerId, activeMembers);
  return [
    `${label(who)}님에게는 이 생일과 준비할 일이 보이지 않고, 알림도 가지 않아요.`,
    members.length ? `${[ownerId, ...members].map(label).join(', ')}에게만 보이고 미리 알려요.` : '지금은 등록한 사람만 보고 알림을 받아요.',
    '고치고 지우는 것은 등록한 사람만 할 수 있어요.',
  ];
}

/** Whether a stored birthday is kept from the member it is about. */
export const keptFromPerson = (deadline: Pick<Deadline, 'target_member_id' | 'visibility' | 'members' | 'owner_id'>) =>
  !!deadline.target_member_id && deadline.visibility !== 'HOUSEHOLD' && deadline.owner_id !== deadline.target_member_id
  && !deadline.members.includes(deadline.target_member_id);

/** EXP-003 for a birthday: when, whose, who sees it, who is reminded, how it comes round, and who registered it. */
export function birthdayFacts(deadline: Deadline, actorId: string | undefined, today: string, names?: ReadonlyMap<string, string>) {
  const label = (id: string | null) => memberLabel(id, actorId, names);
  const person = deadline.target_member_id;
  const readers = deadline.visibility === 'HOUSEHOLD' ? '가족 모두'
    : deadline.visibility === 'PRIVATE' ? `${label(deadline.owner_id)}만` : [deadline.owner_id, ...deadline.members].map(label).join(', ');
  const reminded = deadline.allowed_assignees.filter((id) => id !== person);
  return [
    [`생일 ${formatDay(deadline.expires_on, today)}`, dDay(deadline.days_left), deadlineStatusText('BIRTHDAY', deadline.status, deadline.days_left)]
      .filter(Boolean).join(' · '),
    `누구의 생일: ${person ? label(person) : '가족 공간에 없는 사람'}`,
    `보는 사람: ${readers}${keptFromPerson(deadline) ? ` · ${label(person)}님에게는 보이지 않아요` : ''}`,
    deadline.reminders.length
      ? `알림: ${describeReminders(deadline.reminders)} 오전 9시 · 받는 가족 ${reminded.length ? reminded.map(label).join(', ') : '없음'}`
      : '알림: 없음',
    deadline.repeat_value ? '해마다 같은 날로 자동으로 넘어가요.' : '해마다 날짜가 달라요. 생일이 지나면 다음 생일 날짜를 정해 주세요.',
    `등록한 사람: ${label(deadline.owner_id)}`,
  ];
}

/**
 * Active members a kept birthday does not reach yet: they joined after it was registered. Its owner adds them by
 * saving it again (the form chooses everyone but its person).
 */
export function birthdayNewcomers(deadline: Pick<Deadline, 'target_member_id' | 'visibility' | 'members' | 'owner_id'>, activeMembers: readonly string[]) {
  if (!keptFromPerson(deadline) || !activeMembers.includes(deadline.target_member_id ?? '')) return [];
  const reached = new Set([deadline.owner_id, deadline.target_member_id, ...deadline.members]);
  return activeMembers.filter((id) => !reached.has(id));
}

/** A day set by hand for a birthday that moves each year: later than the one it replaces. */
export function validateNextBirthday(day: string, current: string): string | undefined {
  if (!isCalendarDate(day.trim())) return '다음 생일 날짜를 2028-05-03 형식으로 입력해 주세요.';
  if (day.trim() <= current) return '다음 생일은 지금 날짜보다 뒤 날짜로 입력해 주세요.';
  return undefined;
}

export function birthdayErrorMessage(error: unknown): string {
  const common = commonErrorMessage(error);
  if (common) return common;
  const code = errorCode(error);
  const message = errorText(error);
  if (message === 'TARGET_NOT_MEMBER' || message === 'SELECTED_NOT_MEMBER') return '가족 구성원이 바뀌었어요. 누구의 생일인지 다시 확인해 주세요.';
  if (message === 'NOT_OWNER') return '이 생일은 등록한 사람만 바꿀 수 있어요.';
  if (message === 'NOT_AFTER_CURRENT') return '다음 생일은 지금 날짜보다 뒤 날짜로 입력해 주세요.';
  if (message === 'ALREADY_RENEWED') return '다른 가족이 이미 다음 생일 날짜를 정했어요. 최신 날짜를 확인해 주세요.';
  // Any other conflict (DEADLINE_CHANGED among them) means the copy that was read is no longer the latest.
  if (code === 'PT409') return '이 생일이 방금 바뀌었어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.';
  if (code === 'PT404') return '생일을 찾을 수 없어요. 삭제됐거나 볼 수 있는 범위가 바뀌었어요.';
  if (code === '42501') return '이 가족 공간의 생일에 접근할 권한이 없어요. 가족 정보를 새로 확인해 주세요.';
  // The form checks every field first, so a refused value most likely means a server without the birthday migration.
  if (code === '22023') return '저장하지 못했어요. 입력값을 확인해 주세요. 계속 안 되면 서버에 가족 생일 기능이 아직 준비되지 않은 거예요.';
  return '생일 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
}
