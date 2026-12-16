import { fireEvent, render, screen } from '@testing-library/react-native';
import { ListRow } from '@/shared/ui/components';
import { AssigneeFaces } from '../AssigneeFaces';

// S21-F: faces beside the assignee names are decoration; the row is still read as its title and detail.
const [me, mom, dad, kid] = ['me', 'mom', 'dad', 'kid'];

test('no faces when nobody is assigned', async () => {
  await render(<AssigneeFaces ids={[null]} me={me} />);
  expect(screen.queryByTestId('assignee-faces', { includeHiddenElements: true })).toBeNull();
});

test('up to three faces and how many more, hidden from screen readers', async () => {
  await render(<AssigneeFaces ids={[mom, dad, kid, me]} me={me} />);
  expect(screen.queryByTestId('assignee-faces')).toBeNull();
  const faces = screen.getByTestId('assignee-faces', { includeHiddenElements: true });
  expect(faces.props.accessibilityElementsHidden).toBe(true);
  expect(faces.props.importantForAccessibility).toBe('no-hide-descendants');
  expect(screen.getByText('+1', { includeHiddenElements: true })).toBeTruthy();
  expect(screen.queryByText('+1')).toBeNull();
});

test('a list row with faces keeps its label and still opens', async () => {
  const onPress = jest.fn();
  await render(<ListRow title="빨래 개기" detail="오늘 · 담당 나 외 1명" onPress={onPress}
    leading={<AssigneeFaces ids={[mom, me]} me={me} />} />);
  const row = screen.getByRole('button', { name: '빨래 개기, 오늘 · 담당 나 외 1명' });
  expect(screen.getByTestId('assignee-faces', { includeHiddenElements: true })).toBeTruthy();
  await fireEvent.press(row);
  expect(onPress).toHaveBeenCalledTimes(1);
});
