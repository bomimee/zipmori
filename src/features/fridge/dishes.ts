import { foodName } from './foodGuide';
import { groupOf, type FridgeItem } from './fridge';

/*
 * S24-O: dishes that can be made from what the fridge has. A table in the app: nothing of the fridge is sent anywhere. It
 * knows what a home dish is made of, not how it is made; for that a search is opened. Rice and seasonings (salt, soy
 * sauce, garlic, oil and the like) are taken to be at home, and the screen says so.
 */

/** Each ingredient by the name it is shown with, and what else it is written as. */
const ingredients: Record<string, string> = {
  김치: '묵은지 신김치 깍두기', 달걀: '계란 유정란', 메추리알: '', 두부: '', 순두부: '연두부',
  돼지고기: '삼겹살 대패삼겹살 목살 앞다리살 뒷다리살 제육 한돈', 소고기: '쇠고기 한우 차돌박이 양지 우삼겹 불고기감', 닭고기: '닭 생닭 닭다리 닭다리살 닭날개 닭정육', 닭가슴살: '',
  햄: '스팸 리챔', 소시지: '소세지 비엔나', 베이컨: '', 어묵: '오뎅', 참치: '참치캔 참치통조림', 맛살: '게맛살 크래미',
  고등어: '', 갈치: '', 오징어: '', 새우: '새우살', 조개: '바지락 모시조개', 멸치: '잔멸치', 북어: '황태 북어채 황태채', 미역: '',
  양파: '', 대파: '파 쪽파 실파', 감자: '', 고구마: '', 당근: '', 무: '무우', 배추: '알배추 알배기 얼갈이 봄동', 양배추: '', 애호박: '호박 주키니', 단호박: '늙은호박 밤호박',
  오이: '', 가지: '', 시금치: '', 콩나물: '', 숙주: '숙주나물', 부추: '', 상추: '쌈채소', 양상추: '로메인 어린잎 샐러드 샐러드채소', 깻잎: '', 버섯: '표고 느타리 새송이 팽이 양송이',
  토마토: '', 브로콜리: '', 파프리카: '피망', 고추: '',
  떡볶이떡: '밀떡 쌀떡 가래떡', 떡국떡: '가래떡', 만두: '', 당면: '', 소면: '국수 중면', 라면: '', 파스타면: '파스타 스파게티 스파게티면', 토마토소스: '스파게티소스 파스타소스 미트소스',
  식빵: '', 카레: '카레가루', 부침가루: '밀가루 튀김가루', 김: '김밥김', 우유: '', 생크림: '휘핑크림', 치즈: '', 요구르트: '요거트',
  바나나: '', 딸기: '', 블루베리: '', 사과: '',
};
/** Ends like one of the above and is another thing. */
const others = '방울양배추 건새우 크림치즈 크림소스 크림파스타소스';

export type DishKind = 'SOUP' | 'SIDE' | 'MEAL' | 'LIGHT';
export const dishEmoji: Record<DishKind, string> = { SOUP: '🍲', SIDE: '🍳', MEAL: '🍚', LIGHT: '🥪' };
/** `needs`: what it cannot do without, each one a name or any of several ("돼지고기/참치"). `better`: what goes well in it. */
export type Dish = { name: string; kind: DishKind; needs: readonly string[]; better: readonly string[] };
const dish = (kind: DishKind) => (line: string): Dish => {
  const [name, needs, better = ''] = line.split(':').map((part) => part.trim());
  return { name, kind, needs: needs.split(' '), better: better.split(' ').filter(Boolean) };
};
/** Common dishes of a Korean home; of equal ones the first is shown first. */
export const dishes: readonly Dish[] = [
  ...[
    '김치찌개: 김치 돼지고기/참치/햄: 두부 대파 양파',
    '된장찌개: 두부 애호박/감자/버섯/무: 양파 대파 고추 조개',
    '순두부찌개: 순두부: 달걀 조개 돼지고기 대파',
    '부대찌개: 햄/소시지 김치: 두부 라면 대파 양파',
    '콩나물국: 콩나물: 대파',
    '김치콩나물국: 콩나물 김치: 대파 두부',
    '미역국: 미역: 소고기 조개',
    '소고기뭇국: 소고기 무: 대파',
    '배추된장국: 배추: 두부 대파',
    '시금치된장국: 시금치: 두부 대파 조개',
    '북엇국: 북어: 달걀 무 두부 대파',
    '달걀국: 달걀: 대파 양파',
    '어묵탕: 어묵: 무 대파',
    '떡국: 떡국떡: 달걀 대파 소고기 김',
    '만둣국: 만두: 달걀 대파 떡국떡',
    '닭곰탕: 닭고기: 대파 무',
    '감자수제비: 감자 부침가루: 애호박 양파 대파',
  ].map(dish('SOUP')),
  ...[
    '달걀말이: 달걀: 대파 당근 양파 치즈',
    '달걀찜: 달걀: 대파 당근',
    '두부조림: 두부: 대파 양파',
    '두부부침: 두부: 달걀',
    '두부김치: 두부 김치: 돼지고기 대파',
    '제육볶음: 돼지고기 양파: 대파 양배추 당근 고추',
    '돼지고기 숙주볶음: 돼지고기 숙주: 대파',
    '소불고기: 소고기 양파: 버섯 당근 대파 당면',
    '닭볶음탕: 닭고기 감자: 양파 당근 대파',
    '닭갈비: 닭고기 양배추: 고구마 양파 깻잎 떡볶이떡',
    '찜닭: 닭고기 당면: 감자 당근 양파',
    '닭가슴살 채소볶음: 닭가슴살 양파/파프리카/브로콜리: 당근 버섯',
    '고등어구이: 고등어',
    '고등어조림: 고등어 무/감자/김치: 양파 대파',
    '갈치조림: 갈치 무/감자: 양파 대파',
    '오징어볶음: 오징어 양파: 양배추 당근 대파',
    '브로콜리 새우볶음: 브로콜리 새우: 파프리카',
    '소시지 채소볶음: 소시지 양파/파프리카: 당근 양배추',
    '어묵볶음: 어묵: 양파 당근 고추',
    '감자볶음: 감자: 양파 당근 햄',
    '감자조림: 감자: 양파',
    '감자전: 감자',
    '애호박볶음: 애호박: 양파 새우',
    '애호박전: 애호박 달걀: 부침가루',
    '김치전: 김치 부침가루: 오징어 양파 돼지고기',
    '부추전: 부추 부침가루: 오징어 고추 양파',
    '파전: 대파 부침가루: 오징어 새우 달걀',
    '양배추쌈: 양배추: 돼지고기 두부',
    '가지볶음: 가지: 양파 대파 고추',
    '버섯볶음: 버섯: 양파 당근 대파',
    '시금치나물: 시금치',
    '콩나물무침: 콩나물: 대파',
    '숙주나물: 숙주: 대파',
    '오이무침: 오이: 양파 부추',
    '무생채: 무: 대파',
    '상추겉절이: 상추: 양파 오이',
    '멸치볶음: 멸치: 고추',
    '메추리알 장조림: 메추리알: 돼지고기 소고기 고추',
    '토마토 달걀볶음: 토마토 달걀: 대파',
    '맛살전: 맛살 달걀: 대파 부추',
    '잡채: 당면 양파 시금치/버섯/당근/파프리카: 소고기 돼지고기',
  ].map(dish('SIDE')),
  ...[
    '김치볶음밥: 김치: 달걀 햄 참치 김',
    '달걀볶음밥: 달걀: 대파 당근 햄',
    '새우볶음밥: 새우 달걀: 대파 양파 당근',
    '오므라이스: 달걀 양파: 햄 당근',
    '비빔밥: 달걀 시금치/콩나물/애호박/버섯/당근/상추: 소고기 무 오이',
    '참치 비빔밥: 참치: 상추 깻잎 달걀 오이 김',
    '카레라이스: 카레 감자/양파/당근: 돼지고기 소고기 닭고기',
    '김밥: 김 달걀: 햄 당근 오이 시금치 참치 맛살 어묵',
    '콩나물밥: 콩나물: 돼지고기 소고기',
    '소고기덮밥: 소고기 양파: 달걀 대파',
    '떡볶이: 떡볶이떡: 어묵 대파 양배추 달걀 라면',
    '비빔국수: 소면: 김치 오이 달걀',
    '잔치국수: 소면 애호박/달걀: 당근 양파 김치 김',
    '토마토 스파게티: 파스타면 토마토소스/토마토: 양파 버섯 베이컨 새우',
    '크림 스파게티: 파스타면 우유/생크림: 베이컨 버섯 양파 새우 치즈',
  ].map(dish('MEAL')),
  ...[
    '달걀 샌드위치: 식빵 달걀: 양상추 오이 치즈',
    '달걀 토스트: 식빵 달걀: 양배추 햄 치즈',
    '햄치즈 샌드위치: 식빵 햄 치즈: 양상추 토마토 오이',
    '프렌치토스트: 식빵 달걀: 우유 바나나 딸기',
    '닭가슴살 샐러드: 닭가슴살 양상추/상추: 토마토 달걀 파프리카 오이',
    '토마토 샐러드: 토마토 양상추/오이/치즈: 양파',
    '감자샐러드: 감자 달걀: 오이 당근 햄 사과',
    '단호박찜: 단호박',
    '고구마 맛탕: 고구마',
    '과일 요구르트: 요구르트 바나나/딸기/블루베리/사과',
    '바나나우유: 바나나 우유',
    '딸기우유: 딸기 우유',
  ].map(dish('LIGHT')),
];

const known = new Map<string, string[]>(others.split(' ').map((word) => [word, []]));
for (const [name, written] of Object.entries(ingredients)) {
  for (const word of [name, ...written.split(' ').filter(Boolean)]) known.set(word, [...(known.get(word) ?? []), name]);
}
const longest = Math.max(...[...known.keys()].map((word) => word.length));
/** Cooked already: it is eaten as it is. */
const cooked = /삶은|구운|찐|튀긴|익힌|볶은/;
/** A cut that says what it is only with the animal: "돼지 등심". */
const cut = /(?:등심|안심|갈비|갈비살|다짐육|다짐|국거리|불고기|고기)$/;
const animals: readonly [RegExp, string][] = [[/돼지|한돈/, '돼지고기'], [/닭/, '닭고기'], [/소고기|쇠고기|한우|^소| 소/, '소고기']];

/** The ingredients that the name of a thing stands for; mostly one, and none for what is no ingredient of the table. */
export function ingredientsOf(title: string): readonly string[] {
  const name = foodName(title);
  if (cooked.test(name)) return [];
  // As in foodGuide.ts the last word is the thing itself, and its longest ending that is known says what it is. What is
  // in a can is said before it.
  const head = name.replace(/ (?:통조림|캔)$/, '').split(' ').at(-1)!;
  for (let length = Math.min(longest, head.length); length > 1; length -= 1) {
    const found = known.get(head.slice(-length));
    if (found) return found;
  }
  const alone = known.get(head);
  if (alone) return alone;
  // Of the title: "소" alone is taken for a size and is not in the name.
  const animal = cut.test(head) ? animals.find(([word]) => word.test(title)) : undefined;
  return animal ? [animal[1]] : [];
}

/** What a dish takes from the fridge, and what it lacks. */
export type DishMatch = {
  dish: Dish;
  /** What is there of what it needs and of what goes well in it, in the order of the table. */
  have: FridgeItem[];
  /** One missing thing that it needs, as the names of what would do; null when nothing is missing. */
  missing: readonly string[] | null;
  /** What goes well in it and is not there. */
  better: string[];
  /** Of `have`, what should be eaten first. */
  first: FridgeItem[];
};
/**
 * The dishes that can be made now, and those that lack one thing, each with the ones that use up what should be eaten
 * first in front, then the ones that use the most. What is past its printed date is not counted on.
 */
export function dishesFor(items: readonly FridgeItem[]): { ready: DishMatch[]; nearly: DishMatch[] } {
  // The list is by date, so of two of a kind the one to eat first is taken.
  const there = new Map<string, FridgeItem>();
  for (const item of items) if (groupOf(item) !== 'PAST') for (const name of ingredientsOf(item.title)) if (!there.has(name)) there.set(name, item);
  const matches = dishes.flatMap((entry): DishMatch[] => {
    const needs = entry.needs.map((need) => need.split('/'));
    const lacking = needs.filter((names) => !names.some((name) => there.has(name)));
    if (lacking.length > 1 || lacking.length === needs.length) return [];
    const have = [...needs.flat(), ...entry.better].flatMap((name) => there.get(name) ?? []);
    return [{
      dish: entry, have, missing: lacking[0] ?? null, better: entry.better.filter((name) => !there.has(name)), first: have.filter((item) => groupOf(item) === 'SOON'),
    }];
  });
  const inOrder = (found: DishMatch[]) => [...found].sort((one, other) => other.first.length - one.first.length || other.have.length - one.have.length);
  return { ready: inOrder(matches.filter(({ missing }) => !missing)), nearly: inOrder(matches.filter(({ missing }) => missing)) };
}

/** A search for how it is made. Only the dish's name is in it. */
export const recipeSearchUrl = (name: string) => `https://www.youtube.com/results?search_query=${encodeURIComponent(`${name} 만드는 법`)}`;
