import { render, screen } from '@testing-library/react-native';
import { HomeScreen } from '../HomeScreen';

test('home names the selected household without presenting a fake creation form or sample counts', async () => {
  await render(<HomeScreen householdName="우리 가족" />);
  expect(screen.getByRole('header', { name: '우리 가족' })).toBeTruthy();
  expect(screen.queryByText(/아직 연결된 가족 공간이 없어요/)).toBeNull();
  expect(screen.getByRole('header', { name: '오늘 함께 할 일' })).toBeTruthy();
  expect(screen.getByRole('header', { name: '다가오는 일정' })).toBeTruthy();
  expect(screen.queryByLabelText('가족 공간 이름')).toBeNull();
  expect(screen.queryByRole('button', { name: '미리보기' })).toBeNull();
});
