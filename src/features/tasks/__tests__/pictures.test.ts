import { isTaskPicture, pictureEmoji, pictureWord, taskPictureChoices, taskPictures } from '../pictures';

const { readFileSync } = jest.requireActual<{ readFileSync: (file: string, encoding: 'utf8') => string }>('fs');
const { join } = jest.requireActual<{ join: (...parts: string[]) => string }>('path');
declare const __dirname: string;

// S23-K: the app shows the pictures the server keeps (migration 42), by their names.
test('S23-K the pictures are the set the server keeps, in its order, each with an emoji and a word of its own', () => {
  const migration = readFileSync(join(__dirname, '../../../../supabase/migrations/20261224000700_task_pictures.sql'), 'utf8');
  // The table's rule and the commands' check name the same set.
  const sets = [...migration.matchAll(/picture (?:not )?in \(([^)]*)\)/g)].map(([, names]) => names.match(/'[A-Z]+'/g)?.map((name) => name.slice(1, -1)));
  expect(sets).toEqual([[...taskPictures], [...taskPictures]]);
  expect(new Set(taskPictures).size).toBe(25);
  expect(taskPictureChoices.map((choice) => choice.value)).toEqual([...taskPictures]);
  expect(new Set(taskPictureChoices.map((choice) => choice.emoji)).size).toBe(25);
  expect(new Set(taskPictureChoices.map((choice) => choice.word)).size).toBe(25);
  expect(taskPictureChoices.slice(0, 3)).toEqual([
    { value: 'BROOM', emoji: '🧹', word: '청소' }, { value: 'SPONGE', emoji: '🧽', word: '닦기' }, { value: 'TOILET', emoji: '🚽', word: '화장실' },
  ]);
  expect(taskPictureChoices.at(-1)).toEqual({ value: 'STAR', emoji: '⭐', word: '기타' });
});

test('S23-K a name the app does not know, or none, shows no picture', () => {
  expect(taskPictures.every((name) => isTaskPicture(name) && !!pictureEmoji(name) && !!pictureWord(name))).toBe(true);
  expect([pictureEmoji('DISHES'), pictureWord('DISHES')]).toEqual(['🍽️', '설거지']);
  // A newer server's picture, a name in other letters or with spaces, and the object's own names are not pictures.
  for (const name of ['UNICORN', 'broom', ' BROOM', 'BROOM ', '', 'toString', 'constructor', null, undefined]) {
    expect([isTaskPicture(name), pictureEmoji(name), pictureWord(name)]).toEqual([false, null, null]);
  }
});
