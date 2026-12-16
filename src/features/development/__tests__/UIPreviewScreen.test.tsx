import { fireEvent, render, screen } from '@testing-library/react-native';
import { UIPreviewScreen } from '../UIPreviewScreen';

test('validation preserves invalid input and recovers after correction', async () => {
  await render(<UIPreviewScreen />);
  await fireEvent.press(screen.getByRole('button', { name: '빈 상태 보기' }));
  const field = screen.getByLabelText('가족 공간 이름');
  await fireEvent.changeText(field, '   ');
  await fireEvent.press(screen.getByRole('button', { name: '미리보기' }));
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(field.props.value).toBe('   ');
  expect(field.props.accessibilityHint).toBe('이름을 1~50자로 입력해 주세요.');
  await fireEvent.changeText(field, ' 우리 가족 ');
  await fireEvent.press(screen.getByRole('button', { name: '미리보기' }));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('우리 가족의 공간이에요.')).toBeTruthy();
});

test('gallery retry changes an announced error into an empty state', async () => {
  await render(<UIPreviewScreen />);
  expect(screen.getByRole('alert')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '다시 시도' }));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('아직 등록된 내용이 없어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '로딩 보기' }));
  expect(screen.getByRole('progressbar', { name: '불러오는 중' }).props.accessibilityState.busy).toBe(true);
});

test('S21-H: the design pieces show made-up people and hearts; faces stay decoration and the row still opens', async () => {
  await render(<UIPreviewScreen />);
  expect(screen.getByRole('header', { name: '디자인 요소' })).toBeTruthy();
  expect(screen.getByText('예시 사람과 하트예요. 실제 가족 데이터가 아니고 저장되지 않아요.')).toBeTruthy();
  expect(screen.getAllByRole('image', { name: /^예시 아바타 \d$/ })).toHaveLength(4);
  const row = screen.getByRole('button', { name: '예시 할 일, 오늘 · 담당 예시 4명' });
  expect(screen.queryByTestId('assignee-faces')).toBeNull();
  expect(screen.getByText('+1', { includeHiddenElements: true })).toBeTruthy();
  await fireEvent.press(row);
  expect(screen.getByText('예시 할 일 줄을 1번 눌렀어요.')).toBeTruthy();
  expect(screen.getByText("'예시 할 일'을(를) 완료했어요. 가족 하트 +1 (오늘 3/10).")).toBeTruthy();
});
