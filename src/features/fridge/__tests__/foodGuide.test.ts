import type { FridgePlace } from '../fridge';
import { foodName, guessFood, keepsFor, suggestDay, type PutPlace } from '../foodGuide';

const placeOf = (title: string) => guessFood(title).place;
const today = '2027-01-04';

test.each<[PutPlace | null, string]>([
  ['FRIDGE', '우유|서울우유 1L|딸기우유|유기농 저지방 우유 900ml 두 팩|우유 저지방|두부 부침용|계란 30구|달걀 한 판|배추김치|오이소박이|깻잎무침|돼지고기 앞다리살|삼겹살 구이용 600g|삼겹살 2인분|고등어 한 손|갈치 네 토막|새우|고추장|토마토 케첩'],
  ['FRIDGE', '시금치|친환경 시금치(국내산) 200g|대파 한 단|깐대파|콩나물 1봉지|방울토마토|대추방울토마토 750g|새송이버섯|애호박|청양고추|쌈채소|수박 반 통|수박 두 조각|마늘 10쪽|대파 3뿌리|나주배|사과 5개'],
  ['FREEZER', '만두|냉동만두|냉동 블루베리|냉동새우|아이스크림'],
  ['PANTRY', '감자|햇감자 2kg|양파 3kg 망|호박고구마|단호박|바나나 한 송이|귤 한 박스|제주산 감귤|쌀 10kg|쌀국수|라면 5개입|파스타|김|참치캔|고추가루|건고추|건표고버섯|고구마 말랭이|옥수수 통조림|생수 2L|콜라 제로|식빵|마늘빵|건포도|포도씨유'],
  ['NONE', '휴지|두루마리 휴지 30롤|화장지 3겹 24롤|물티슈 캡형 100매|건전지 AA|배터리|세탁세제|공기청정기 필터|강아지 사료|고양이 모래|냉동용 지퍼백'],
  // Better asked than guessed: another thing that only has the word in it, or a word the guide does not know.
  // So is a word that only ends in a one-letter name (무, 차).
  [null, '크리스마스 나무|장난감 기차|우유 거품기|무선 이어폰|양파링|바나나킥|사과즙|딸기 케이크|나뭇가지 장식|이불|책|간식|apple|100|'],
])('S24-J-A the name alone says where a thing goes: %s', (place, titles) => {
  expect(titles.split('|').map((title) => [title, placeOf(title)])).toEqual(titles.split('|').map((title) => [title, place]));
});

// The days the sources give, the least and the most of them together (docs/FRIDGE_DB.md).
const sources: Record<string, Partial<Record<FridgePlace, [number, number]>>> = {
  상추: { FRIDGE: [3, 7] }, 양상추: { FRIDGE: [7, 14] }, 시금치: { FRIDGE: [1, 7] }, 청경채: { FRIDGE: [2, 3] }, 고수: { FRIDGE: [7, 7] }, 바질: { FRIDGE: [7, 10] },
  양배추: { FRIDGE: [7, 14] }, 브로콜리: { FRIDGE: [3, 5] }, 콜리플라워: { FRIDGE: [3, 5] }, 방울양배추: { FRIDGE: [3, 5] }, 쪽파: { FRIDGE: [3, 14] }, 대파: { FRIDGE: [7, 14] },
  양파: { PANTRY: [14, 28], FRIDGE: [30, 31] }, 마늘: { FRIDGE: [7, 14], PANTRY: [30, 31] }, 생강: { FRIDGE: [7, 14], PANTRY: [1, 2] }, 당근: { FRIDGE: [7, 21] },
  무: { FRIDGE: [7, 14] }, 셀러리: { FRIDGE: [7, 14] }, 비트: { FRIDGE: [7, 14] }, 감자: { PANTRY: [7, 60], FRIDGE: [7, 14] }, 고구마: { PANTRY: [14, 21] },
  단호박: { PANTRY: [7, 90], FRIDGE: [14, 14] }, 애호박: { FRIDGE: [2, 5] }, 오이: { FRIDGE: [4, 7] }, 피망: { FRIDGE: [4, 5] }, 토마토: { FRIDGE: [2, 6] }, 가지: { FRIDGE: [3, 4] },
  아스파라거스: { FRIDGE: [3, 4] }, 표고버섯: { FRIDGE: [2, 3] }, 옥수수: { FRIDGE: [1, 2] }, 완두콩: { FRIDGE: [3, 5] }, 사과: { FRIDGE: [7, 30], PANTRY: [1, 2] },
  귤: { PANTRY: [10, 14], FRIDGE: [7, 14] }, 딸기: { FRIDGE: [1, 3] }, 체리: { FRIDGE: [1, 2] }, 포도: { FRIDGE: [3, 7] }, 키위: { FRIDGE: [3, 4] }, 멜론: { FRIDGE: [3, 4] },
  복숭아: { FRIDGE: [3, 4] }, 자두: { FRIDGE: [3, 4] }, 살구: { FRIDGE: [2, 3] }, 바나나: { PANTRY: [2, 3], FRIDGE: [2, 2] }, 망고: { PANTRY: [3, 5], FRIDGE: [7, 7] },
  파인애플: { PANTRY: [5, 7] }, 아보카도: { FRIDGE: [3, 5] },
};
test('S24-J-A how long a vegetable or fruit keeps is what the sources say, in each place they speak of', () => {
  for (const [title, ranges] of Object.entries(sources)) {
    const { keeps } = guessFood(title);
    expect([title, Object.keys(keeps).sort()]).toEqual([title, Object.keys(ranges).sort()]);
    for (const [place, [least, most]] of Object.entries(ranges)) {
      const days = keeps[place as FridgePlace]!;
      expect([title, place, days >= least && days <= most]).toEqual([title, place, true]);
    }
  }
});

test('S24-J-A no days are said of what has a printed date, of what is frozen, dried, cut or cooked, or of what is not known', () => {
  for (const title of ['우유', '두부', '달걀', '만두', '쌀', '삼겹살', '휴지', '이불', '냉동 블루베리', '냉동 브로콜리', '건표고버섯', '말린 고추', '옥수수 통조림', '참치캔', '손질 배추', '다진 마늘',
    '자른 수박', '수박 두 조각', '썬 양파', '깐 감자', '배', '단감', '샐러드', '시금치나물', '배추김치', '딸기우유', '']) {
    expect([title, guessFood(title).keeps]).toEqual([title, {}]);
  }
  // Cut or peeled it does not stay outside the fridge either.
  expect(['깐 양파', '깐감자', '썬 양파', '자른 바나나'].map(placeOf)).toEqual(['FRIDGE', 'FRIDGE', 'FRIDGE', 'FRIDGE']);
});

test('S24-J-A the day is counted from the day it was bought, in the place it goes to; S24-K-B also when it has passed', () => {
  expect(suggestDay('시금치', 'FRIDGE', today)).toEqual({ days: 3, day: '2027-01-07' });
  expect(suggestDay('친환경 시금치 200g', 'FRIDGE', '2027-01-03')).toEqual({ days: 3, day: '2027-01-06' });
  expect(suggestDay('시금치', 'FRIDGE', '2026-12-28')).toEqual({ days: 3, day: '2026-12-31' });
  expect([suggestDay('양파', 'PANTRY', today)?.day, suggestDay('양파', 'FRIDGE', today)?.day]).toEqual(['2027-01-25', '2027-02-03']);
  expect([suggestDay('시금치', 'FREEZER', today), suggestDay('시금치', 'PANTRY', today), suggestDay('우유', 'FRIDGE', today), suggestDay('', 'FRIDGE', today)]).toEqual([null, null, null, null]);
  // Nobody knows the day: none is made up.
  expect(suggestDay('시금치', 'FRIDGE', null)).toBeNull();
  expect([keepsFor('시금치', 'FRIDGE'), keepsFor('시금치', 'FREEZER'), keepsFor('우유', 'FRIDGE')]).toEqual([3, null, null]);
});

test('S24-J-A a thing keeps its name whatever amount, origin or use is written with it', () => {
  for (const title of ['시금치', '친환경 시금치 200g', '시금치 두 뿌리', '시금치(국내산)', ' 시금치 한 단 ', '시금치 [특가] 2봉']) expect([title, foodName(title)]).toEqual([title, '시금치']);
  expect(foodName('돼지고기 앞다리살 600g')).toBe('돼지고기 앞다리살');
  // Nothing but amounts, or no letters at all, is still a name.
  expect([foodName('한 박스'), foodName(' 100 '), foodName('Kiri Cream')]).toEqual(['한 박스', '100', 'kiri cream']);
});
