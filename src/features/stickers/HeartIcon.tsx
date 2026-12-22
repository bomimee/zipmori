import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

/** S22-C: the family heart, a warm rose with a shine. Decoration: whatever it counts is said in words beside it. */
export const heartColor = '#E5636F';

export function HeartIcon({ size = 24, color = heartColor, faded = false }: { size?: number; color?: string; faded?: boolean }) {
  return <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden aria-hidden style={{ width: size, height: size }}>
    {/* The size as a style too: on the web a Reusables button shrinks the SVGs inside it unless an inline size wins. */}
    <Svg width={size} height={size} style={{ width: size, height: size }} viewBox="0 0 24 24">
      <Path d="M12 21.2 C5.2 16.4 2 12.6 2 8.7 C2 5.7 4.4 3.4 7.3 3.4 C9.3 3.4 11 4.5 12 6.2 C13 4.5 14.7 3.4 16.7 3.4 C19.6 3.4 22 5.7 22 8.7 C22 12.6 18.8 16.4 12 21.2Z"
        fill={faded ? '#E8D6C6' : color} />
      {!faded && <Path d="M5.6 7.4 Q6.6 5.8 8.6 6" stroke="#FFFFFF" strokeWidth={1.6} strokeLinecap="round" fill="none" opacity={0.75} />}
    </Svg>
  </View>;
}
