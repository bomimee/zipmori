import { addDays, householdToday } from '@/shared/dates';
import { emptyDraft } from '../fridge';
import { foodsOf, namesKept, severalLimit, splitNames } from '../severalThings';

const several = (written: string, names: string) => expect([written, splitNames(written)]).toEqual([written, names.split('|')]);
const one = (...written: string[]) => expect(written.map((line) => [line, splitNames(line)])).toEqual(written.map((line) => [line, []]));

test('S24-S names the app knows are several things, however they are parted', () => {
  several('우유 건전지 치즈 간장', '우유|건전지|치즈|간장');
  several('  우유   치즈 ', '우유|치즈');
  several('우유랑 치즈하고 간장', '우유|치즈|간장');
  several('귤과 고구마와 감자 그리고 당근', '귤|고구마|감자|당근');
  several('두부이랑 콩나물 & 휴지 + 세제', '두부|콩나물|휴지|세제');
  // 사과 ends like a particle and is a name.
  several('사과 배 감', '사과|배|감');
  several('우유 치즈 우유', '우유|치즈');
  several(`${'가지 '.repeat(20)}오이`, '가지|오이');
});

test('S24-S commas part any names, but not in a number or in brackets', () => {
  several('또띠아, 할라피뇨', '또띠아|할라피뇨');
  several('딸기 우유, 치즈', '딸기 우유|치즈');
  several('우유、 치즈，간장;', '우유|치즈|간장');
  several('돼지고기(앞다리, 뒷다리), 상추', '돼지고기(앞다리, 뒷다리)|상추');
  several('우유 1,000ml 치즈', '우유 1,000ml|치즈');
  // A comma at the end says nothing yet.
  several('우유 치즈,', '우유|치즈');
  one('우유, 우유', '우유,', '또띠아,', ',', '생수 1,000ml');
});

test('S24-S one name stays one: written apart, with an amount, or with something said of it', () => {
  one('', '우유', '우유 우유', '돼지 고기', '콩 나물', '감자 튀김', '참치 캔', '멸치 볶음', '고춧 가루', '우유 2개', '계란 한 판', '시금치(국내산) 200g', '우유 두 개', '200g 우유', '서울 우유', '유기농 두부', '냉동 만두',
    '딸기 잼', '사과 주스', '소고기 국거리', '한우 등심', '토마토 소스', '커피 믹스', '화장실 휴지', '검정 비닐봉지', '건전지 AA', '매운 고추', '강아지 사료', '방울 토마토', '수박 반 통', '정수기 필터', '빨간 양말');
});

test('S24-S what is said of a name stays with it among others', () => {
  several('우유 2개 계란 한 판 두부 하나', '우유 2개|계란 한 판|두부 하나');
  several('서울 우유 유기농 두부 냉동 만두', '서울 우유|유기농 두부|냉동 만두');
  several('돼지 고기 콩 나물 멸치 볶음', '돼지 고기|콩 나물|멸치 볶음');
  several('강아지 사료 매운 고추 방울 토마토', '강아지 사료|매운 고추|방울 토마토');
  several('무항생제 유정란 30구 두부', '무항생제 유정란 30구|두부');
  several('200g 버터 우유(서울 우유) 1L', '200g 버터|우유(서울 우유) 1L');
  several('우유 치즈 대용량', '우유|치즈 대용량');
  several('건전지 AA 건전지 AAA', '건전지 AA|건전지 AAA');
  several('소고기 국거리 토마토 소스 화장실 휴지 포도 주스', '소고기 국거리|토마토 소스|화장실 휴지|포도 주스');
  // Neither is made of the one before it.
  several('버터 잼 국수 등심', '버터|잼|국수|등심');
  // Parted by a word, the two are not one name.
  several('콩이랑 나물', '콩|나물');
  several('콩 그리고 나물', '콩|나물');
});

test('S24-S an unknown name is one more thing only among more known ones', () => {
  several('우유 또띠아 치즈', '우유|또띠아|치즈');
  several('우유 치즈 또띠아', '우유|치즈|또띠아');
  one('또띠아 우유', '아무개 우유 저무개 치즈', '또띠아 할라피뇨 나초', '주말 여행 준비 우유 치즈 간식');
});

test('S24-S two known words may be one thing: it is only asked', () => {
  several('딸기 우유', '딸기|우유');
  several('김치 만두', '김치|만두');
});

test('S24-T a line kept as one is offered to be parted, but not a pair that may well be one thing', () => {
  const kept = (title: string) => namesKept(title).join('|');
  expect(['우유 건전지 치즈 간장', '우유 치즈', '빵 우유 치즈', '커피 우유 빵', '우유 녹차', '계란 두부', '김치 2포기 우유 치즈'].map(kept))
    .toEqual(['우유|건전지|치즈|간장', '우유|치즈', '빵|우유|치즈', '커피|우유|빵', '우유|녹차', '계란|두부', '김치 2포기|우유|치즈']);
  expect(['배추 김치', ' 딸기  우유 1L ', '마늘 식빵', '감자 만두 2봉', '치즈 피자', '새우 라면', '옥수수 차', '사과 식초', '우유'].map(kept)).toEqual(Array(9).fill(''));
  // The same letters however the phone wrote them.
  expect(kept('배추 김치'.normalize('NFD'))).toBe('');
  // More than a blank parts them: they are two for sure.
  expect(['빵, 우유', '빵이랑 우유', '두부,김치'].map(kept)).toEqual(['빵|우유', '빵|우유', '두부|김치']);
});

test('S24-S each goes where its name says or where it was put before, with its own recommended date', () => {
  const today = householdToday();
  const draft = { ...emptyDraft('FREEZER'), title: '' };
  const none = { useBy: null, suggested: false, boughtOn: null };
  expect(foodsOf(['우유', '시금치', '간장', '만두', '또띠아', '건전지'], draft, new Map())).toEqual([
    { title: '우유', place: 'FRIDGE', ...none },
    { title: '시금치', place: 'FRIDGE', useBy: addDays(today, 3), suggested: true, boughtOn: today },
    { title: '간장', place: 'PANTRY', ...none },
    { title: '만두', place: 'FREEZER', ...none },
    // Not known: the place that was chosen. Not food: outside the fridge.
    { title: '또띠아', place: 'FREEZER', ...none },
    { title: '건전지', place: 'PANTRY', ...none },
  ]);
  expect(foodsOf(['간장', '우유'], draft, new Map([['간장', 'FRIDGE'], ['우유', 'NONE']])).map((food) => food.place)).toEqual(['FRIDGE', 'PANTRY']);
  // Nobody knows the day it was bought: no date is made up.
  expect(foodsOf(['시금치'], { ...draft, boughtOn: null }, new Map())).toEqual([{ title: '시금치', place: 'FRIDGE', ...none }]);
});

test('S24-S a date the person gave stays on each as their own; one that is no date, or was only recommended, does not', () => {
  const today = householdToday();
  const given = { ...emptyDraft(), useBy: ' 2027-01-20 ', suggested: false };
  expect(foodsOf(['우유', '시금치'], given, new Map())).toEqual([
    { title: '우유', place: 'FRIDGE', useBy: '2027-01-20', suggested: false, boughtOn: null },
    { title: '시금치', place: 'FRIDGE', useBy: '2027-01-20', suggested: false, boughtOn: today },
  ]);
  for (const draft of [{ ...given, useBy: '2027-1' }, { ...given, suggested: true }]) {
    expect(foodsOf(['우유', '시금치'], draft, new Map()).map(({ useBy, suggested }) => [useBy, suggested])).toEqual([[null, false], [addDays(today, 3), true]]);
  }
});

test('S24-S the line holds many names', () => {
  expect(severalLimit).toBeGreaterThan('우유 건전지 치즈 간장 두부 콩나물 시금치 계란 휴지 세제 '.repeat(4).length);
});
