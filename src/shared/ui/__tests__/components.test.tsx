import { StyleSheet } from 'react-native';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { Button, ChipButton, ChoiceGroup, EmptyState, Feedback, ListRow, MultiChoiceGroup, PictureChoiceGroup, PillButton, RoundButton, ToggleRow } from '../components';
import { colors } from '../theme';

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
  const view = await render(<ToggleRow label="집안일 알림" detail="기한이 다가온 내 집안일" value={false} onChange={onChange} />);
  const toggle = screen.getByRole('switch', { name: '집안일 알림, 기한이 다가온 내 집안일' });
  expect(toggle.props.accessibilityState).toMatchObject({ checked: false });
  await fireEvent.press(screen.getByText('집안일 알림'));
  await fireEvent.press(screen.getByText('기한이 다가온 내 집안일'));
  await fireEvent.press(toggle);
  expect(onChange.mock.calls).toEqual([[true], [true], [true]]);
  // The row is not a second control: one switch, and the row itself is no accessibility element or focus stop.
  expect(screen.getAllByRole('switch')).toHaveLength(1);
  let row = toggle.parent;
  while (row && row.props.accessible !== false) row = row.parent;
  expect(row?.props).toEqual(expect.objectContaining({ accessible: false, tabIndex: -1 }));
  expect(row?.props.accessibilityRole ?? row?.props.role).toBeUndefined();
  await view.rerender(<ToggleRow label="집안일 알림" value onChange={onChange} disabled />);
  await fireEvent.press(screen.getByText('집안일 알림'));
  await fireEvent.press(screen.getByRole('switch', { name: '집안일 알림' }));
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
test('S24-B the second line of a list row is in the warning color only when the row asks for it', async () => {
  const color = () => StyleSheet.flatten(screen.getByText('소비기한 오늘까지').props.style).color;
  const view = await render(<ListRow title="우유" detail="소비기한 오늘까지" onPress={jest.fn()} />);
  expect(color()).toBe(colors.muted);
  await view.rerender(<ListRow title="우유" detail="소비기한 오늘까지" urgent onPress={jest.fn()} />);
  expect(color()).toBe(colors.danger);
});
test('S24-K a mark beside a name is read after it, and one on a choice is said by the choice', async () => {
  const style = (text: string) => StyleSheet.flatten(screen.getByText(text).props.style);
  const view = await render(<ListRow title="우유" detail="냉장" badge={{ text: '2일 지남', tone: 'danger' }} onPress={jest.fn()} />);
  expect(screen.getByRole('button', { name: '우유, 2일 지남, 냉장' })).toBeTruthy();
  expect(style('2일 지남')).toMatchObject({ color: colors.surface, backgroundColor: colors.danger });
  await view.rerender(<ListRow title="우유" badge={{ text: '오늘까지', tone: 'warn' }} onPress={jest.fn()} />);
  expect(screen.getByRole('button', { name: '우유, 오늘까지' })).toBeTruthy();
  expect(style('오늘까지')).toMatchObject({ color: colors.warnText, backgroundColor: colors.warn });
  await view.rerender(<PillButton label="🧊 냉장고" accessibilityLabel="냉장고 보기, 먼저 먹을 것 3개" badge={{ text: '3', tone: 'warn' }} onPress={jest.fn()} />);
  expect(screen.getByRole('button', { name: '냉장고 보기, 먼저 먹을 것 3개' })).toBeTruthy();
  expect(style('3')).toMatchObject({ color: colors.warnText, backgroundColor: colors.warn });
});
test('S24-H a list row whose thing is done is crossed out and muted, and still opens', async () => {
  const onPress = jest.fn();
  const style = () => StyleSheet.flatten(screen.getByText('설거지').props.style);
  const view = await render(<ListRow title="설거지" detail="오늘" onPress={onPress} />);
  expect(style().textDecorationLine).toBeUndefined();
  await view.rerender(<ListRow title="설거지" detail="오늘 · 완료" done onPress={onPress} />);
  expect(style()).toMatchObject({ textDecorationLine: 'line-through', color: colors.muted });
  await fireEvent.press(screen.getByRole('button', { name: '설거지, 오늘 · 완료' }));
  expect(onPress).toHaveBeenCalledTimes(1);
});
test('S24-R a round button is a circle of 48 with one mark, read by its label, and filled while what it opened is open', async () => {
  const onPress = jest.fn();
  const view = await render(<RoundButton mark="✓" accessibilityLabel="다 먹었어요: 우유" onPress={onPress} />);
  const round = () => screen.getByRole('button', { name: '다 먹었어요: 우유' });
  const mark = () => StyleSheet.flatten(screen.getByText('✓', { includeHiddenElements: true }).props.style);
  // The same on the web: neither the padding nor the height of the button's classes is left.
  expect(sizeClasses(round())).toEqual(['h-auto', 'px-0', 'py-0', 'sm:h-auto']);
  const looks = () => String(round().props.className).split(' ').filter((name) => /^(rounded|bg|border)-/.test(name)).sort();
  expect(looks()).toEqual(['bg-card', 'border-border', 'rounded-full']);
  expect(StyleSheet.flatten(round().props.style)).toMatchObject({ width: 48, height: 48, minWidth: 48, minHeight: 48, borderRadius: 24, paddingHorizontal: 0, backgroundColor: colors.surface });
  expect(screen.queryByText('✓')).toBeNull();
  expect([mark().color, round().props.accessibilityState]).toEqual([colors.primary, { selected: false, disabled: false }]);
  await fireEvent.press(round());
  expect(onPress).toHaveBeenCalledTimes(1);
  await view.rerender(<RoundButton mark="✓" accessibilityLabel="다 먹었어요: 우유" selected onPress={onPress} />);
  expect(StyleSheet.flatten(round().props.style)).toMatchObject({ backgroundColor: colors.soft, borderColor: colors.primary });
  expect(looks()).toEqual(['bg-secondary', 'border-primary', 'rounded-full']);
  expect(round().props.accessibilityState).toEqual({ selected: true, disabled: false });
  await view.rerender(<RoundButton mark="✓" accessibilityLabel="다 먹었어요: 우유" disabled onPress={onPress} />);
  await fireEvent.press(round());
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(StyleSheet.flatten(round().props.style)).toMatchObject({ opacity: 0.45 });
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
// S23-K: a picture for a task, chosen at a glance by whoever does not read yet.
test('S23-K pictures fold to the choice; open, they are tiles read as radios by their word, none first, one at a time, and none while disabled', async () => {
  const onChange = jest.fn();
  const options = [{ value: 'BROOM', emoji: '🧹', word: '청소' }, { value: 'DISHES', emoji: '🍽️', word: '설거지' }] as const;
  const view = await render(<PictureChoiceGroup label="그림 (선택)" options={options} value="DISHES" onChange={onChange} />);
  // Folded: the choice, its picture for the eye only, and the button that opens the tiles.
  expect(screen.getByText('설거지')).toBeTruthy();
  expect(screen.getByText('🍽️', { includeHiddenElements: true }).props).toMatchObject({ accessible: false, 'aria-hidden': true });
  expect(screen.queryAllByRole('radio')).toHaveLength(0);
  await fireEvent.press(screen.getByRole('button', { name: '그림 고르기' }));

  const group = screen.getByLabelText('그림 (선택)');
  expect(group.props.role).toBe('radiogroup');
  const tiles = within(group).getAllByRole('radio');
  expect(tiles.map((tile) => [tile.props.accessibilityLabel, tile.props.accessibilityState.checked])).toEqual([['없음', false], ['청소', false], ['설거지', true]]);
  // 68 wide and at least 64 high, on the web too: the size classes give way as in the stacked chip.
  for (const tile of tiles) {
    expect(sizeClasses(tile)).toEqual(['h-auto', 'px-1', 'py-1.5', 'sm:h-auto']);
    expect(StyleSheet.flatten(tile.props.style)).toEqual(expect.objectContaining({ width: 68, height: 'auto', minHeight: 64 }));
  }
  // The word is on the tile, under its picture; the chosen tile is filled, the others outlined.
  expect(within(tiles[2]).getByText('설거지')).toBeTruthy();
  expect(within(tiles[2]).getByText('🍽️', { includeHiddenElements: true }).props).toMatchObject({ accessible: false, 'aria-hidden': true });
  expect(within(tiles[0]).getByText('없음')).toBeTruthy();
  expect(StyleSheet.flatten(tiles[1].props.style)).toEqual(expect.objectContaining({ borderWidth: 1 }));
  expect(StyleSheet.flatten(tiles[2].props.style)).not.toHaveProperty('borderWidth');

  // A choice keeps the tiles open (a screen reader's focus stays on it); 그림 닫기 folds them.
  await fireEvent.press(tiles[1]);
  await fireEvent.press(within(group).getByRole('radio', { name: '없음' }));
  expect(onChange.mock.calls).toEqual([['BROOM'], [null]]);
  await fireEvent.press(screen.getByRole('button', { name: '그림 닫기' }));
  expect(screen.queryByLabelText('그림 (선택)')).toBeNull();

  // None and a name this app does not know each say so; while disabled the tiles neither open nor choose.
  await view.rerender(<PictureChoiceGroup label="그림 (선택)" options={options} value="UNICORN" onChange={onChange} />);
  expect(screen.getByText('이 앱에 없는 그림')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '그림 고르기' }));
  expect(screen.queryAllByRole('radio', { checked: true })).toHaveLength(0);
  await fireEvent.press(screen.getByRole('button', { name: '그림 닫기' }));
  await view.rerender(<PictureChoiceGroup label="그림 (선택)" options={options} value={null} noneLabel="그림 없음" onChange={onChange} disabled />);
  expect(screen.getByText('그림 없음')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '그림 고르기' }));
  expect(screen.queryAllByRole('radio')).toHaveLength(0);
  await view.rerender(<PictureChoiceGroup label="그림 (선택)" options={options} value={null} noneLabel="그림 없음" onChange={onChange} />);
  await fireEvent.press(screen.getByRole('button', { name: '그림 고르기' }));
  await view.rerender(<PictureChoiceGroup label="그림 (선택)" options={options} value={null} noneLabel="그림 없음" onChange={onChange} disabled />);
  const none = screen.getByRole('radio', { name: '그림 없음' });
  expect(none.props.accessibilityState).toMatchObject({ checked: true, disabled: true });
  expect(StyleSheet.flatten(none.props.style)).toEqual(expect.objectContaining({ opacity: 0.45 }));
  await fireEvent.press(screen.getByRole('radio', { name: '청소' }));
  expect(onChange).toHaveBeenCalledTimes(2);
});
