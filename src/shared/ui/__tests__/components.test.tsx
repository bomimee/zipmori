import { fireEvent, render, screen } from '@testing-library/react-native';
import { Button, Feedback } from '../components';

test('disabled action cannot be submitted', async () => {
  const onPress = jest.fn();
  await render(<Button label="저장" disabled onPress={onPress} />);
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(onPress).not.toHaveBeenCalled();
});
test('failure offers a working retry action', async () => {
  const retry = jest.fn();
  await render(<Feedback state="error" onRetry={retry} />);
  await fireEvent.press(screen.getByRole('button', { name: '다시 시도' }));
  expect(retry).toHaveBeenCalledTimes(1);
});
