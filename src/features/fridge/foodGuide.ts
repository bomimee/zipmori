import { addDays } from '@/shared/dates';
import type { FridgePlace } from './fridge';

/**
 * S24-J-A: what a name says about where a thing goes and, for vegetables and fruit, how long it usually keeps there.
 * Nothing here is a printed use-by date: a day worked out from it is only recommended, and is kept and shown as such.
 */
/** Where a thing goes when it is put away; NONE: it is not food, or stays out of the fridge's list. */
export type PutPlace = FridgePlace | 'NONE';
/** Days a kind usually keeps in each place, only where a source or a similar kind says so. */
type Keeps = Partial<Record<FridgePlace, number>>;
type Kind = { place: PutPlace; keeps?: Keeps; words: string };

/**
 * Vegetables and fruit, whole and raw. The days are within the ranges that US university extension services give
 * (docs/FRIDGE_DB.md lists the sources and the range of each kind); a kind missing there has the days of the most
 * similar one, at its short end, or none.
 */
const produce: readonly Kind[] = [
  { place: 'FRIDGE', keeps: { FRIDGE: 5 }, words: '상추 로메인 쌈채소 쌈야채 샐러드채소 샐러드야채 양배추샐러드' },
  { place: 'FRIDGE', keeps: { FRIDGE: 7 }, words: '양상추' },
  { place: 'FRIDGE', keeps: { FRIDGE: 3 }, words: '시금치 근대 아욱 열무 얼갈이 봄동 쑥갓 참나물 취나물 돌나물 미나리 부추 깻잎 케일 달래 냉이 비름 청경채 콩나물 숙주 숙주나물 새싹 새싹채소 어린잎' },
  { place: 'FRIDGE', keeps: { FRIDGE: 7 }, words: '고수 파슬리 바질 민트 로즈마리 허브' },
  { place: 'FRIDGE', keeps: { FRIDGE: 10 }, words: '양배추 적채 배추 알배추 알배기 쌈배추' },
  { place: 'FRIDGE', keeps: { FRIDGE: 4 }, words: '방울양배추 브로콜리 콜리플라워 컬리플라워' },
  { place: 'FRIDGE', keeps: { FRIDGE: 7 }, words: '대파 쪽파 실파 파' },
  { place: 'PANTRY', keeps: { PANTRY: 21, FRIDGE: 30 }, words: '양파' },
  { place: 'FRIDGE', keeps: { FRIDGE: 10, PANTRY: 30 }, words: '마늘' },
  { place: 'FRIDGE', keeps: { FRIDGE: 10, PANTRY: 2 }, words: '생강' },
  { place: 'FRIDGE', keeps: { FRIDGE: 14 }, words: '당근' },
  { place: 'FRIDGE', keeps: { FRIDGE: 10 }, words: '무 무우 알타리 총각무 순무 셀러리 샐러리' },
  { place: 'FRIDGE', keeps: { FRIDGE: 7 }, words: '비트 콜라비 우엉 연근' },
  { place: 'PANTRY', keeps: { PANTRY: 14, FRIDGE: 10 }, words: '감자' },
  { place: 'PANTRY', keeps: { PANTRY: 14 }, words: '고구마' },
  { place: 'PANTRY', keeps: { PANTRY: 7, FRIDGE: 14 }, words: '단호박 늙은호박 밤호박' },
  { place: 'FRIDGE', keeps: { FRIDGE: 4 }, words: '애호박 주키니 쥬키니 둥근호박 풋호박' },
  { place: 'FRIDGE', keeps: { FRIDGE: 5 }, words: '오이 고추 피망 파프리카 토마토 그린빈 줄기콩 껍질콩' },
  { place: 'FRIDGE', keeps: { FRIDGE: 3 }, words: '가지 아스파라거스 버섯 팽이 새송이 느타리 양송이 표고' },
  { place: 'FRIDGE', keeps: { FRIDGE: 2 }, words: '옥수수' },
  { place: 'FRIDGE', keeps: { FRIDGE: 4 }, words: '완두콩 완두' },
  { place: 'FRIDGE', keeps: { FRIDGE: 14, PANTRY: 2 }, words: '사과' },
  { place: 'PANTRY', keeps: { PANTRY: 10, FRIDGE: 10 }, words: '귤 감귤 한라봉 천혜향 레드향 오렌지 레몬 라임 자몽' },
  { place: 'FRIDGE', keeps: { FRIDGE: 2 }, words: '딸기 블루베리 라즈베리 산딸기 체리' },
  { place: 'FRIDGE', keeps: { FRIDGE: 4 }, words: '포도 샤인머스캣 샤인머스켓 거봉 키위 참다래 수박 멜론 참외 복숭아 자두' },
  { place: 'FRIDGE', keeps: { FRIDGE: 3 }, words: '살구' },
  { place: 'PANTRY', keeps: { PANTRY: 3, FRIDGE: 2 }, words: '바나나' },
  { place: 'PANTRY', keeps: { PANTRY: 4, FRIDGE: 7 }, words: '망고' },
  { place: 'PANTRY', keeps: { PANTRY: 5 }, words: '파인애플' },
  { place: 'PANTRY', keeps: { FRIDGE: 4 }, words: '아보카도' },
  // Not in the tables, and not like anything there: where it goes only.
  { place: 'FRIDGE', words: '배 신고배 나주배 감 단감 홍시 석류 무화과 채소 야채 과일 샐러드 쌈무 도라지 더덕 고사리' },
];

/** Everything else, where only the place is known: most of it has a date printed on it. */
const others: readonly Kind[] = [
  { place: 'FRIDGE', words: '우유 두유 요구르트 요거트 야쿠르트 치즈 버터 마가린 생크림 휘핑크림 크림치즈 달걀 계란 메추리알 유정란 두부 순두부 연두부 유부 묵 도토리묵 '
    + '어묵 오뎅 맛살 게맛살 햄 소시지 소세지 비엔나 베이컨 김치 깍두기 소박이 겉절이 반찬 나물 무침 조림 장아찌 절임 젓갈 명란 단무지 피클 '
    + '고기 소고기 쇠고기 돼지고기 닭고기 오리고기 양고기 한우 한돈 삼겹살 목살 앞다리살 뒷다리살 갈비 갈비살 등심 안심 불고기 제육 국거리 다짐육 차돌박이 닭가슴살 닭다리 생닭 '
    + '생선 고등어 갈치 삼치 연어 조기 오징어 낙지 문어 주꾸미 새우 조개 바지락 홍합 굴 전복 꽃게 회 '
    + '고추장 된장 쌈장 마요네즈 케첩 케찹 머스타드 드레싱 잼 들기름 주스 쥬스 맥주 막걸리 생면 떡볶이떡 떡국떡 가래떡 밑반찬 푸딩' },
  { place: 'FREEZER', words: '아이스크림 아이스바 만두 얼음 핫도그 너겟 치킨너겟 돈가스 돈까스 동그랑땡 떡갈비 감자튀김 새우튀김 피자' },
  { place: 'PANTRY', words: '라면 컵라면 사발면 국수 소면 당면 파스타 스파게티 쌀 백미 현미 잡곡 찹쌀 보리 귀리 오트밀 콩 팥 밀가루 부침가루 튀김가루 빵가루 가루 전분 설탕 소금 '
    + '간장 식초 식용유 올리브유 카놀라유 포도씨유 참기름 맛술 액젓 육수 다시다 조미료 후추 참깨 통깨 통조림 옥수수캔 참치 참치캔 스팸 골뱅이 과자 빵 식빵 시리얼 커피 원두 녹차 홍차 차 '
    + '김 조미김 김밥김 미역 다시마 멸치 북어 황태 카레 짜장 햇반 즉석밥 견과 견과류 아몬드 호두 땅콩 초콜릿 초콜렛 사탕 젤리 껌 물엿 올리고당 말랭이 콜라 사이다 탄산수 생수 물 음료 음료수 꿀 소주 와인 분유' },
  { place: 'NONE', words: '휴지 화장지 두루마리휴지 물티슈 티슈 키친타월 키친타올 냅킨 세제 주방세제 세탁세제 섬유유연제 락스 표백제 샴푸 린스 트리트먼트 바디워시 비누 치약 칫솔 치실 면도기 로션 '
    + '건전지 배터리 전구 봉투 쓰레기봉투 종량제봉투 지퍼백 비닐 비닐봉지 위생백 위생장갑 랩 호일 종이컵 수세미 고무장갑 행주 걸레 마스크 기저귀 생리대 면봉 밴드 필터 사료 모래 방향제 탈취제 '
    + '테이프 볼펜 연필 공책 노트 양말 수건 장난감 우산 화분 선물' },
];

const guide = new Map<string, Kind>();
for (const kind of [...others, ...produce]) for (const word of kind.words.split(' ')) guide.set(word, kind);
/** The words above that name food: each has a picture of its own (foodPictures.ts). */
export const foodWords: readonly string[] = [...guide].filter(([, kind]) => kind.place !== 'NONE').map(([word]) => word);

/** Said of food that was frozen, dried or canned, or cut or cooked: how long the raw, whole one keeps does not hold. */
const frozen = /냉동|얼린/;
const dried = /건조|말린|마른|통조림|.캔$|^건(?=버섯|표고|고추|포도|미역|새우|과일)/;
const changed = /손질|다진|썬|썰은|자른|커팅|컷팅|슬라이스|채썬|절인|절단|데친|삶은|볶은|구운|찐|튀긴|익힌|조각|토막|깐 ?(?=양파|감자|고구마|생강)/;
/** What stands after a name without changing what it is: how much, from where, for what. */
const units = '개|봉|봉지|단|팩|통|망|판|모|병|캔|박스|상자|묶음|포기|송이|마리|근|줄|세트|입|구|매|장|포|포대|자루|롤|겹|알|톨|쪽|뿌리|손|조각|토막';
const qualifier = new RegExp(`^(?:\\D?(?:${units})|인분|한|두|세|네|다섯|열|반|대|중|소|특|상|왕|미니|대용량|소용량|리터|그램|킬로|유기농|무농약|친환경|저지방|무지방|저염|제로|캡형|리필|햇|흙|국산|수입|[a-z]{1,3}|.+(?:용|산))$`);
/** Of those, what says how much: it is about the name before it, and the others about the one after it. */
const amount = new RegExp(`^(?:[한두세네반몇]?(?:${units})|인분|한|두|세|네|반|하나|둘|셋|넷|다섯|여섯|일곱|여덟|아홉|열|몇|조금|리터|그램|킬로|kg|g|ml|l|ea|a{2,3})$`);

/** The words of a name, without numbers, signs and what is in brackets: "친환경 시금치(국내산) 200g" is 친환경, 시금치, g. */
const wordsOf = (title: string) => title.normalize('NFC').toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').split(/[^가-힣a-z]+/).filter(Boolean);
/** What is known of a word: that of its longest known ending, as the last part of a Korean compound says what it is (딸기우유 is milk). */
export function byEnding<T>(known: ReadonlyMap<string, T>, word: string): T | undefined {
  for (let length = word.length; length > 1; length -= 1) {
    const found = known.get(word.slice(-length));
    if (found !== undefined) return found;
  }
  // One letter says it only alone (무, 파, 김), but for bread, which ends the names of its kinds.
  return known.get(word) ?? (word.endsWith('빵') ? known.get('빵') : undefined);
}
/** The last word that is not about amount or origin, which is the thing itself: "우유 거품기" is not milk. */
const headOf = (words: readonly string[]) => [...words].reverse().find((word) => guide.has(word) || !qualifier.test(word));
export const mainWord = (title: string): string | undefined => headOf(wordsOf(title));

/** Whether `word` as it is is a name the app knows (방울토마토 is not, though it is known to be 토마토). */
export const isKnownName = (word: string) => guide.has(word);
/** S24-S: what one written word is: a thing the app knows, how much of one, something said of one, or null when it is not known. */
export function kindOfWord(word: string): 'THING' | 'AMOUNT' | 'ABOUT' | null {
  const words = wordsOf(word);
  if (words.some((part) => byEnding(guide, part))) return 'THING';
  if (/^\d/.test(word) || words.every((part) => amount.test(part))) return 'AMOUNT';
  return words.every((part) => qualifier.test(part)) ? 'ABOUT' : null;
}

/** The name without how much, from where and for what: "친환경 시금치 200g" and "시금치" are one thing. */
export function foodName(title: string): string {
  const words = wordsOf(title);
  return (words.filter((word) => guide.has(word) || !qualifier.test(word)).join(' ') || words.join(' ')) || title.trim();
}

/** What the name says: a place, or null when it says nothing sure, and the days it keeps in each place. */
export function guessFood(title: string): { place: PutPlace | null; keeps: Keeps } {
  const words = wordsOf(title);
  const head = headOf(words);
  const kind = head ? byEnding(guide, head) : undefined;
  const all = words.join(' ');
  if (kind?.place === 'NONE') return { place: 'NONE', keeps: {} };
  if (frozen.test(all)) return { place: 'FREEZER', keeps: {} };
  if (!kind) return { place: null, keeps: {} };
  if (words.some((word) => dried.test(word))) return { place: 'PANTRY', keeps: {} };
  // A potato or an onion that was peeled or cut no longer keeps outside the fridge.
  if (kind.keeps && changed.test(all)) return { place: 'FRIDGE', keeps: {} };
  return { place: kind.place, keeps: kind.keeps ?? {} };
}

/** A recommended last day, and how many days the kind usually keeps when that is known. */
export type Suggestion = { days: number | null; day: string };
/** How many days a thing usually keeps in `place`, or null when its name does not say. */
export const keepsFor = (title: string, place: FridgePlace): number | null => guessFood(title).keeps[place] ?? null;
/**
 * The day recommended for `title` in `place`, counted from the day it was bought, also when that day has passed: what was
 * bought a week ago is not fresh from the day it is written down. Null when the name does not say, or when nobody knows
 * the day it was bought (null): a printed date, or none, is then for the person to give.
 */
export function suggestDay(title: string, place: FridgePlace, boughtOn: string | null): Suggestion | null {
  const days = keepsFor(title, place);
  return days && boughtOn ? { days, day: addDays(boughtOn, days) } : null;
}
