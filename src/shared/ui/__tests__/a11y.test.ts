import { Platform } from 'react-native';
import { a11yState } from '../a11y';

// S21-L: react-native-web reads aria-* props only, so the web gets them besides accessibilityState.
afterEach(() => jest.restoreAllMocks());

test('native keeps accessibilityState alone', () => {
  expect(Platform.OS).not.toBe('web');
  expect(a11yState({ checked: true, disabled: false })).toEqual({ accessibilityState: { checked: true, disabled: false } });
  expect(a11yState({ selected: false })).toEqual({ accessibilityState: { selected: false } });
});

test('the web also gets aria-checked, aria-pressed for selected, and aria-busy; disabled is left to the disabled prop', () => {
  jest.replaceProperty(Platform, 'OS', 'web');
  expect(a11yState({ checked: false, disabled: true })).toEqual({ accessibilityState: { checked: false, disabled: true }, 'aria-checked': false });
  expect(a11yState({ checked: true })).toEqual(expect.objectContaining({ 'aria-checked': true }));
  expect(a11yState({ selected: true })).toEqual({ accessibilityState: { selected: true }, 'aria-pressed': true });
  expect(a11yState({ selected: false })).toEqual(expect.objectContaining({ 'aria-pressed': false }));
  expect(a11yState({ busy: true })).toEqual({ accessibilityState: { busy: true }, 'aria-busy': true });
  expect(a11yState({ disabled: true })).toEqual({ accessibilityState: { disabled: true } });
});
