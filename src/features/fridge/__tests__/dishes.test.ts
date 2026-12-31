import { dishes, dishesFor, ingredientsOf, recipeSearchUrl } from '../dishes';
import { foodPicture } from '../foodPictures';
import type { FridgeItem } from '../fridge';

const food = (title: string, days: number | null = null, rest: Partial<FridgeItem> = {}): FridgeItem => ({
  id: title, title, place: 'FRIDGE', use_by: days === null ? null : '2027-01-01', days_left: days, version: 1, suggested: false, days_kept: null, bought_on: null, ...rest,
});
const names = (found: { dish: { name: string } }[]) => found.map(({ dish }) => dish.name);

test('the name of a thing says which ingredient it is, however it is written', () => {
  const said: Record<string, string> = {
    '김치': '김치', '배추김치 1kg': '김치', '묵은지': '김치', '계란 한 판': '달걀', '무항생제 유정란': '달걀', '국산콩 두부 (찌개용)': '두부', '연두부': '순두부', '순두부': '순두부',
    '한돈 삼겹살 600g': '돼지고기', '돼지 등심': '돼지고기', '돼지고기 앞다리살': '돼지고기', '한우 국거리': '소고기', '소 불고기': '소고기', '닭 안심': '닭고기', '훈제 닭가슴살': '닭가슴살', '생닭': '닭고기',
    '참치캔': '참치', '참치 통조림': '참치', '살코기 참치 캔 3개': '참치', '스팸': '햄', '비엔나 소시지': '소시지', '냉동 새우': '새우', '황태채': '북어', '쪽파': '대파', '대파 한 단': '대파', '무': '무', '무농약 새송이버섯': '버섯', '양배추 반 통': '양배추',
    '알배추': '배추', '늙은호박': '단호박', '애호박': '애호박', '방울토마토': '토마토', '스파게티면': '파스타면', '토마토소스': '토마토소스', '우리밀 식빵': '식빵', '그릭요거트': '요구르트', '깐 양파': '양파',
  };
  for (const [title, name] of Object.entries(said)) expect([title, ingredientsOf(title)]).toEqual([title, [name]]);
  expect(ingredientsOf('가래떡')).toEqual(['떡볶이떡', '떡국떡']);
});

test('what is made of an ingredient, cooked already or something else is not that ingredient', () => {
  for (const title of ['두부과자', '감자칩', '감자튀김', '김치전', '새우깡', '양파링', '삶은 달걀', '구운 김', '찐 고구마', '방울양배추', '크림치즈', '크림파스타소스', '건새우', '돼지고기 장조림', '토마토케첩', '고추장', '등심', '갈비', '세제', '엄마가 부탁한 그것', '']) {
    expect([title, ingredientsOf(title)]).toEqual([title, []]);
  }
  // The kind of dumpling is not what it is.
  expect(ingredientsOf('김치만두')).toEqual(['만두']);
});

test('every dish of the table is made of ingredients of the table, once each', () => {
  expect(new Set(names(dishes.map((dish) => ({ dish })))).size).toBe(dishes.length);
  expect(dishes.length).toBeGreaterThan(70);
  for (const { name, needs, better } of dishes) {
    const all = [...needs.flatMap((need) => need.split('/')), ...better];
    expect([name, needs.length > 0, new Set(all).size]).toEqual([name, true, all.length]);
    // Each is known by the very name it is shown and written on the shopping list with.
    for (const one of all) expect([name, one, ingredientsOf(one).includes(one)]).toEqual([name, one, true]);
  }
});

test('S24-Q every dish and every ingredient has a picture of its own, not the bag of a thing that is not known', () => {
  const look = (title: string) => Object.values(foodPicture(title))[0];
  const all = new Set(dishes.flatMap(({ needs, better, look: food }) => [...needs.flatMap((need) => need.split('/')), ...better, food]));
  expect(all.size).toBeGreaterThan(50);
  expect([...all].filter((name) => look(name) === '🛍️')).toEqual([]);
  const said: Record<string, string> = {
    시금치된장국: 'spinach', 콩나물국: 'sprouts', 김치찌개: 'kimchi', 된장찌개: '🍲', 부대찌개: 'ham', 떡국: 'ricecake', 만둣국: '🥟', 달걀말이: '🥚', 두부조림: 'tofu', 오징어볶음: '🦑', 가지볶음: '🍆', 오이무침: '🥒',
    카레라이스: '🍛', 김밥: 'gimbap', 비빔밥: 'bibimbap', '참치 비빔밥': 'bibimbap', 잔치국수: '🍜', '크림 스파게티': '🍝', '햄치즈 샌드위치': '🥪', '달걀 샌드위치': '🥪', '달걀 토스트': '🍞',
    '닭가슴살 샐러드': '🥗', '토마토 샐러드': '🥗', 감자샐러드: '🥔', '과일 요구르트': 'yogurt',
  };
  const pictures = new Map(dishes.map((dish) => [dish.name, look(dish.look)]));
  for (const [name, picture] of Object.entries(said)) expect([name, pictures.get(name)]).toEqual([name, picture]);
});

test('a dish can be made when all it needs is there, or any of what would do; with one thing missing it is nearly there', () => {
  const { ready, nearly } = dishesFor([food('김치'), food('참치캔'), food('쌀')]);
  expect(names(ready)).toContain('김치찌개');
  const stew = ready.find(({ dish }) => dish.name === '김치찌개')!;
  expect(stew.have.map(({ title }) => title)).toEqual(['김치', '참치캔']);
  expect([stew.missing, stew.better]).toEqual([null, ['두부', '대파', '양파']]);
  expect(nearly.find(({ dish }) => dish.name === '두부김치')!.missing).toEqual(['두부']);
  // What goes well in it and is there is used too, and is not among what would make it better.
  const richer = dishesFor([food('김치'), food('참치캔'), food('두부')]).ready.find(({ dish }) => dish.name === '김치찌개')!;
  expect([richer.have.map(({ title }) => title), richer.better]).toEqual([['김치', '참치캔', '두부'], ['대파', '양파']]);
  // Any of these would do for it.
  expect(dishesFor([food('김치')]).nearly.find(({ dish }) => dish.name === '김치찌개')!.missing).toEqual(['돼지고기', '참치', '햄']);
  // Two missing, or all of it, is not offered.
  expect(names(dishesFor([food('당면')]).nearly)).not.toContain('감자수제비');
  expect(names(dishesFor([food('두부')]).nearly)).not.toContain('시금치나물');
  expect(names(dishesFor([food('양파')]).nearly)).not.toContain('잡채');
  expect(names(dishesFor([food('양파'), food('당근')]).nearly)).toContain('잡채');
  expect(dishesFor([])).toEqual({ ready: [], nearly: [] });
  expect(dishesFor([food('세제'), food('쌀')])).toEqual({ ready: [], nearly: [] });
});

test('what uses up food to eat first comes first, then what uses the most; what is past its printed date is not counted on', () => {
  const spinach = food('시금치', -1, { suggested: true });
  const { ready } = dishesFor([spinach, food('콩나물', 9), food('달걀', 20), food('두부')]);
  expect(names(ready).slice(0, 2)).toEqual(['비빔밥', '시금치된장국']);
  expect(ready[0].first).toEqual([spinach]);
  expect(ready.at(-1)!.first).toEqual([]);
  // Among those that use nothing to eat first the ones that use more of the fridge are in front.
  const rest = ready.filter(({ first }) => !first.length).map(({ have }) => have.length);
  expect(rest).toEqual([...rest].sort((one, other) => other - one));
  expect(dishesFor([food('시금치', -1)]).ready).toEqual([]);
  // Of two of a kind the first of the list is used, which is the one to eat first.
  expect(dishesFor([food('두부 한 모', 1), food('두부', 8)]).ready[0].have.map(({ title }) => title)).toEqual(['두부 한 모']);
});

test('the search for how it is made says the name of the dish alone', () => {
  expect(recipeSearchUrl('김치찌개')).toBe(`https://www.youtube.com/results?search_query=${encodeURIComponent('김치찌개 만드는 법')}`);
});
