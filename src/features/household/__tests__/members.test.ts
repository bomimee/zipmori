import { memberLabel } from '../members';

const names: ReadonlyMap<string, string> = new Map([['me-account', '아빠'], ['partner-account', '엄마']]);

test('memberLabel says 나 for the signed-in member even when they have a nickname', () => {
  expect(memberLabel('me-account', 'me-account', names)).toBe('나');
  expect(memberLabel('me-account', 'me-account')).toBe('나');
});

test('memberLabel uses the nickname from names, else the first 8 characters of the account id', () => {
  expect(memberLabel('partner-account', 'me-account', names)).toBe('엄마');
  expect(memberLabel('guest-account-id', 'me-account', names)).toBe('구성원 guest-ac');
  expect(memberLabel('partner-account', 'me-account')).toBe('구성원 partner-');
  expect(memberLabel('partner-account', 'me-account', new Map())).toBe('구성원 partner-');
  expect(memberLabel('partner-account', undefined, names)).toBe('엄마');
});

test('memberLabel names a missing account as unknown', () => {
  expect(memberLabel(null, 'me-account', names)).toBe('알 수 없는 구성원');
  expect(memberLabel(null, 'me-account')).toBe('알 수 없는 구성원');
});
