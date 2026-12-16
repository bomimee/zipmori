import { avatarErrorMessage, defaultAvatarStyle, describeAvatar, facesFor, parseAvatarStyle } from '../avatars';
import { avatarPartNames, avatarParts } from '../avatarOptions';

const chosen = { hair: 'bun', hair_color: 'chestnut', skin: 'fair', outfit: 'sage', accessory: 'ribbon' } as const;

test('only exactly the five known parts read as an avatar', () => {
  expect(parseAvatarStyle(chosen)).toEqual(chosen);
  expect(parseAvatarStyle(null)).toBeNull();
  expect(parseAvatarStyle('bun')).toBeNull();
  expect(parseAvatarStyle([chosen])).toBeNull();
  const { accessory, ...missing } = chosen;
  expect(accessory).toBe('ribbon');
  expect(parseAvatarStyle(missing)).toBeNull();
  expect(parseAvatarStyle({ ...chosen, hat: 'cap' })).toBeNull();
  expect(parseAvatarStyle({ ...chosen, hair: 'mohawk' })).toBeNull();
  expect(parseAvatarStyle({ ...chosen, skin: 1 })).toBeNull();
});

test('the default avatar is a valid one, the same for the same person, plain, and varied across people', () => {
  const ids = Array.from({ length: 24 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
  for (const id of ids) {
    const style = defaultAvatarStyle(id);
    expect(parseAvatarStyle(style)).toEqual(style);
    expect(defaultAvatarStyle(id)).toEqual(style);
    expect(style.accessory).toBe('none');
  }
  // Every hair, hair color, skin and outfit shows up somewhere among two dozen people.
  for (const part of avatarPartNames.filter((name) => name !== 'accessory')) {
    const seen = new Set(ids.map((id) => defaultAvatarStyle(id)[part]));
    expect({ part, size: seen.size }).toEqual({ part, size: avatarParts[part].length });
  }
});

test('an avatar is described in words for screen readers', () => {
  expect(describeAvatar(chosen)).toBe('올림머리, 밤색 머리, 세이지 옷, 리본');
  expect(describeAvatar({ ...chosen, accessory: 'none' })).toBe('올림머리, 밤색 머리, 세이지 옷');
});

test('errors say what to do, including a server without the avatar commands yet', () => {
  expect(avatarErrorMessage({ code: '22023', message: 'VALIDATION_ERROR' })).toBe('고른 모양을 다시 확인해 주세요.');
  expect(avatarErrorMessage({ code: '42501', message: 'NOT_SIGNED_IN' })).toBe('로그인이 필요해요. 다시 로그인해 주세요.');
  expect(avatarErrorMessage({ code: 'PGRST202', message: 'Could not find the function' })).toBe('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.');
  expect(avatarErrorMessage({ code: '42703', message: 'column profiles.avatar_style does not exist' })).toBe('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.');
});

test('S21-F: assignee faces put me first, skip repeats and nobody, and count the rest', () => {
  const [me, a, b, c] = ['me', 'a', 'b', 'c'];
  expect(facesFor([], me)).toEqual({ shown: [], extra: 0 });
  expect(facesFor([null], me)).toEqual({ shown: [], extra: 0 });
  expect(facesFor([a, me], me)).toEqual({ shown: [me, a], extra: 0 });
  expect(facesFor([a, b, a], undefined)).toEqual({ shown: [a, b], extra: 0 });
  expect(facesFor([a, b, c, me], me)).toEqual({ shown: [me, a, b], extra: 1 });
  expect(facesFor([a, b, c, me], me, 5)).toEqual({ shown: [me, a, b, c], extra: 0 });
  expect(facesFor([a, b], me, 0)).toEqual({ shown: [a], extra: 1 });
});
