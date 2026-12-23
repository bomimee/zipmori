import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { comingSaturday, dayInWords, monthWeeks, nextMonday, timeInWords } from '@/shared/dates';
import { DateField, TimeField, laterDays, pastDays, soonDays, type DayPreset } from '../DateField';

// A Wednesday; the Saturday after it is the 26th and next week's Monday the 28th.
const today = '2026-12-23';

function Due({ start = '', presets = soonDays(today), min, max, clearable = false }: {
  start?: string; presets?: readonly DayPreset[]; min?: string; max?: string; clearable?: boolean;
}) {
  const [value, setValue] = useState(start);
  return <DateField label="기한 (선택, 예: 2026-03-01)" value={value} onChangeText={setValue} presets={presets} today={today} min={min} max={max} clearable={clearable} />;
}
function Clock({ start = '', clearable = false }: { start?: string; clearable?: boolean }) {
  const [value, setValue] = useState(start);
  return <TimeField label="시간 (선택, 예: 09:30)" value={value} onChangeText={setValue} clearable={clearable} />;
}
const box = () => screen.getByLabelText('기한 (선택, 예: 2026-03-01)');
const selected = (name: string) => screen.getByRole('button', { name }).props.accessibilityState?.selected;

test('S23-A day helpers: the coming Saturday, next week\'s Monday, a day and a time in words', () => {
  expect([comingSaturday(today), comingSaturday('2026-12-26'), comingSaturday('2026-12-27')]).toEqual(['2026-12-26', '2026-12-26', '2027-01-02']);
  expect([nextMonday(today), nextMonday('2026-12-27'), nextMonday('2026-12-28')]).toEqual(['2026-12-28', '2026-12-28', '2027-01-04']);
  expect([dayInWords('2026-12-25', today), dayInWords('2027-01-05', today)]).toEqual(['12월 25일 금요일', '2027년 1월 5일 화요일']);
  expect(['00:00', '09:00', '12:00', '18:30', '23:05'].map(timeInWords)).toEqual(['오전 12시', '오전 9시', '오후 12시', '오후 6시 30분', '오후 11시 5분']);
  // December 2026 starts on a Tuesday and ends on a Thursday: five Monday-first weeks.
  const weeks = monthWeeks(today);
  expect(weeks).toHaveLength(5);
  expect(weeks[0]).toEqual([null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
  expect(weeks[4]).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', null, null, null]);
  expect(laterDays('2026-01-31', [1, 12, 24])).toEqual([
    { label: '1개월 뒤', day: '2026-02-28' }, { label: '1년 뒤', day: '2027-01-31' }, { label: '2년 뒤', day: '2028-01-31' },
  ]);
  expect(pastDays(today).map((preset) => preset.day)).toEqual(['2026-12-23', '2026-12-22', '2026-12-16', '2026-11-23']);
});

test('S23-A a date is set by a quick choice named after its field, shown as chosen, and emptied without typing', async () => {
  await render(<Due clearable />);
  expect(screen.queryByRole('button', { name: '기한 지우기' })).toBeNull();
  for (const name of ['기한: 오늘', '기한: 내일', '기한: 토요일', '기한: 다음 주 월요일']) expect(selected(name)).toBe(false);

  await fireEvent.press(screen.getByRole('button', { name: '기한: 토요일' }));
  expect(box().props.value).toBe('2026-12-26');
  expect([selected('기한: 토요일'), selected('기한: 내일'), selected('기한 달력 열기')]).toEqual([true, false, false]);
  expect(screen.getByText('📅 달력')).toBeTruthy();

  // Typing still works; a day that is not a quick choice shows on the calendar button.
  await fireEvent.changeText(box(), '2026-12-30');
  expect(screen.getByText('📅 12월 30일 (수)')).toBeTruthy();
  expect([selected('기한: 토요일'), selected('기한 달력 열기')]).toEqual([false, true]);
  await fireEvent.changeText(box(), '2026-12-3');
  expect(screen.getByText('📅 달력')).toBeTruthy();
  expect(selected('기한 달력 열기')).toBe(false);

  await fireEvent.press(screen.getByRole('button', { name: '기한 지우기' }));
  expect(box().props.value).toBe('');
  expect(screen.queryByRole('button', { name: '기한 지우기' })).toBeNull();
});

test('S23-A quick choices drop a repeated day and days outside the range', async () => {
  // On a Saturday the Saturday choice is today; on a Sunday next week's Monday is tomorrow.
  const view = await render(<Due presets={soonDays('2026-12-26')} />);
  expect(screen.getAllByRole('button').map((button) => button.props.accessibilityLabel)).toEqual(['기한: 오늘', '기한: 내일', '기한: 다음 주 월요일', '기한 달력 열기']);
  await view.rerender(<Due presets={soonDays('2026-12-27')} />);
  expect(screen.getAllByRole('button').map((button) => button.props.accessibilityLabel)).toEqual(['기한: 오늘', '기한: 내일', '기한: 토요일', '기한 달력 열기']);
  await view.rerender(<Due presets={pastDays(today)} min="2026-12-20" max={today} />);
  expect(screen.getAllByRole('button').map((button) => button.props.accessibilityLabel)).toEqual(['기한: 오늘', '기한: 어제', '기한 달력 열기']);
});

test('S23-A the calendar opens on the month in use, moves by month and year, and a pressed day fills the field and closes it', async () => {
  await render(<Due />);
  expect(screen.queryByLabelText('기한 달력')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '기한 달력 열기' }));
  const grid = screen.getByLabelText('기한 달력');
  expect(within(grid).getByText('2026년 12월')).toBeTruthy();
  expect(within(grid).getByRole('button', { name: '12월 23일 수요일, 오늘' })).toBeTruthy();
  expect(within(grid).queryByRole('button', { name: /11월 30일/ })).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: '기한 달력: 다음 달' }));
  expect(within(screen.getByLabelText('기한 달력')).getByText('2027년 1월')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '기한 달력: 다음 해' }));
  await fireEvent.press(screen.getByRole('button', { name: '기한 달력: 이전 달' }));
  expect(within(screen.getByLabelText('기한 달력')).getByText('2027년 12월')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '기한 달력: 이전 해' }));
  await fireEvent.press(screen.getByRole('button', { name: '12월 25일 금요일' }));
  expect(box().props.value).toBe('2026-12-25');
  expect(screen.queryByLabelText('기한 달력')).toBeNull();

  // Opened again it shows the chosen day's month with that day marked; another year's days say the year.
  await fireEvent.changeText(box(), '2031-05-17');
  await fireEvent.press(screen.getByRole('button', { name: '기한 달력 열기' }));
  expect(screen.getByText('2031년 5월')).toBeTruthy();
  expect(screen.getByText('달력 닫기')).toBeTruthy();
  expect(screen.getByRole('button', { name: '2031년 5월 17일 토요일' }).props.accessibilityState).toEqual(expect.objectContaining({ selected: true, disabled: false }));
  expect(screen.getByRole('button', { name: '2031년 5월 18일 일요일' }).props.accessibilityState).toEqual(expect.objectContaining({ selected: false }));
  await fireEvent.press(screen.getByRole('button', { name: '기한 달력 닫기' }));
  expect(screen.queryByLabelText('기한 달력')).toBeNull();
});

test('S23-A days outside the range cannot be pressed, and the calendar opens on the nearest month that can', async () => {
  const view = await render(<Due min="2026-12-20" max={today} />);
  await fireEvent.press(screen.getByRole('button', { name: '기한 달력 열기' }));
  expect(screen.getByRole('button', { name: '12월 19일 토요일' }).props.accessibilityState.disabled).toBe(true);
  expect(screen.getByRole('button', { name: '12월 24일 목요일' }).props.accessibilityState.disabled).toBe(true);
  await fireEvent.press(screen.getByRole('button', { name: '12월 24일 목요일' }));
  expect(box().props.value).toBe('');
  await fireEvent.press(screen.getByRole('button', { name: '12월 20일 일요일' }));
  expect(box().props.value).toBe('2026-12-20');

  await view.unmount();
  await render(<Due min="2027-03-10" />);
  await fireEvent.press(screen.getByRole('button', { name: '기한 달력 열기' }));
  expect(screen.getByText('2027년 3월')).toBeTruthy();
  await screen.unmount();
  await render(<Due max="2026-10-05" />);
  await fireEvent.press(screen.getByRole('button', { name: '기한 달력 열기' }));
  expect(screen.getByText('2026년 10월')).toBeTruthy();
});

test('S23-A a time is set by a quick choice or by its parts, each part keeping the others', async () => {
  await render(<Clock clearable />);
  const time = () => screen.getByLabelText('시간 (선택, 예: 09:30)').props.value;
  await fireEvent.press(screen.getByRole('button', { name: '시간: 오후 6시' }));
  expect(time()).toBe('18:00');
  expect(selected('시간: 오후 6시')).toBe(true);
  expect(screen.getByText('⏰ 다른 시간')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '시간 지우기' }));
  expect(time()).toBe('');

  // From an empty field the clock starts at 9 in the morning.
  await fireEvent.press(screen.getByRole('button', { name: '시간 시간 고르기' }));
  expect(screen.queryByRole('radio', { checked: true })).toBeNull();
  await fireEvent.press(within(screen.getByLabelText('시간: 오전·오후')).getByRole('radio', { name: '오후' }));
  expect(time()).toBe('21:00');
  await fireEvent.press(within(screen.getByLabelText('시간: 시')).getByRole('radio', { name: '3시' }));
  expect(time()).toBe('15:00');
  await fireEvent.press(within(screen.getByLabelText('시간: 분')).getByRole('radio', { name: '30분' }));
  expect(time()).toBe('15:30');
  expect(screen.getAllByRole('radio', { checked: true }).map((radio) => radio.props.accessibilityLabel)).toEqual(['오후', '3시', '30분']);
  await fireEvent.press(screen.getByRole('button', { name: '시간 시간 닫기' }));
  expect(screen.getByText('⏰ 오후 3시 30분')).toBeTruthy();
  expect(selected('시간 시간 고르기')).toBe(true);
});

test('S23-A the clock reads midnight and noon as 12, and a typed minute that is not a choice checks none', async () => {
  await render(<Clock start="00:10" />);
  await fireEvent.press(screen.getByRole('button', { name: '시간 시간 고르기' }));
  expect(screen.getAllByRole('radio', { checked: true }).map((radio) => radio.props.accessibilityLabel)).toEqual(['오전', '12시', '10분']);
  await fireEvent.press(screen.getByRole('radio', { name: '오후' }));
  const field = screen.getByLabelText('시간 (선택, 예: 09:30)');
  expect(field.props.value).toBe('12:10');
  await fireEvent.press(screen.getByRole('radio', { name: '오전' }));
  expect(field.props.value).toBe('00:10');
  await fireEvent.changeText(field, '09:35');
  expect(screen.getAllByRole('radio', { checked: true }).map((radio) => radio.props.accessibilityLabel)).toEqual(['오전', '9시']);
  await fireEvent.press(screen.getByRole('radio', { name: '11시' }));
  expect(field.props.value).toBe('11:35');
  await fireEvent.changeText(field, '9시');
  expect(screen.queryByRole('radio', { checked: true })).toBeNull();
});
