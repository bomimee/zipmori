import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Button, ChipButton, ChoiceGroup, EmptyState, Feedback, ListRow, MultiChoiceGroup, ToggleRow } from '../components';

test('disabled action cannot be submitted', async () => {
  const onPress = jest.fn();
  await render(<Button label="저장" disabled onPress={onPress} />);
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(onPress).not.toHaveBeenCalled();
});
// S22-E/F: the picture is for the eye only; screen readers hear just the sentence.
test('an empty state shows its picture but reads only its sentence', async () => {
  await render(<EmptyState emoji="📭">아직 하위 장소가 없어요.</EmptyState>);
  const picture = screen.getByText('📭', { includeHiddenElements: true });
  expect(picture.props).toMatchObject({ accessible: false, importantForAccessibility: 'no', accessibilityElementsHidden: true, 'aria-hidden': true });
  expect(screen.queryByText('📭')).toBeNull();
  expect(screen.getByText('아직 하위 장소가 없어요.')).toBeTruthy();
});
test('failure offers a working retry action', async () => {
  const retry = jest.fn();
  await render(<Feedback state="error" onRetry={retry} />);
  await fireEvent.press(screen.getByRole('button', { name: '다시 시도' }));
  expect(retry).toHaveBeenCalledTimes(1);
});
// S21-J: the switch is 16~18px tall and the web ignores hitSlop, so the row is the touch target.
test('a switch row toggles from its text and from the switch, once per press, and not while disabled', async () => {
  const onChange = jest.fn();
  const view = await render(<ToggleRow label="할 일 알림" detail="기한이 다가온 내 할 일" value={false} onChange={onChange} />);
  const toggle = screen.getByRole('switch', { name: '할 일 알림, 기한이 다가온 내 할 일' });
  expect(toggle.props.accessibilityState).toMatchObject({ checked: false });
  await fireEvent.press(screen.getByText('할 일 알림'));
  await fireEvent.press(screen.getByText('기한이 다가온 내 할 일'));
  await fireEvent.press(toggle);
  expect(onChange.mock.calls).toEqual([[true], [true], [true]]);
  // The row is not a second control: one switch, and the row itself is no accessibility element or focus stop.
  expect(screen.getAllByRole('switch')).toHaveLength(1);
  let row = toggle.parent;
  while (row && row.props.accessible !== false) row = row.parent;
  expect(row?.props).toEqual(expect.objectContaining({ accessible: false, tabIndex: -1 }));
  expect(row?.props.accessibilityRole ?? row?.props.role).toBeUndefined();
  await view.rerender(<ToggleRow label="할 일 알림" value onChange={onChange} disabled />);
  await fireEvent.press(screen.getByText('할 일 알림'));
  await fireEvent.press(screen.getByRole('switch', { name: '할 일 알림' }));
  expect(onChange).toHaveBeenCalledTimes(3);
});
test('S21-O one-letter choices still give a 48x48 touch area, as radios and as checkboxes', async () => {
  const options = [{ value: 'month', label: '월' }, { value: 'week', label: '주' }] as const;
  await render(<>
    <ChoiceGroup label="보기" options={options} value="month" onChange={jest.fn()} />
    <MultiChoiceGroup label="요일" options={options} values={['week']} onChange={jest.fn()} />
  </>);
  const chips = [...screen.getAllByRole('radio'), ...screen.getAllByRole('checkbox')];
  expect(chips).toHaveLength(4);
  for (const chip of chips) expect(StyleSheet.flatten(chip.props.style)).toEqual(expect.objectContaining({ minHeight: 48, minWidth: 48 }));
});
// S23-D: on the web the size classes of the Reusables button come after React Native Web's own and beat the style,
// so what must not be fixed there (the height of a row, the padding of a narrow chip) is said in the class as well.
const sizeClasses = (button: { props: { className?: string } }) => String(button.props.className).split(' ').filter((name) => /^(sm:)?(h|px|py)-/.test(name)).sort();
test('S23-D a list row grows with its words: no fixed height on the web, at least 56 high, and it opens once per press', async () => {
  const onPress = jest.fn();
  const view = await render(<ListRow title="베란다 화분에 물 주고 시든 잎 정리하기" detail="딸 · 어제 완료" onPress={onPress} />);
  const row = screen.getByRole('button', { name: '베란다 화분에 물 주고 시든 잎 정리하기, 딸 · 어제 완료' });
  expect(sizeClasses(row)).toEqual(['h-auto', 'px-4', 'py-2', 'sm:h-auto']);
  expect(StyleSheet.flatten(row.props.style)).toEqual(expect.objectContaining({ height: 'auto', minHeight: 56 }));
  await fireEvent.press(row);
  expect(onPress).toHaveBeenCalledTimes(1);
  await view.rerender(<ListRow title="설거지" onPress={onPress} disabled />);
  const off = screen.getByRole('button', { name: '설거지' });
  expect(sizeClasses(off)).toEqual(['h-auto', 'px-4', 'py-2', 'sm:h-auto']);
  await fireEvent.press(off);
  expect(onPress).toHaveBeenCalledTimes(1);
});
test('S23-D a stacked chip is narrow: the picture above its word, 48 or more each way, and the plain chip stays as it was', async () => {
  const onThank = jest.fn();
  const onOpen = jest.fn();
  const view = await render(<>
    <ChipButton stacked emoji="💛" label="고마워요" accessibilityLabel="아빠님에게 고마워요 보내기: 설거지" onPress={onThank} />
    <ChipButton emoji="🛋️" label="거실" onPress={onOpen} />
  </>);
  const stacked = screen.getByRole('button', { name: '아빠님에게 고마워요 보내기: 설거지' });
  const plain = screen.getByRole('button', { name: '거실' });
  // Narrow on the web too: the padding and the free height are in the class, the same numbers as the style.
  expect(sizeClasses(stacked)).toEqual(['h-auto', 'px-2', 'py-1.5', 'sm:h-auto']);
  expect(StyleSheet.flatten(stacked.props.style)).toEqual(expect.objectContaining({ minHeight: 48, minWidth: 48, height: 'auto', paddingHorizontal: 8, paddingVertical: 6 }));
  expect(sizeClasses(plain)).toEqual(['h-10', 'px-4', 'py-2', 'sm:h-9']);
  const plainStyle = StyleSheet.flatten(plain.props.style);
  expect(plainStyle).toEqual(expect.objectContaining({ minHeight: 48, minWidth: 48, paddingHorizontal: 12 }));
  expect(plainStyle).not.toHaveProperty('height');
  expect(plainStyle).not.toHaveProperty('paddingVertical');

  // The word stays on the button, under its picture; the picture is for the eye only.
  const word = screen.getByText('고마워요');
  const heart = screen.getByText('💛', { includeHiddenElements: true });
  expect(heart.parent).toBe(word.parent);
  expect(word.parent?.children.map((child) => (typeof child === 'string' ? child : child.props.children))).toEqual(['💛', '고마워요']);
  expect(StyleSheet.flatten(word.parent?.props.style)).toEqual({ alignItems: 'center' });
  expect(StyleSheet.flatten(heart.props.style)).toEqual(expect.objectContaining({ fontSize: 20 }));
  expect(StyleSheet.flatten(word.props.style)).toEqual(expect.objectContaining({ fontSize: 13, fontWeight: '600' }));
  expect(heart.props).toMatchObject({ accessible: false, 'aria-hidden': true });
  // The plain chip keeps its picture beside its name.
  const name = screen.getByText('거실');
  expect(StyleSheet.flatten(name.parent?.props.style)).toEqual(expect.objectContaining({ flexDirection: 'row' }));
  expect(StyleSheet.flatten(screen.getByText('🛋️', { includeHiddenElements: true }).props.style)).toEqual(expect.objectContaining({ fontSize: 16 }));
  expect(StyleSheet.flatten(name.props.style)).toEqual(expect.objectContaining({ fontSize: 15 }));

  await fireEvent.press(stacked);
  await fireEvent.press(plain);
  expect([onThank.mock.calls.length, onOpen.mock.calls.length]).toEqual([1, 1]);
  // Without a longer name the chip is read by its word; while disabled it is dimmed and does nothing.
  await view.rerender(<ChipButton stacked emoji="💛" label="고마워요" onPress={onThank} disabled />);
  const off = screen.getByRole('button', { name: '고마워요' });
  expect(off.props.accessibilityState).toMatchObject({ disabled: true });
  expect(StyleSheet.flatten(off.props.style)).toEqual(expect.objectContaining({ opacity: 0.45, minHeight: 48, minWidth: 48 }));
  await fireEvent.press(off);
  expect(onThank).toHaveBeenCalledTimes(1);
});
test('S23-I a chip keeps its note whole when a long name is cut short', async () => {
  const onOpen = jest.fn();
  await render(<>
    <ChipButton emoji="🙋" label="캠핑용 접이식 테이블과 의자 4개 세트" note="서아 쓰는 중" onPress={onOpen} />
    <ChipButton emoji="🙋" label="가위" note="엄마 쓰는 중" accessibilityLabel="가위, 엄마 쓰는 중 · 문구" onPress={onOpen} />
    <ChipButton emoji="🧺" label="건전지" onPress={onOpen} />
  </>);
  // Read after the name, unless the chip is given its own words.
  const long = screen.getByRole('button', { name: '캠핑용 접이식 테이블과 의자 4개 세트, 서아 쓰는 중' });
  expect(screen.getByRole('button', { name: '가위, 엄마 쓰는 중 · 문구' })).toBeTruthy();
  // One line each beside the picture. The name gives way; the note does not, up to the width a long nickname is cut at.
  const name = screen.getByText('캠핑용 접이식 테이블과 의자 4개 세트');
  const note = screen.getByText('· 서아 쓰는 중');
  expect(name.parent?.children.map((child) => (typeof child === 'string' ? child : child.props.children)))
    .toEqual(['🙋', '캠핑용 접이식 테이블과 의자 4개 세트', '· 서아 쓰는 중']);
  expect([name.props.numberOfLines, note.props.numberOfLines]).toEqual([1, 1]);
  expect(StyleSheet.flatten(name.props.style)).toEqual(expect.objectContaining({ flexShrink: 1 }));
  expect(StyleSheet.flatten(note.props.style)).toEqual(expect.objectContaining({ flexShrink: 0, maxWidth: 140, fontSize: 15, fontWeight: '600' }));
  // A chip without a note has its picture and its name, and is read by its name alone.
  expect(screen.getByText('건전지').parent?.children).toHaveLength(2);
  expect(screen.getByRole('button', { name: '건전지' })).toBeTruthy();
  await fireEvent.press(long);
  expect(onOpen).toHaveBeenCalledTimes(1);
});
