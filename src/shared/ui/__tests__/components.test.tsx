import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Button, ChoiceGroup, EmptyState, Feedback, MultiChoiceGroup, ToggleRow } from '../components';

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
