import { foodWords } from '../foodGuide';
import { foodPicture, type FoodPictureOf } from '../foodPictures';
import { fridgePlaces, placeEmoji } from '../fridge';

const say = (picture: FoodPictureOf) => ('emoji' in picture ? picture.emoji : picture.drawing);
const inFridge = (title: string) => say(foodPicture(title, 'FRIDGE'));

test('S24-P each food has its own look, however its name is written', () => {
  const said: Record<string, string> = {
    '시금치': 'spinach', '친환경 시금치(국내산) 200g': 'spinach', '오이': '🥒', '백오이 3개': '🥒', '상추': '🥬', '대파 한 단': 'scallion', '파': 'scallion', '양파': '🧅', '무': 'radish',
    '배추': 'napa', '양배추 반 통': 'cabbage', '애호박': 'zucchini', '단호박': 'pumpkin', '새송이버섯': 'mushroom', '콩나물': 'sprouts', '당근': '🥕', '방울토마토': '🍅', '방울양배추': 'cabbage',
    '우유': '🥛', '서울우유 1L': '🥛', '딸기우유': '🥛', '딸기': '🍓', '치즈': '🧀', '치즈케이크': '🍰', '그릭요거트': 'yogurt', '무항생제 유정란': '🥚',
    '두부 한 모': 'tofu', '배추김치': 'kimchi', '김치만두': '🥟', '김치찌개': '🍲', '김': 'laver', '한돈 삼겹살 600g': '🥓', '소고기 국거리': '🥩', '훈제 닭가슴살': '🍗', '고등어': '🐟',
    '참치캔': '🥫', '고추': '🌶️', '고추장': 'redPaste', '크림빵': '🍞', '토마토케첩': 'ketchup',
  };
  for (const [title, picture] of Object.entries(said)) expect([title, inFridge(title)]).toEqual([title, picture]);
});

test('S24-P every food the app knows by name has a picture that does not depend on its place', () => {
  expect(foodWords.length).toBeGreaterThan(250);
  const without = foodWords.filter((word) => new Set(fridgePlaces.map(({ value }) => say(foodPicture(word, value)))).size > 1);
  expect(without).toEqual([]);
});

test('S24-P only what looks like lettuce is shown as lettuce, and a name that says nothing shows its place', () => {
  expect(foodWords.filter((word) => inFridge(word) === '🥬').sort()).toEqual(['로메인', '상추', '쌈야채', '쌈채소', '양상추', '청경채'].sort());
  for (const { value } of fridgePlaces) for (const title of ['엄마가 부탁한 그것', '우유 거품기', '???', '']) expect([title, say(foodPicture(title, value))]).toEqual([title, placeEmoji(value)]);
  expect(fridgePlaces.map(({ emoji }) => emoji)).toEqual(['🧊', '❄️', '🥫']);
});

test('S24-Q a thing to buy that is no food has its own look where there is one, and else a bag, never another thing', () => {
  const toBuy = (title: string) => say(foodPicture(title));
  const said: Record<string, string> = {
    '우유 2개': '🥛', '시금치 한 단': 'spinach', '두루마리휴지 30롤': '🧻', '물티슈': '🧻', '주방세제': '🧴', '비누': '🧼', '칫솔': '🪥', 'AA 건전지 4개': '🔋', 'LED 전구': '💡', '수세미': '🧽', '고양이 사료': '🐾',
    '정수기 필터': '🛍️', '우유 거품기': '🛍️', '쓰레기봉투 20L': '🛍️', '엄마가 부탁한 그것': '🛍️', '???': '🛍️', '': '🛍️',
  };
  for (const [title, picture] of Object.entries(said)) expect([title, toBuy(title)]).toEqual([title, picture]);
  // Food looks the same on the list and in the fridge.
  expect(foodWords.filter((word) => toBuy(word) !== inFridge(word))).toEqual([]);
});

test('S24-S what is no food keeps its picture when it is kept with the food', () => {
  for (const { value } of fridgePlaces) for (const [title, picture] of [['건전지', '🔋'], ['주방 세제', '🧴'], ['우유', '🥛']]) expect([title, say(foodPicture(title, value))]).toEqual([title, picture]);
});
