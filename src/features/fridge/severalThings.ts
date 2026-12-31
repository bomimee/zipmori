import { guessFood, isKnownName, keepsFor, kindOfWord, suggestDay } from './foodGuide';
import { wrongUseBy, type FridgeDraft, type FridgeFood, type FridgePlace } from './fridge';
import { placeFor, type PutPlaces } from './putPlaces';

/*
 * S24-S: several things written in one go, "우유 건전지 치즈 간장", as people type or say them. The app only sees that
 * there may be several and asks (SplitQuestion.tsx): a name of two words, 딸기 우유, looks the same.
 */
/** How many letters fit the line when it may hold several names. */
export const severalLimit = 200;

/** What stands between two names. */
const link = /^(?:그리고|하고|이랑|랑|또|및|와|과|[&+])$/;
/** What ends a name when another follows: 우유랑 치즈. */
const particle = /(?:이랑|랑|하고|와|과)$/;
/** What a thing is made into: with the name before it, it is one thing. */
const dish = /^(?:무침|조림|볶음|장아찌|절임|찜|구이|튀김|가루|말랭이|통조림|캔|찌개|전골|소스|면|믹스|재료)$/;
/** The same, only of a vegetable or fruit: 딸기 잼, but 버터 and 잼. */
const pressed = /^(?:잼|주스|쥬스)$/;
const meat = /(?:고기|한우|한돈)$/;
const cut = /^(?:국거리|불고기|등심|안심|목살|삼겹살|앞다리살|뒷다리살|갈비|갈비살|제육|다짐육|차돌박이)$/;
/** Whether two words that stand together are one name written apart: 돼지 고기, 멸치 볶음, 소고기 국거리. */
const areOne = (word: string, next: string) => isKnownName(`${word}${next}`) || dish.test(next) || (meat.test(word) && cut.test(next))
  || (pressed.test(next) && Object.keys(guessFood(word).keeps).length > 0);
/** Words that are no name themselves and say something of the one after them: a maker, a place, how or for whom it is. */
const before = new RegExp(`^(?:${[
  '서울 매일 남양 연세 빙그레 덴마크 상하 풀무원 종가 종가집 비비고 오뚜기 농심 삼양 팔도 청정원 샘표 해찬들 동원 사조 백설 하림 목우촌 롯데 해태 오리온 크라운 맥심 칠성 코카 펩시',
  '제주 해남 의성 성주 강원도 국내 냉동 냉장 건조 말린 얼린 생 건 찐 군 구운 삶은 볶은 다진 간 깐 썬 손질 훈제 방울 삼각 초코 바닐라 플레인 통 새 큰',
  '무항생제 동물복지 방목 무가당 무설탕 저당',
  '검정 흰 하얀 빨간 파란 노란 초록 주방 부엌 화장실 욕실',
  '엄마 아빠 아이 아기 애들 할머니 할아버지 강아지 고양이',
].join(' ').split(' ').join('|')})$|(?:은|는|한|운|맛|콤)$`);

/** The names in a line without commas, or none when too little of it is known to tell. */
function namesIn(line: string): string[] {
  const things: { words: string[]; known: boolean; open: boolean }[] = [];
  // What is said of a name that is still to come.
  let ahead: string[] = [];
  // What is in brackets belongs to the word it stands at.
  for (const word of line.match(/(?:\([^)]*\)|\[[^\]]*\]|\S)+/g) ?? []) {
    const last = things.at(-1);
    if (link.test(word)) {
      if (last) last.open = false;
      continue;
    }
    const stem = word.replace(particle, '');
    const ends = stem !== word && kindOfWord(stem) === 'THING';
    const name = ends ? stem : word;
    const kind = kindOfWord(name);
    if (last && !ahead.length) {
      if (kind === 'AMOUNT') {
        last.words.push(name);
        last.open = false;
        continue;
      }
      if (last.open && areOne(last.words.at(-1)!, name)) {
        last.words.push(name);
        last.known = true;
        last.open = !ends;
        continue;
      }
    }
    if (kind === 'AMOUNT' || kind === 'ABOUT' || (kind === null && before.test(name))) {
      ahead.push(name);
      continue;
    }
    things.push({ words: [...ahead, name], known: kind === 'THING', open: !ends });
    ahead = [];
  }
  things.at(-1)?.words.push(...ahead);
  const known = things.filter((thing) => thing.known).length;
  // A name the app does not know is one more thing only among more that it knows.
  return known > 1 && things.length - known < known ? things.map(({ words }) => words.join(' ')) : [];
}

/**
 * The names in what was written, when there are several; none when it looks like one thing. Commas say it for sure, also
 * between names the app does not know. A name written twice counts once.
 */
export function splitNames(written: string): string[] {
  const line = written.normalize('NFC');
  // Not the comma of 1,000ml or one in brackets.
  const parts = (line.match(/(?:\([^)]*\)|\[[^\]]*\]|,(?=\d)|[^,，、;])+/g) ?? []).map((part) => part.trim()).filter(Boolean);
  const names = parts.length > 1 ? parts : namesIn(parts[0] ?? '');
  const each = [...new Map(names.map((name) => [name.toLowerCase(), name])).values()];
  return each.length > 1 ? each : [];
}

/** What is often made of, or tastes of, the thing named before it: 배추 김치, 딸기 우유, 치즈 피자. */
const madeOf = /(?:김치|우유|요거트|요구르트|아이스크림|빵|과자|만두|피자|라면|국수|돈까스|햄|소시지|어묵|참치|식초|전분|쌀|^차)(?= |$)/;
/**
 * S24-T: the names in a line that was kept as one, when a button to part it belongs beside it for as long as it is there.
 * Unlike while it is being written, a pair that may well be one thing is left alone unless more than a blank parts it.
 */
export function namesKept(title: string): string[] {
  const names = splitNames(title);
  const pair = names.length === 2 && names.join(' ') === title.normalize('NFC').trim().replace(/\s+/g, ' ');
  return pair && madeOf.test(names[1]) ? [] : names;
}

/**
 * Each of several things as it goes in the fridge: where this person put it before or its name says, else the place that
 * was chosen, and with the date recommended for it. A date the person gave was given for all of them and stays on each.
 * What is no food was still put here by the person: it is outside the fridge.
 */
export function foodsOf(names: readonly string[], { place, useBy, suggested, boughtOn }: Omit<FridgeDraft, 'title'>, kept: PutPlaces): FridgeFood[] {
  const given = suggested || wrongUseBy(useBy) ? '' : useBy.trim();
  return names.map((title) => {
    const known = placeFor(title, kept);
    const goes: FridgePlace = known === null ? place : known === 'NONE' ? 'PANTRY' : known;
    const bought = keepsFor(title, goes) === null ? null : boughtOn;
    const day = given || (suggestDay(title, goes, bought)?.day ?? null);
    return { title, place: goes, useBy: day, suggested: !given && day !== null, boughtOn: bought };
  });
}
