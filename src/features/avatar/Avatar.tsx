import { View } from 'react-native';
import Svg, { Circle, ClipPath, Defs, Ellipse, G, Path } from 'react-native-svg';
import { avatarShapes, type AvatarShape } from './avatarArt';
import type { AvatarStyle } from './avatarOptions';
import { avatarColors } from './avatars';

function Shape({ shape }: { shape: AvatarShape }) {
  const { tag, fill = 'none', stroke, strokeWidth, opacity } = shape;
  const paint = { fill, stroke, strokeWidth, opacity, strokeLinecap: stroke ? 'round' as const : undefined, strokeLinejoin: stroke ? 'round' as const : undefined };
  if (shape.tag === 'circle') return <Circle cx={shape.cx} cy={shape.cy} r={shape.r} {...paint} />;
  if (shape.tag === 'ellipse') return <Ellipse cx={shape.cx} cy={shape.cy} rx={shape.rx} ry={shape.ry} {...paint} />;
  return tag === 'path' ? <Path d={shape.d} {...paint} /> : null;
}

/**
 * S21-B: a member's character, drawn from their avatar style (S22-B: the drawing in avatarArt.ts). With `label` it is
 * announced as an image; without, it is decoration next to a name that is read already.
 */
export function Avatar({ style, size = 40, label }: { style: AvatarStyle; size?: number; label?: string }) {
  const color = avatarColors(style);
  return <View accessible={!!label} accessibilityRole={label ? 'image' : undefined} accessibilityLabel={label}
    importantForAccessibility={label ? 'yes' : 'no-hide-descendants'} accessibilityElementsHidden={!label} aria-hidden={!label}
    style={{ width: size, height: size }}>
    {/* The size as a style too: on the web a Reusables button shrinks the SVGs inside it to 16px unless an inline size wins. */}
    <Svg width={size} height={size} style={{ width: size, height: size }} viewBox="0 0 40 40">
      <Defs><ClipPath id="zipmori-avatar-circle"><Circle cx={20} cy={20} r={20} /></ClipPath></Defs>
      <Circle cx={20} cy={20} r={20} fill={color.tint} />
      <G clipPath="url(#zipmori-avatar-circle)">
        {avatarShapes(style, color).map((shape, index) => <Shape key={index} shape={shape} />)}
      </G>
    </Svg>
  </View>;
}
