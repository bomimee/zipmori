import { StyleSheet } from 'react-native';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { UIPreviewScreen } from '../UIPreviewScreen';

// The whole gallery is drawn for each test; the first one can take longer than the default five seconds.
jest.setTimeout(30_000);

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
  const row = screen.getByRole('button', { name: '예시 집안일, 오늘 · 담당 예시 4명' });
  expect(screen.queryByTestId('assignee-faces')).toBeNull();
  expect(screen.getByText('+1', { includeHiddenElements: true })).toBeTruthy();
  await fireEvent.press(row);
  expect(screen.getByText('예시 집안일 줄을 1번 눌렀어요.')).toBeTruthy();
  expect(screen.getByText("'예시 집안일'을(를) 완료했어요. 가족 하트 +1 (오늘 3/10).")).toBeTruthy();
});

test('S21-I: the example week, choices and password field; a day cell selects, and chips keep the 48 touch size', async () => {
  await render(<UIPreviewScreen />);
  expect(screen.getByRole('header', { name: '버튼 안 배치' })).toBeTruthy();
  // S23-F: the fullest cell holds all four marks, a dot each (S24-D).
  const busy = screen.getByRole('button', { name: '12월 17일 목요일, 집안일 1개, 교체 1개, 만료 1개, 생일 1개' });
  expect(busy.props.accessibilityState.selected).toBe(true);
  expect(within(busy).getByTestId('day-dots').children).toHaveLength(4);
  const today = screen.getByRole('button', { name: '12월 16일 수요일, 오늘, 일정 없음' });
  await fireEvent.press(today);
  expect(screen.getByRole('button', { name: '12월 16일 수요일, 오늘, 일정 없음' }).props.accessibilityState.selected).toBe(true);
  expect(screen.getByRole('button', { name: '12월 17일 목요일, 집안일 1개, 교체 1개, 만료 1개, 생일 1개' }).props.accessibilityState.selected).toBe(false);
  for (const chip of [...screen.getAllByRole('radio'), ...screen.getAllByRole('checkbox')]) {
    expect(StyleSheet.flatten(chip.props.style)).toEqual(expect.objectContaining({ minHeight: 48, minWidth: 48 }));
  }
  expect(screen.getByRole('button', { name: '비밀번호 표시' })).toBeTruthy();
  const example = () => screen.getByRole('switch', { name: '예시 스위치, 줄 어디를 눌러도 바뀌어요' });
  await fireEvent.press(screen.getByText('예시 스위치'));
  expect(example().props.accessibilityState).toMatchObject({ checked: true });
  await fireEvent.press(example());
  expect(example().props.accessibilityState).toMatchObject({ checked: false });
});

test('S23-D: the example row sits beside the narrow thanks chip; the chip is pressed on its own and sends nothing', async () => {
  await render(<UIPreviewScreen />);
  const row = screen.getByRole('button', { name: '예시로 길게 쓴 집안일 이름이 줄바꿈되는지 보기, 예시 사람 · 어제 완료' });
  const chip = screen.getByRole('button', { name: '예시 고마워요 보내기' });
  // Side by side: the row takes the room that is left, the chip keeps its word and its 48 touch size.
  const pair = screen.getByTestId('preview-thanks-row');
  expect(StyleSheet.flatten(pair.props.style)).toEqual(expect.objectContaining({ flexDirection: 'row', alignItems: 'center' }));
  expect(within(pair).getAllByRole('button')).toEqual([row, chip]);
  expect(within(chip).getByText('고마워요')).toBeTruthy();
  expect(StyleSheet.flatten(chip.props.style)).toEqual(expect.objectContaining({ minHeight: 48, minWidth: 48, paddingHorizontal: 8 }));
  expect(screen.queryByText(/예시 고마워요를/)).toBeNull();
  await fireEvent.press(chip);
  expect(screen.getByText('예시 고마워요를 1번 눌렀어요. 보내지지 않아요.')).toBeTruthy();
  expect(screen.queryByText(/예시 집안일 줄을/)).toBeNull();
  await fireEvent.press(row);
  expect(screen.getByText('예시 집안일 줄을 1번 눌렀어요.')).toBeTruthy();
  expect(screen.getByText('예시 고마워요를 1번 눌렀어요. 보내지지 않아요.')).toBeTruthy();
});

test('S23-B: the example quick line adds what was typed, says so and is empty for the next; nothing is saved', async () => {
  await render(<UIPreviewScreen />);
  expect(screen.getByRole('header', { name: '한 줄로 추가' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '예시 한 줄 추가' })).toBeDisabled();
  await fireEvent.changeText(screen.getByLabelText('예시 한 줄'), ' 예시 장보기 ');
  await fireEvent.press(screen.getByRole('button', { name: '예시 한 줄 추가' }));
  expect(screen.getByText('예시로 추가했어요: 예시 장보기')).toBeTruthy();
  expect(screen.getByLabelText('예시 한 줄').props.value).toBe('');
  await fireEvent.changeText(screen.getByLabelText('예시 한 줄'), '다음');
  expect(screen.queryByText('예시로 추가했어요: 예시 장보기')).toBeNull();
});
