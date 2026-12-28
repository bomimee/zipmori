import { daysBetween } from '@/shared/dates';
import {
  birthdayAccess, birthdayDay, birthdayErrorMessage, birthdayFacts, birthdayNewcomers, birthdayPrepIdeas, birthdayTitle, comingBirthday,
  deadlineOfBirthday, defaultBirthdayReminders, describeBirthdayDay, describeBirthdayReaders, draftOfBirthday, keptFromPerson,
  newBirthdayDraft, outsideHousehold, validateBirthdayDraft, validateNextBirthday, type BirthdayDraft,
} from '../birthdays';
import {
  deadlineCategories, deadlineCategoryFilters, deadlineCategoryLabels, deadlineErrorMessage, deadlineListErrorMessage, deadlineRowDetail,
  deadlineStatusText, expiryCategories, type Deadline, type DeadlineSummary,
} from '../deadlines';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));

// A Friday. Synthetic people: the one registering, a partner and a child.
const today = '2026-12-11';
const family = ['me', 'partner', 'kid'];
const names = new Map([['partner', '아빠'], ['kid', '하준']]);
const draft = (extra: Partial<BirthdayDraft> = {}): BirthdayDraft => ({ ...newBirthdayDraft(), who: 'partner', name: '아빠 생일', day: '2027-05-03', ...extra });
const stored = (extra: Partial<Deadline> = {}): Deadline => ({
  deadline_id: 'b1', category: 'BIRTHDAY', title: '아빠 생일', expires_on: '2026-12-18', status: 'DUE_SOON', days_left: 7,
  target_member_id: 'partner', assignee_id: null, repeat_value: 1, repeat_unit: 'YEAR', reminders: [0, 7], description: null,
  visibility: 'SELECTED', members: ['kid'], owner_id: 'me', can_edit: true, can_share: true, reminder_to: 'me', allowed_assignees: ['me', 'kid'],
  round: 1, version: 1, created_at: '2026-12-11T00:00:00Z', updated_at: '2026-12-11T00:00:00Z', ...extra,
});
const row = (extra: Partial<DeadlineSummary> = {}): DeadlineSummary => ({
  deadline_id: 'b1', category: 'BIRTHDAY', title: '아빠 생일', expires_on: '2026-12-18', status: 'DUE_SOON', days_left: 7, target_member_id: 'partner',
  assignee_id: null, visibility: 'SELECTED', owner_id: 'me', can_edit: true, reminder_to: null, round: 1, version: 1,
  updated_at: '2026-12-11T00:00:00Z', sort_key: '2026-12-18', total_count: 1, due_count: 0, ...extra,
});

test('a birthday is a category of its own, apart from what EXP-002 offers, and is not said to expire', () => {
  expect(deadlineCategories).toEqual(['INSURANCE', 'CAR', 'CONTRACT', 'DOCUMENT', 'OTHER', 'BIRTHDAY']);
  expect(expiryCategories).toEqual(['INSURANCE', 'CAR', 'CONTRACT', 'DOCUMENT', 'OTHER']);
  expect(deadlineCategoryFilters).toEqual(['ALL', ...deadlineCategories]);
  expect(deadlineCategoryLabels.BIRTHDAY).toBe('생일');

  expect(deadlineStatusText('BIRTHDAY', 'DUE_SOON', 0)).toBe('오늘 생일');
  expect(deadlineStatusText('BIRTHDAY', 'DUE_SOON', 3)).toBe('곧 생일');
  expect(deadlineStatusText('BIRTHDAY', 'DUE_SOON')).toBe('곧 생일');
  expect(deadlineStatusText('BIRTHDAY', 'EXPIRED', -2)).toBe('지난 생일');
  expect(deadlineStatusText('BIRTHDAY', 'NORMAL', 80)).toBeNull();
  // Only a birthday: an expiry on its day is still one that is due.
  expect(deadlineStatusText('INSURANCE', 'DUE_SOON', 0)).toBe('만료 임박');
  expect([deadlineStatusText(null, 'EXPIRED'), deadlineStatusText(undefined, 'NORMAL')]).toEqual(['만료됨', '여유 있음']);
});

test('EXP-001 row of a birthday: when it is, how far, whose and who sees it; never "nobody to remind"', () => {
  expect(deadlineRowDetail(row(), 'me', today, names)).toBe('생일 12월 18일 (금) · D-7 · 곧 생일 · 대상 아빠 · 선택한 가족만');
  expect(deadlineRowDetail(row({ expires_on: today, days_left: 0 }), 'me', today, names)).toBe('생일 오늘 · D-day · 오늘 생일 · 대상 아빠 · 선택한 가족만');
  expect(deadlineRowDetail(row({ expires_on: '2026-12-09', days_left: -2, status: 'EXPIRED', visibility: 'PRIVATE' }), 'me', today, names))
    .toBe('생일 12월 9일 (수) · D+2 · 지난 생일 · 대상 아빠 · 나만 보기');
  // Far off there is no state to say, and the birthday of someone outside the household is everyone's.
  expect(deadlineRowDetail(row({ expires_on: '2027-05-03', days_left: 143, status: 'NORMAL', target_member_id: null, visibility: 'HOUSEHOLD' }), 'me', today, names))
    .toBe('생일 2027년 5월 3일 (월) · D-143');
  // An expiry still says so: its reminder goes to one person, who may be missing.
  expect(deadlineRowDetail(row({ category: 'DOCUMENT', target_member_id: null, visibility: 'HOUSEHOLD' }), 'me', today, names))
    .toBe('문서 · 만료 12월 18일 (금) · D-7 · 만료 임박 · 알림 받을 사람 없음');
});

test('EXP-001 on a server that does not know a filter yet says the feature is not ready; other errors keep their words', () => {
  expect(deadlineListErrorMessage({ code: '22023', message: 'INVALID_CATEGORY' })).toBe('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.');
  for (const error of [{ code: '42501', message: 'FORBIDDEN' }, { code: 'PT404', message: 'NOT_FOUND' }, new Error('Network request failed'), {}]) {
    expect(deadlineListErrorMessage(error)).toBe(deadlineErrorMessage(error));
  }
});

test('a yearly birthday comes on its month and day on or after today, whatever year was entered', () => {
  expect(comingBirthday('2027-05-03', today)).toBe('2027-05-03');
  expect(comingBirthday('1990-05-03', today)).toBe('2027-05-03');
  expect(comingBirthday('2030-01-05', today)).toBe('2027-01-05');
  // Today still counts; the day before is next year's.
  expect(comingBirthday('1990-12-11', today)).toBe('2026-12-11');
  expect(comingBirthday('1990-12-10', today)).toBe('2027-12-10');
  expect(comingBirthday('1990-12-31', today)).toBe('2026-12-31');
  // 29 February: the 28th in a year without it, the 29th again in a leap year.
  expect(comingBirthday('2000-02-29', today)).toBe('2027-02-28');
  expect(comingBirthday('2000-02-29', '2027-03-01')).toBe('2028-02-29');
  expect(comingBirthday('2000-02-29', '2028-02-29')).toBe('2028-02-29');
  expect(comingBirthday('2000-02-29', '2028-03-01')).toBe('2029-02-28');

  expect(birthdayDay({ day: ' 1990-05-03 ', yearly: true }, today)).toBe('2027-05-03');
  // A day that changes each year is saved as entered; so is text that is not a date, for the form to refuse.
  expect(birthdayDay({ day: ' 2027-02-17 ', yearly: false }, today)).toBe('2027-02-17');
  expect(birthdayDay({ day: '1990-05-03', yearly: false }, today)).toBe('1990-05-03');
  expect(birthdayDay({ day: '5월 3일', yearly: true }, today)).toBe('5월 3일');

  expect([daysBetween(today, '2026-12-18'), daysBetween('2026-12-18', today), daysBetween(today, today)]).toEqual([7, -7, 0]);
  expect([daysBetween('2028-02-28', '2028-03-01'), daysBetween('2027-02-28', '2027-03-01'), daysBetween(today, '2027-05-03')]).toEqual([2, 1, 143]);
});

test('who reads a birthday follows from whose it is: a member\'s is kept from that member, anyone else\'s is the family\'s', () => {
  expect(birthdayAccess('partner', 'me', family)).toEqual({ target: 'partner', visibility: 'SELECTED', members: ['kid'] });
  expect(birthdayAccess('kid', 'me', family)).toEqual({ target: 'kid', visibility: 'SELECTED', members: ['partner'] });
  // Nobody else to share it with: the one registering keeps it alone.
  expect(birthdayAccess('partner', 'me', ['me', 'partner'])).toEqual({ target: 'partner', visibility: 'PRIVATE', members: [] });
  const everyone = { target: null, visibility: 'HOUSEHOLD', members: [] };
  expect(birthdayAccess(outsideHousehold, 'me', family)).toEqual(everyone);
  expect(birthdayAccess('gone', 'me', family)).toEqual(everyone);
  expect(birthdayAccess(null, 'me', family)).toEqual(everyone);

  expect(keptFromPerson(stored())).toBe(true);
  expect(keptFromPerson(stored({ visibility: 'PRIVATE', members: [] }))).toBe(true);
  expect(keptFromPerson(stored({ visibility: 'HOUSEHOLD', members: [] }))).toBe(false);
  expect(keptFromPerson(stored({ target_member_id: null }))).toBe(false);
  // Data another client could have made: the person owns it, or was chosen to read it.
  expect(keptFromPerson(stored({ owner_id: 'partner' }))).toBe(false);
  expect(keptFromPerson(stored({ members: ['kid', 'partner'] }))).toBe(false);

  // Members who joined after a kept birthday was registered do not read it yet.
  expect(birthdayNewcomers(stored(), [...family, 'grandma', 'aunt'])).toEqual(['grandma', 'aunt']);
  expect(birthdayNewcomers(stored(), family)).toEqual([]);
  expect(birthdayNewcomers(stored({ visibility: 'HOUSEHOLD', members: [] }), [...family, 'grandma'])).toEqual([]);
  // Its person has left: saving again would make it the family's, so nobody is "missing".
  expect(birthdayNewcomers(stored(), ['me', 'kid', 'grandma'])).toEqual([]);
  expect(birthdayNewcomers(stored({ target_member_id: null }), [...family, 'grandma'])).toEqual([]);
});

test('a birthday is saved as a deadline without an assignee, yearly by a period of one year', () => {
  expect(newBirthdayDraft()).toEqual({ who: null, name: '', day: '', yearly: true, reminders: [0, 7], memo: '' });
  expect(defaultBirthdayReminders).toEqual([0, 7]);
  const fresh = newBirthdayDraft();
  fresh.reminders.push(30);
  expect(newBirthdayDraft().reminders).toEqual([0, 7]);
  expect(birthdayTitle('아빠')).toBe('아빠 생일');
  expect(birthdayPrepIdeas).toEqual([
    { emoji: '🎁', title: '선물 준비' }, { emoji: '🎂', title: '케이크 예약' }, { emoji: '🍲', title: '미역국 끓이기' }, { emoji: '💌', title: '편지 쓰기' },
  ]);

  const saving = { ownerId: 'me', activeMembers: family, today };
  expect(deadlineOfBirthday(draft({ day: '1990-05-03', memo: '등산화' }), saving)).toEqual({
    category: 'BIRTHDAY', title: '아빠 생일', expiresOn: '2027-05-03', target: 'partner', assignee: null, repeatEnabled: true, repeatValue: '1',
    repeatUnit: 'YEAR', reminders: [0, 7], description: '등산화', visibility: 'SELECTED', members: ['kid'],
  });
  expect(deadlineOfBirthday(draft({ who: outsideHousehold, name: '외할머니 생신', day: '2027-02-17', yearly: false, reminders: [] }), saving)).toEqual({
    category: 'BIRTHDAY', title: '외할머니 생신', expiresOn: '2027-02-17', target: null, assignee: null, repeatEnabled: false, repeatValue: '1',
    repeatUnit: 'YEAR', reminders: [], description: '', visibility: 'HOUSEHOLD', members: [],
  });
  // The reminders are a copy: the draft is not what gets sent.
  const one = draft();
  expect(deadlineOfBirthday(one, saving).reminders).not.toBe(one.reminders);

  // D-11: an editor who is not the owner keeps who it is about and who reads it, whatever the draft says.
  const fixed = { target_member_id: null, visibility: 'HOUSEHOLD' as const, members: [] };
  expect(deadlineOfBirthday(draft({ who: 'kid' }), { ...saving, ownerId: 'partner', fixed }))
    .toMatchObject({ target: null, visibility: 'HOUSEHOLD', members: [] });
  const kept = { target_member_id: 'kid', visibility: 'SELECTED' as const, members: ['me'] };
  const sent = deadlineOfBirthday(draft({ who: outsideHousehold }), { ...saving, ownerId: 'partner', fixed: kept });
  expect(sent).toMatchObject({ target: 'kid', visibility: 'SELECTED', members: ['me'] });
  expect(sent.members).not.toBe(kept.members);
  // A person who has left is not sent as the target (the server refuses one who is not a member).
  expect(deadlineOfBirthday(draft(), { ...saving, activeMembers: ['me', 'partner'], ownerId: 'partner', fixed: kept }))
    .toMatchObject({ target: null, visibility: 'SELECTED', members: ['me'] });

  expect(draftOfBirthday(stored({ description: '등산화' })))
    .toEqual({ who: 'partner', name: '아빠 생일', day: '2026-12-18', yearly: true, reminders: [0, 7], memo: '등산화' });
  expect(draftOfBirthday(stored({ target_member_id: null, repeat_value: null, repeat_unit: null, reminders: [] })))
    .toEqual({ who: outsideHousehold, name: '아빠 생일', day: '2026-12-18', yearly: false, reminders: [], memo: '' });
  const source = stored();
  expect(draftOfBirthday(source).reminders).not.toBe(source.reminders);
});

test('the form checks whose it is (never one\'s own), the name, the day, the reminders and the memo', () => {
  const saving = { ownerId: 'me', activeMembers: family, today };
  expect(validateBirthdayDraft(draft(), saving)).toEqual({});
  expect(validateBirthdayDraft(draft({ who: outsideHousehold }), saving)).toEqual({});
  expect(validateBirthdayDraft(newBirthdayDraft(), saving)).toEqual({
    who: '누구의 생일인지 골라 주세요.', name: '생일 이름은 1~100자로 입력해 주세요.', day: '생일 날짜를 2027-05-03 형식으로 입력해 주세요.',
  });
  expect(validateBirthdayDraft(draft({ who: 'me' }), saving).who)
    .toBe('내 생일은 다른 가족이 등록해 주세요. 그래야 준비하는 모습이 나에게 보이지 않아요.');
  // The server takes at most 20 chosen readers: the owner and the person are not among them.
  const crowd = (others: number) => ['me', 'partner', ...Array.from({ length: others }, (_, index) => `member-${index}`)];
  expect(validateBirthdayDraft(draft(), { ...saving, activeMembers: crowd(20) })).toEqual({});
  expect(validateBirthdayDraft(draft(), { ...saving, activeMembers: crowd(21) }).who).toBe('함께 볼 가족이 20명을 넘어 이 생일을 등록할 수 없어요.');
  expect(validateBirthdayDraft(draft({ who: outsideHousehold }), { ...saving, activeMembers: crowd(21) })).toEqual({});
  // Who it is about is not the editor's to change, so it is not checked for one who is not the owner.
  const fixed = { target_member_id: null, visibility: 'HOUSEHOLD' as const, members: [] };
  expect(validateBirthdayDraft(draft({ who: null }), { ...saving, fixed })).toEqual({});
  expect(validateBirthdayDraft(draft({ who: 'me' }), { ...saving, fixed })).toEqual({});

  expect(validateBirthdayDraft(draft({ name: '   ' }), saving).name).toBe('생일 이름은 1~100자로 입력해 주세요.');
  expect(validateBirthdayDraft(draft({ name: ` ${'가'.repeat(100)} ` }), saving)).toEqual({});
  expect(validateBirthdayDraft(draft({ name: '가'.repeat(101) }), saving).name).toBe('생일 이름은 1~100자로 입력해 주세요.');

  for (const day of ['', '5월 3일', '2027-02-30', '2027-5-3']) {
    expect(validateBirthdayDraft(draft({ day }), saving).day).toBe('생일 날짜를 2027-05-03 형식으로 입력해 주세요.');
  }
  // Yearly: any real date will do, a birth date included. A day that changes each year must not have passed.
  expect(validateBirthdayDraft(draft({ day: ' 1990-05-03 ' }), saving)).toEqual({});
  expect(validateBirthdayDraft(draft({ day: '2026-12-10', yearly: false }), saving).day).toBe('지난 날짜예요. 다가오는 생일 날짜를 입력해 주세요.');
  expect(validateBirthdayDraft(draft({ day: today, yearly: false }), saving)).toEqual({});
  expect(validateBirthdayDraft(draft({ day: '2027-02-17', yearly: false }), saving)).toEqual({});
  // A past day already stored may stay while the name or the memo is changed; another past day may not.
  expect(validateBirthdayDraft(draft({ day: '2026-12-10', yearly: false }), { ...saving, storedDay: '2026-12-10' })).toEqual({});
  expect(validateBirthdayDraft(draft({ day: '2026-12-09', yearly: false }), { ...saving, storedDay: '2026-12-10' }).day)
    .toBe('지난 날짜예요. 다가오는 생일 날짜를 입력해 주세요.');

  expect(validateBirthdayDraft(draft({ reminders: [0, 1, 3, 7, 14] }), saving)).toEqual({});
  expect(validateBirthdayDraft(draft({ reminders: [0, 0, 1, 3, 7, 14] }), saving)).toEqual({});
  expect(validateBirthdayDraft(draft({ reminders: [0, 1, 3, 7, 14, 30] }), saving).reminders).toBe('알림 시점은 5개까지 고를 수 있어요.');
  expect(validateBirthdayDraft(draft({ memo: ` ${'가'.repeat(1000)} ` }), saving)).toEqual({});
  expect(validateBirthdayDraft(draft({ memo: '가'.repeat(1001) }), saving).memo).toBe('메모는 1000자까지 입력할 수 있어요.');
});

test('under the date: the day that will be saved and how far it is', () => {
  expect(describeBirthdayDay({ day: '', yearly: true }, today)).toBeNull();
  expect(describeBirthdayDay({ day: '5월 3일', yearly: false }, today)).toBeNull();
  expect(describeBirthdayDay({ day: '2027-05-03', yearly: true }, today)).toBe('다가오는 생일: 2027년 5월 3일 (월) · D-143');
  expect(describeBirthdayDay({ day: ' 1990-05-03 ', yearly: true }, today))
    .toBe('다가오는 생일: 2027년 5월 3일 (월) · D-143 · 연도는 상관없어요. 해마다 같은 날짜로 알려요.');
  expect(describeBirthdayDay({ day: today, yearly: true }, today)).toBe('다가오는 생일: 오늘 · D-day');
  expect(describeBirthdayDay({ day: '2026-12-10', yearly: true }, today))
    .toBe('다가오는 생일: 2027년 12월 10일 (금) · D-364 · 연도는 상관없어요. 해마다 같은 날짜로 알려요.');
  expect(describeBirthdayDay({ day: '2027-02-17', yearly: false }, today)).toBe('생일: 2027년 2월 17일 (수) · D-68');
  expect(describeBirthdayDay({ day: today, yearly: false }, today)).toBe('생일: 오늘 · D-day');
  expect(describeBirthdayDay({ day: '2026-12-01', yearly: false }, today)).toBe('12월 1일 (화) · D+10 · 지난 날짜예요.');
});

test('P-05: who will see it is said before saving, and who sees it after', () => {
  expect(describeBirthdayReaders(null, 'me', family, 'me', names)).toEqual(['누구의 생일인지 고르면 누가 보게 되는지 알려 드려요.']);
  expect(describeBirthdayReaders(outsideHousehold, 'me', family, 'me', names))
    .toEqual(['가족 모두가 보고, 가족 모두에게 미리 알려요.', '가족 누구나 고치고 지울 수 있어요.']);
  expect(describeBirthdayReaders('partner', 'me', family, 'me', names)).toEqual([
    '아빠님에게는 이 생일과 준비할 일이 보이지 않고, 알림도 가지 않아요.', '나, 하준에게만 보이고 미리 알려요.',
    '고치고 지우는 것은 등록한 사람만 할 수 있어요.',
  ]);
  expect(describeBirthdayReaders('partner', 'me', ['me', 'partner'], 'me', names)[1]).toBe('지금은 등록한 사람만 보고 알림을 받아요.');
  expect(describeBirthdayReaders('gone-account', 'me', family, 'me', names))
    .toEqual(['구성원 gone-acc님은 가족 공간에서 나갔어요. 저장하면 가족 모두가 보는 생일이 돼요.']);

  expect(birthdayFacts(stored(), 'me', today, names)).toEqual([
    '생일 12월 18일 (금) · D-7 · 곧 생일', '누구의 생일: 아빠', '보는 사람: 나, 하준 · 아빠님에게는 보이지 않아요',
    '알림: 7일 전, 당일 오전 9시 · 받는 가족 나, 하준', '해마다 같은 날로 자동으로 넘어가요.', '등록한 사람: 나',
  ]);
  // Read by the child: the same facts with the names from where they stand.
  expect(birthdayFacts(stored(), 'kid', today, names).slice(2, 4))
    .toEqual(['보는 사람: 구성원 me, 나 · 아빠님에게는 보이지 않아요', '알림: 7일 전, 당일 오전 9시 · 받는 가족 구성원 me, 나']);
  expect(birthdayFacts(stored({ visibility: 'PRIVATE', members: [], allowed_assignees: ['me'], expires_on: today, days_left: 0 }), 'me', today, names).slice(0, 4))
    .toEqual(['생일 오늘 · D-day · 오늘 생일', '누구의 생일: 아빠', '보는 사람: 나만 · 아빠님에게는 보이지 않아요', '알림: 7일 전, 당일 오전 9시 · 받는 가족 나']);
  // Someone outside the household, a day that changes each year, no reminders, registered by the partner.
  expect(birthdayFacts(stored({
    target_member_id: null, visibility: 'HOUSEHOLD', members: [], allowed_assignees: family, owner_id: 'partner', repeat_value: null, repeat_unit: null,
    reminders: [], expires_on: '2027-05-03', days_left: 143, status: 'NORMAL',
  }), 'me', today, names)).toEqual([
    '생일 2027년 5월 3일 (월) · D-143', '누구의 생일: 가족 공간에 없는 사람', '보는 사람: 가족 모두', '알림: 없음',
    '해마다 날짜가 달라요. 생일이 지나면 다음 생일 날짜를 정해 주세요.', '등록한 사람: 아빠',
  ]);
  // The person of a birthday the whole family reads is still not reminded of it; nobody left to remind is said.
  expect(birthdayFacts(stored({ visibility: 'HOUSEHOLD', members: [], allowed_assignees: family }), 'me', today, names).slice(2, 4))
    .toEqual(['보는 사람: 가족 모두', '알림: 7일 전, 당일 오전 9시 · 받는 가족 나, 하준']);
  expect(birthdayFacts(stored({ allowed_assignees: ['partner'] }), 'me', today, names)[3]).toBe('알림: 7일 전, 당일 오전 9시 · 받는 가족 없음');
  expect(birthdayFacts(stored({ status: 'EXPIRED', expires_on: '2026-12-09', days_left: -2 }), 'me', today, names)[0]).toBe('생일 12월 9일 (수) · D+2 · 지난 생일');
});

test('a day set by hand must be a date later than the one it replaces; errors are worded for a birthday', () => {
  expect(validateNextBirthday('', '2027-02-06')).toBe('다음 생일 날짜를 2028-05-03 형식으로 입력해 주세요.');
  expect(validateNextBirthday('내년', '2027-02-06')).toBe('다음 생일 날짜를 2028-05-03 형식으로 입력해 주세요.');
  expect(validateNextBirthday('2027-02-06', '2027-02-06')).toBe('다음 생일은 지금 날짜보다 뒤 날짜로 입력해 주세요.');
  expect(validateNextBirthday('2027-02-05', '2027-02-06')).toBe('다음 생일은 지금 날짜보다 뒤 날짜로 입력해 주세요.');
  expect(validateNextBirthday(' 2028-01-27 ', '2027-02-06')).toBeUndefined();
  expect(validateNextBirthday('2027-02-07', '2027-02-06')).toBeUndefined();

  const words = (code: string, message: string) => birthdayErrorMessage({ code, message });
  expect(words('22023', 'TARGET_NOT_MEMBER')).toBe('가족 구성원이 바뀌었어요. 누구의 생일인지 다시 확인해 주세요.');
  expect(words('22023', 'SELECTED_NOT_MEMBER')).toBe('가족 구성원이 바뀌었어요. 누구의 생일인지 다시 확인해 주세요.');
  expect(words('42501', 'NOT_OWNER')).toBe('이 생일은 등록한 사람만 바꿀 수 있어요.');
  expect(words('22023', 'NOT_AFTER_CURRENT')).toBe('다음 생일은 지금 날짜보다 뒤 날짜로 입력해 주세요.');
  expect(words('PT409', 'ALREADY_RENEWED')).toBe('다른 가족이 이미 다음 생일 날짜를 정했어요. 최신 날짜를 확인해 주세요.');
  expect(words('PT409', 'DEADLINE_CHANGED')).toBe('이 생일이 방금 바뀌었어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.');
  expect(words('PT409', 'SOMETHING_ELSE')).toBe('이 생일이 방금 바뀌었어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.');
  expect(words('PT404', 'NOT_FOUND')).toBe('생일을 찾을 수 없어요. 삭제됐거나 볼 수 있는 범위가 바뀌었어요.');
  expect(words('42501', 'FORBIDDEN')).toBe('이 가족 공간의 생일에 접근할 권한이 없어요. 가족 정보를 새로 확인해 주세요.');
  // The form checks every field first, so a refused value is most likely a server without the birthday migration.
  expect(words('22023', 'INVALID_CATEGORY')).toBe('저장하지 못했어요. 입력값을 확인해 주세요. 계속 안 되면 서버에 가족 생일 기능이 아직 준비되지 않은 거예요.');
  expect(words('XX000', 'boom')).toBe('생일 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
  expect(birthdayErrorMessage({ code: '28000', message: 'UNAUTHENTICATED' })).toBe('로그인이 만료됐어요. 다시 로그인해 주세요.');
  expect(birthdayErrorMessage(new Error('Network request failed'))).toBe('네트워크를 확인하고 다시 시도해 주세요.');
});
