import { useState } from 'react';
import { Keyboard, StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { QuickAddField } from '../QuickAddField';

function Line({ onAdd, busy = false, error, notice }: { onAdd: (text: string) => void; busy?: boolean; error?: string; notice?: string }) {
  const [value, setValue] = useState('');
  return <QuickAddField label="살 것" addLabel="살 것 추가" placeholder="예: 우유" value={value} onChangeText={setValue}
    onAdd={() => onAdd(value)} busy={busy} error={error} notice={notice} maxLength={100} />;
}
const field = () => screen.getByLabelText('살 것');
const add = () => screen.getByRole('button', { name: '살 것 추가' });

afterEach(() => { jest.restoreAllMocks(); });

test('S23-B nothing is added from an empty line: the button is off and the done key only closes the keyboard', async () => {
  const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
  const onAdd = jest.fn();
  await render(<Line onAdd={onAdd} />);
  expect(add()).toBeDisabled();
  await fireEvent.changeText(field(), '   ');
  expect(add()).toBeDisabled();
  await fireEvent.press(add());
  expect(dismiss).not.toHaveBeenCalled();
  await fireEvent(field(), 'submitEditing');
  expect(onAdd).not.toHaveBeenCalled();
  expect(dismiss).toHaveBeenCalledTimes(1);
});

test('S23-B the button and the done key both add what was typed, and the done key leaves the keyboard open for the next line', async () => {
  const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
  const onAdd = jest.fn();
  await render(<Line onAdd={onAdd} />);
  await fireEvent.changeText(field(), '우유');
  expect(add()).toBeEnabled();
  await fireEvent.press(add());
  await fireEvent(field(), 'submitEditing');
  expect(onAdd.mock.calls).toEqual([['우유'], ['우유']]);
  expect(dismiss).not.toHaveBeenCalled();
  // Native reads submitBehavior; react-native-web 0.21 reads blurOnSubmit.
  expect(field().props).toMatchObject({ submitBehavior: 'submit', blurOnSubmit: false, returnKeyType: 'done', maxLength: 100, placeholder: '예: 우유' });
  // 48 high and at least as wide, like every button; the field keeps the typed text clear of it.
  const button = StyleSheet.flatten(add().props.style);
  expect(button.minHeight).toBe(48);
  expect(button.minWidth).toBeGreaterThanOrEqual(48);
  expect(StyleSheet.flatten(field().props.style).paddingRight).toBeGreaterThan(button.minWidth);
});

test('S23-B while an add runs the button is off and busy; a failure is an alert on the field and a result is a status', async () => {
  const onAdd = jest.fn();
  const view = await render(<Line onAdd={onAdd} busy />);
  await fireEvent.changeText(field(), '우유');
  expect(add()).toBeDisabled();
  expect(add().props.accessibilityState).toMatchObject({ busy: true, disabled: true });
  await fireEvent.press(add());
  expect(onAdd).not.toHaveBeenCalled();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('status')).toBeNull();

  await view.rerender(<Line onAdd={onAdd} error="저장하지 못했어요." />);
  expect(screen.getByRole('alert')).toHaveTextContent('저장하지 못했어요.');
  expect(field().props.accessibilityHint).toBe('저장하지 못했어요.');
  expect(field().props.value).toBe('우유');
  expect(add()).toBeEnabled();

  await view.rerender(<Line onAdd={onAdd} notice="살 것에 추가했어요: 우유" />);
  expect(screen.queryByRole('alert')).toBeNull();
  const status = screen.getByRole('status');
  expect(status).toHaveTextContent('살 것에 추가했어요: 우유');
  expect(status.props.accessibilityLiveRegion).toBe('polite');
});
