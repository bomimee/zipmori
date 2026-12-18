import { Platform, type AccessibilityState } from 'react-native';

type State = Pick<AccessibilityState, 'checked' | 'selected' | 'disabled' | 'busy'>;
type WebAria = { 'aria-checked'?: boolean | 'mixed'; 'aria-pressed'?: boolean; 'aria-busy'?: boolean };

/**
 * A control's state for screen readers on every platform. react-native-web 0.21 does not read `accessibilityState`;
 * it moves only `aria-*` props to the DOM (S21-L), so the web gets those as well. Native is unchanged.
 * - selected → `aria-pressed`: the selected things here are buttons, and `aria-selected` is not read on a button.
 * - disabled is left to the `disabled` prop, from which a web Pressable writes `aria-disabled` itself.
 */
export function a11yState(state: State): { accessibilityState: State } & WebAria {
  if (Platform.OS !== 'web') return { accessibilityState: state };
  const aria: WebAria = {};
  if (state.checked !== undefined) aria['aria-checked'] = state.checked;
  if (state.selected !== undefined) aria['aria-pressed'] = state.selected;
  if (state.busy !== undefined) aria['aria-busy'] = state.busy;
  return { accessibilityState: state, ...aria };
}
