// S23-K: a picture on a task (TSK002_Picture), so that a child who does not read yet knows a task by it. The server
// keeps the picture's name from this set (migration 42); the app shows its emoji, and its word where it is chosen.
export const taskPictures = [
  'BROOM', 'SPONGE', 'TOILET', 'DISHES', 'COOK', 'LAUNDRY', 'CLOTHES', 'BED', 'TRASH', 'RECYCLE', 'PLANT', 'PET',
  'SHOPPING', 'MONEY', 'BATH', 'TOOTH', 'MEDICINE', 'STUDY', 'BOOK', 'TOY', 'SHOES', 'EXERCISE', 'CAR', 'REPAIR', 'STAR',
] as const;
export type TaskPicture = (typeof taskPictures)[number];

const faces: Record<TaskPicture, { emoji: string; word: string }> = {
  BROOM: { emoji: '🧹', word: '청소' }, SPONGE: { emoji: '🧽', word: '닦기' }, TOILET: { emoji: '🚽', word: '화장실' },
  DISHES: { emoji: '🍽️', word: '설거지' }, COOK: { emoji: '🍳', word: '요리' }, LAUNDRY: { emoji: '🧺', word: '빨래' },
  CLOTHES: { emoji: '👕', word: '옷' }, BED: { emoji: '🛏️', word: '이불' }, TRASH: { emoji: '🗑️', word: '쓰레기' },
  RECYCLE: { emoji: '♻️', word: '분리수거' }, PLANT: { emoji: '🪴', word: '화분' }, PET: { emoji: '🐶', word: '반려동물' },
  SHOPPING: { emoji: '🛒', word: '장보기' }, MONEY: { emoji: '💰', word: '돈' }, BATH: { emoji: '🛁', word: '씻기' },
  TOOTH: { emoji: '🪥', word: '양치' }, MEDICINE: { emoji: '💊', word: '약' }, STUDY: { emoji: '📚', word: '공부' },
  BOOK: { emoji: '📖', word: '책' }, TOY: { emoji: '🧸', word: '장난감' }, SHOES: { emoji: '👟', word: '신발' },
  EXERCISE: { emoji: '⚽', word: '운동' }, CAR: { emoji: '🚗', word: '차' }, REPAIR: { emoji: '🔧', word: '고치기' },
  STAR: { emoji: '⭐', word: '기타' },
};

/** TSK002_Picture: the choices in the order of the set, each with its emoji and word. */
export const taskPictureChoices = taskPictures.map((value) => ({ value, ...faces[value] }));

/** A name this app knows; a newer server may know more, and those show no picture here. */
export const isTaskPicture = (picture: string | null | undefined): picture is TaskPicture =>
  !!picture && (taskPictures as readonly string[]).includes(picture);
/** The emoji of a task's picture, or null when it has none (or one this app does not know). */
export const pictureEmoji = (picture: string | null | undefined) => (isTaskPicture(picture) ? faces[picture].emoji : null);
/** The word of a task's picture, e.g. '설거지', or null. */
export const pictureWord = (picture: string | null | undefined) => (isTaskPicture(picture) ? faces[picture].word : null);
