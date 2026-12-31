import { StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { FoodPicture } from '../FoodPicture';
import { foodWords } from '../foodGuide';
import { foodPicture } from '../foodPictures';

const hidden = { includeHiddenElements: true };

test('S24-P what has no emoji is drawn, each in its own way, and hidden from screen readers', async () => {
  const words = new Map([...foodWords, '김밥', '비빔밥'].flatMap((word) => { const picture = foodPicture(word, 'FRIDGE'); return 'drawing' in picture ? [[picture.drawing, word] as const] : []; }));
  expect(words.size).toBeGreaterThan(40);
  const seen = new Set<string>();
  for (const [drawing, word] of words) {
    const view = await render(<FoodPicture title={word} place="FRIDGE" />);
    expect(screen.getByTestId(`food-${drawing}`, hidden)).toBeTruthy();
    expect(screen.queryByTestId(`food-${drawing}`)).toBeNull();
    const tree = JSON.stringify(screen.toJSON()).replace(`food-${drawing}`, '');
    expect([drawing, /RNSVG(?:Path|Rect|Circle|Ellipse)/.test(tree)]).toEqual([drawing, true]);
    seen.add(tree);
    await view.unmount();
  }
  expect(seen.size).toBe(words.size);
});

test('S24-P what has an emoji shows it, hidden from screen readers too', async () => {
  await render(<FoodPicture title="오이 3개" place="FRIDGE" />);
  expect(screen.getByText('🥒', hidden)).toBeTruthy();
  expect(screen.queryByText('🥒')).toBeNull();
});

test('S24-Q in a chip the picture is smaller, drawn or not', async () => {
  const widths = async (title: string, small: boolean) => {
    const view = await render(<FoodPicture title={title} small={small} />);
    const frame = StyleSheet.flatten(screen.toJSON()!.props.style);
    const drawn = screen.queryByTestId(/^food-/, hidden);
    const inner = drawn ? StyleSheet.flatten(drawn.props.style).width : StyleSheet.flatten(screen.getByText(/./, hidden).props.style).fontSize;
    await view.unmount();
    return [frame.width, inner];
  };
  expect([await widths('두부', false), await widths('두부', true)]).toEqual([[30, 26], [22, 20]]);
  expect([await widths('오이', false), await widths('오이', true)]).toEqual([[30, 22], [22, 16]]);
});
