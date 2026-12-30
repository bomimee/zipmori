/**
 * The cozy cottage palette (docs/DECISIONS.md, 디자인 방향). `global.css` holds the same colors as HSL tokens for the
 * Reusables classes; `theme.test.ts` keeps the two in step and checks the text contrast.
 */
export const colors = {
  primary: '#A84B28', background: '#FBF4E9', surface: '#FFFDF8',
  text: '#3B2A20', muted: '#7A6557', border: '#EADBC8', danger: '#B42335',
  // Decorative terracotta: drawings, progress bars and icons only. White text on it is 3.93:1, so never use it under text.
  accent: '#C8643B',
  // Quiet fills for chips and tags, each with its own text color.
  soft: '#F3E6D3', softText: '#5E4A3E',
  sage: '#DDE7D8', sageText: '#3F5B43',
  // S24-K: what needs attention soon, less than `danger`.
  warn: '#F9D9AE', warnText: '#6E3A0C',
};
// Headings only; body text stays in the system font. The family is loaded in app/_layout.tsx.
export const fonts = { heading: 'GowunBatang_700Bold' };
export const spacing = { small: 8, medium: 16, large: 24 };
