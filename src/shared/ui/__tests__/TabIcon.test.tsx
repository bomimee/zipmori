import { render, screen } from '@testing-library/react-native';
import { TabIcon, tabIconPaint, type TabIconName } from '../TabIcon';

const names: TabIconName[] = ['home', 'items', 'tasks', 'calendar', 'family'];
const hidden = { includeHiddenElements: true };

// Hue in degrees and saturation 0–1 of a #RRGGBB color.
function hueOf(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (!delta) return { hue: 0, saturation: 0 };
  const hue = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return { hue: (hue * 60 + 360) % 360, saturation: delta / (1 - Math.abs(max + min - 1)) };
}

// S22-J: the person asked for menu icons with more color.
test('S22-J each tab picture is drawn and hidden from screen readers; the open tab sits on a pill, the others are faded', async () => {
  for (const name of names) {
    const view = await render(<TabIcon name={name} focused={name === 'home'} />);
    const frame = screen.getByTestId(`tab-icon-${name}`, hidden);
    expect(frame.props).toMatchObject({ accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants', 'aria-hidden': true });
    const tree = JSON.stringify(screen.toJSON());
    expect(tree).toContain('RNSVG');
    if (name === 'home') {
      expect(screen.getByTestId('tab-icon-selected', hidden)).toBeTruthy();
      expect(tree).not.toContain('"opacity":0.8');
    } else {
      expect(screen.queryByTestId('tab-icon-selected', hidden)).toBeNull();
      expect(tree).toContain('"opacity":0.8');
    }
    await view.unmount();
  }
});

test('S22-J the tab pictures use warm colors and no purple', () => {
  const paints = Object.values(tabIconPaint);
  const colored = paints.map(hueOf).filter(({ saturation }) => saturation > 0.2);
  // Terracotta, honey and sage: real colors, not one tint.
  const has = (from: number, to: number) => colored.some(({ hue }) => hue >= from && hue < to);
  expect({ terracotta: has(0, 30), honey: has(35, 60), sage: has(80, 160) }).toEqual({ terracotta: true, honey: true, sage: true });
  for (const paint of paints) {
    const { hue, saturation } = hueOf(paint);
    expect({ paint, purple: saturation > 0 && hue >= 240 && hue <= 300 }).toEqual({ paint, purple: false });
  }
});
