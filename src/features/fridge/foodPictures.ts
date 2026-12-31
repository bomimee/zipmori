import { byEnding, mainWord } from './foodGuide';
import { placeEmoji, type FridgePlace } from './fridge';

/** S24-P, S24-Q: what has no emoji, or none that looks like it, is drawn in the app (FoodPicture.tsx). */
export type FoodDrawing =
  | 'spinach' | 'scallion' | 'radish' | 'napa' | 'cabbage' | 'sprouts' | 'zucchini' | 'chives' | 'perilla' | 'pumpkin' | 'mushroom' | 'ginger' | 'pea' | 'beet' | 'root'
  | 'lotus' | 'asparagus' | 'celery' | 'pear' | 'persimmon' | 'chamoe' | 'pomegranate' | 'fig' | 'kimchi' | 'tofu' | 'friedTofu' | 'jelly' | 'yogurt' | 'sausage' | 'ham'
  | 'crabstick' | 'ricecake' | 'laver' | 'seaweed' | 'beans' | 'sack' | 'redPaste' | 'brownPaste' | 'jam' | 'oil' | 'soySauce' | 'ketchup' | 'mayonnaise'
  | 'gimbap' | 'bibimbap';
export type FoodPictureOf = { emoji: string } | { drawing: FoodDrawing };

/** Each emoji is of Unicode 13 or before, which phones since Android 11 have. */
const emojis: Record<string, string> = {
  '🥬': '상추 로메인 쌈채소 쌈야채 양상추 청경채', '🌿': '고수 파슬리 바질 민트 로즈마리 허브 미나리 쑥갓 고사리', '🌱': '새싹 새싹채소 어린잎',
  '🥗': '샐러드 샐러드채소 샐러드야채 양배추샐러드 채소 야채', '🥦': '브로콜리 콜리플라워 컬리플라워', '🧅': '양파', '🧄': '마늘', '🥕': '당근', '🥔': '감자', '🍠': '고구마 말랭이',
  '🥒': '오이 피클', '🌶️': '고추', '🫑': '피망 파프리카', '🍅': '토마토', '🍆': '가지', '🌽': '옥수수',
  '🍎': '사과 과일', '🍊': '귤 감귤 한라봉 천혜향 레드향 오렌지 자몽', '🍋': '레몬 라임', '🍓': '딸기 산딸기 라즈베리', '🫐': '블루베리', '🍒': '체리', '🍇': '포도 샤인머스캣 샤인머스켓 거봉',
  '🥝': '키위 참다래', '🍉': '수박', '🍈': '멜론', '🍑': '복숭아 자두 살구', '🍌': '바나나', '🥭': '망고', '🍍': '파인애플', '🥑': '아보카도',
  '🥛': '우유 두유 생크림 휘핑크림', '🧀': '치즈 크림치즈', '🧈': '버터 마가린', '🥚': '달걀 계란 메추리알 유정란', '🍮': '푸딩',
  '🥩': '고기 소고기 쇠고기 돼지고기 양고기 한우 한돈 목살 앞다리살 뒷다리살 등심 안심 불고기 제육 국거리 다짐육 차돌박이', '🥓': '삼겹살 베이컨', '🍖': '갈비 갈비살 떡갈비 동그랑땡 돈가스 돈까스',
  '🍗': '닭고기 오리고기 닭가슴살 닭다리 생닭 너겟 치킨너겟 치킨',
  '🐟': '생선 고등어 갈치 삼치 연어 조기 참치 멸치 북어 황태', '🦑': '오징어', '🐙': '낙지 문어 주꾸미', '🦐': '새우', '🦪': '조개 바지락 홍합 굴 전복', '🦀': '꽃게', '🍣': '회 초밥',
  '🍢': '어묵 오뎅', '🍱': '반찬 밑반찬 나물 무침 볶음 조림 장아찌 절임 젓갈 명란 단무지 도시락', '🍲': '찌개 전골 김치찌개 된장찌개 미역국 된장국 갈비탕 곰탕 설렁탕 삼계탕 육수',
  '🥟': '만두', '🌭': '핫도그', '🍕': '피자', '🍟': '감자튀김', '🍤': '새우튀김', '🍨': '아이스크림', '🍦': '아이스바', '🧊': '얼음',
  '🍜': '라면 컵라면 사발면 국수 소면 당면 생면', '🍝': '파스타 스파게티 파스타면 스파게티면', '🍚': '햇반 즉석밥 볶음밥', '🍙': '삼각김밥 주먹밥', '🥪': '샌드위치', '🌾': '쌀 백미 현미 잡곡 찹쌀 보리 귀리', '🥣': '오트밀 시리얼',
  '🍛': '카레 짜장', '🥫': '통조림 옥수수캔 참치캔 스팸 골뱅이 토마토소스 스파게티소스 파스타소스 미트소스', '🍞': '빵 식빵', '🍰': '케이크', '🍪': '과자 쿠키', '🍫': '초콜릿 초콜렛', '🍬': '사탕 젤리 껌',
  '🥜': '견과 견과류 아몬드 땅콩', '🌰': '호두', '🧂': '소금 설탕 조미료 다시다 후추 참깨 통깨', '🍯': '꿀 물엿 올리고당',
  '🧃': '주스 쥬스', '🥤': '콜라 사이다 탄산수 음료 음료수', '💧': '물 생수', '☕': '커피 원두', '🍵': '차 녹차 홍차', '🍺': '맥주', '🍶': '막걸리 소주 맛술', '🍷': '와인', '🍼': '분유',
};
const drawings: Record<FoodDrawing, string> = {
  spinach: '시금치 근대 아욱 열무 참나물 취나물 돌나물 냉이 비름 케일', scallion: '대파 쪽파 실파 파', radish: '무 무우 알타리 총각무 쌈무', napa: '배추 알배추 알배기 쌈배추 얼갈이 봄동',
  cabbage: '양배추 적채 방울양배추', sprouts: '콩나물 숙주 숙주나물', zucchini: '애호박 주키니 쥬키니 풋호박', chives: '부추 달래', perilla: '깻잎', pumpkin: '단호박 늙은호박 밤호박 둥근호박',
  mushroom: '버섯 팽이 새송이 느타리 양송이 표고', ginger: '생강', pea: '완두콩 완두 그린빈 줄기콩 껍질콩', beet: '비트 콜라비 순무', root: '우엉 도라지 더덕', lotus: '연근',
  asparagus: '아스파라거스', celery: '셀러리 샐러리',
  pear: '배 신고배 나주배', persimmon: '감 단감 홍시', chamoe: '참외', pomegranate: '석류', fig: '무화과',
  kimchi: '김치 깍두기 소박이 겉절이 묵은지', tofu: '두부 순두부 연두부', friedTofu: '유부', jelly: '묵 도토리묵', yogurt: '요구르트 요거트 야쿠르트', sausage: '소시지 소세지 비엔나', ham: '햄',
  crabstick: '맛살 게맛살', ricecake: '떡 떡볶이떡 떡국떡 가래떡', laver: '김 조미김 김밥김', seaweed: '미역 다시마', beans: '콩 팥', sack: '밀가루 부침가루 튀김가루 빵가루 가루 전분',
  redPaste: '고추장', brownPaste: '된장 쌈장', jam: '잼', oil: '들기름 참기름 식용유 올리브유 카놀라유 포도씨유', soySauce: '간장 식초 액젓', ketchup: '케첩 케찹', mayonnaise: '마요네즈 머스타드 드레싱',
  gimbap: '김밥', bibimbap: '비빔밥',
};
/** S24-Q: what else is bought for a home, where an emoji looks like it. */
const goods: Record<string, string> = {
  '🧻': '휴지 화장지 티슈 키친타월 키친타올 냅킨', '🧴': '세제 섬유유연제 락스 표백제 샴푸 린스 트리트먼트 바디워시 로션', '🧼': '비누', '🪥': '칫솔 치약', '🪒': '면도기', '🧽': '수세미',
  '🧤': '고무장갑 위생장갑', '😷': '마스크', '🔋': '건전지 배터리', '💡': '전구', '🐾': '사료', '🖊️': '볼펜', '✏️': '연필', '📓': '공책 노트', '🧦': '양말', '🧸': '장난감', '🌂': '우산', '🪴': '화분', '🎁': '선물',
};
/** On the shopping list, for a name that says nothing known: a bag, which is not taken for the thing itself. */
const bag = '🛍️';

const pictures = new Map<string, FoodPictureOf>();
const ofGoods = new Map<string, FoodPictureOf>();
for (const [table, known] of [[emojis, pictures], [goods, ofGoods]] as const) {
  for (const [emoji, words] of Object.entries(table)) for (const word of words.split(' ')) known.set(word, { emoji });
}
for (const [drawing, words] of Object.entries(drawings)) for (const word of words.split(' ')) pictures.set(word, { drawing: drawing as FoodDrawing });

/**
 * The picture of what the name says it is, also of what is no food, which someone may keep there (S24-S). With a name that
 * says nothing known it is that of the place it is in; a thing in no place is one to buy, and is a bag then.
 */
export function foodPicture(title: string, place?: FridgePlace): FoodPictureOf {
  const word = mainWord(title) ?? '';
  return byEnding(pictures, word) ?? byEnding(ofGoods, word) ?? { emoji: place ? placeEmoji(place) : bag };
}
