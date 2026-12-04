import { createInviteLink, normalizeInviteCode, normalizeInviteToken, parseInviteInput } from '../inviteLinks';

test('issued tokens round-trip through the app link and pasted input', () => {
  const token = 'a1'.repeat(32);
  expect(createInviteLink(token)).toBe(`zipmori:///invite?token=${token}`);
  expect(parseInviteInput(createInviteLink(token))).toBe(token);
  expect(parseInviteInput(`  zipmori://invite?token=${token.toUpperCase()}  `)).toBe(token);
  expect(parseInviteInput(` ${token.toUpperCase()} `)).toBe(token);
});

test('manual codes normalize only the eight allowed symbols and optional central hyphen', () => {
  expect(parseInviteInput(' abcd-2345 ')).toBe('ABCD2345');
  expect(parseInviteInput('wxyz6789')).toBe('WXYZ6789');
  for (const value of ['ABCD1234', 'ABCD0234', 'ABCDI234', 'ABCDO234', 'ABCD-23456', 'AB-CD2345', 'ABCD 2345', 'ＡBCD2345', ['ABCD2345']]) {
    expect(normalizeInviteCode(value)).toBeNull();
  }
  // Code credentials are never accepted in token links.
  expect(parseInviteInput('zipmori:///invite?token=ABCD2345')).toBeNull();
});

test('malformed, foreign, duplicate or oversized invite inputs are rejected', () => {
  const token = 'a'.repeat(64);
  for (const input of [
    '', 'short-code', 'a'.repeat(65), 'g'.repeat(64),
    `https://example.com/invite?token=${token}`, `other:///invite?token=${token}`,
    `zipmori:///other?token=${token}`, `zipmori:///invite?token=${token}&token=${token}`,
    `zipmori:///invite?token=${token}&next=https://example.com`, `zipmori:///invite?token=${token}#extra`,
    `zipmori://user@invite?token=${token}`,
  ]) expect(parseInviteInput(input)).toBeNull();
  expect(normalizeInviteToken([token, token])).toBeNull();
  expect(normalizeInviteToken(undefined)).toBeNull();
  expect(() => createInviteLink('invalid')).toThrow('Invalid invite');
});
