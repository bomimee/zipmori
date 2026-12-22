import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, fonts } from '@/shared/ui/theme';
import { HeartIcon } from './HeartIcon';
import { onHeartBurst, type HeartBurst } from './heartBurst';
import { StickerArt } from './StickerArt';

const native = Platform.OS !== 'web';
const heartSize = 40;
const jarHeart = 28;

/**
 * S22-C: after work that earned hearts, hearts pop up mid-screen and fly into a heart jar at the top right, whose count
 * then goes up; a sticker they opened pops out under the jar. Drawn over every screen and never touched. Screen
 * readers hear the finished work's message instead, so the drawing is hidden from them. With reduced motion the jar
 * only shows the new count.
 */
export function HeartBurstLayer() {
  const [burst, setBurst] = useState<(HeartBurst & { key: number }) | null>(null);
  const next = useRef(0);
  useEffect(() => onHeartBurst((value) => { next.current += 1; setBurst({ ...value, key: next.current }); }), []);
  if (!burst) return null;
  return <Burst key={burst.key} burst={burst} onDone={() => setBurst((current) => (current?.key === burst.key ? null : current))} />;
}

function Burst({ burst, onDone }: { burst: HeartBurst; onDone: () => void }) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const count = Math.min(5, burst.earned * 2 + 1);
  const [flights] = useState(() => Array.from({ length: count }, () => new Animated.Value(0)));
  const [jar] = useState(() => new Animated.Value(0));
  const [bump] = useState(() => new Animated.Value(1));
  const [sticker] = useState(() => new Animated.Value(0));
  const [total, setTotal] = useState(Math.max(0, burst.total - burst.earned));
  const done = useRef(onDone);
  useLayoutEffect(() => { done.current = onDone; });

  useEffect(() => {
    let running: Animated.CompositeAnimation | null = null;
    let active = true;
    const play = (animation: Animated.CompositeAnimation, then?: () => void) => {
      if (!active) return;
      running = animation;
      animation.start(({ finished }) => { if (finished && active) then?.(); });
    };
    const arrive = () => {
      setTotal(burst.total);
      play(Animated.sequence([
        Animated.parallel([
          Animated.sequence([
            Animated.timing(bump, { toValue: 1.35, duration: 140, useNativeDriver: native }),
            Animated.spring(bump, { toValue: 1, friction: 4, useNativeDriver: native }),
          ]),
          Animated.timing(sticker, { toValue: burst.sticker ? 1 : 0, duration: 320, easing: Easing.out(Easing.back(2)), useNativeDriver: native }),
        ]),
        Animated.delay(burst.sticker ? 1400 : 700),
        Animated.timing(jar, { toValue: 0, duration: 260, useNativeDriver: native }),
      ]), () => done.current());
    };
    void AccessibilityInfo.isReduceMotionEnabled().catch(() => false).then((reduced) => {
      const show = Animated.timing(jar, { toValue: 1, duration: reduced ? 1 : 200, useNativeDriver: native });
      if (reduced) {
        play(show, arrive);
        return;
      }
      play(Animated.sequence([
        show,
        Animated.stagger(110, flights.map((flight) =>
          Animated.timing(flight, { toValue: 1, duration: 950, easing: Easing.inOut(Easing.cubic), useNativeDriver: native }))),
      ]), arrive);
    });
    return () => { active = false; running?.stop(); };
  }, [burst, bump, flights, jar, sticker]);

  // From a little below the middle of the screen, each heart pops up, then arcs to the jar's heart.
  const from = { x: width / 2, y: height * 0.58 };
  const to = { x: width - 16 - 18 - jarHeart / 2 - 34, y: insets.top + 12 + jarHeart / 2 };
  return <View pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden aria-hidden style={StyleSheet.absoluteFill}>
    {flights.map((flight, index) => {
      const spread = (index - (count - 1) / 2) * 34;
      const startX = from.x + spread;
      const startY = from.y + (index % 2) * 18;
      const peakY = startY - 70;
      return <Animated.View key={index} testID="flying-heart" style={[styles.heart, {
        opacity: flight.interpolate({ inputRange: [0, 0.08, 0.88, 1], outputRange: [0, 1, 1, 0] }),
        transform: [
          { translateX: flight.interpolate({ inputRange: [0, 0.3, 1], outputRange: [startX - heartSize / 2, startX - heartSize / 2, to.x - heartSize / 2] }) },
          { translateY: flight.interpolate({ inputRange: [0, 0.3, 0.65, 1], outputRange: [startY - heartSize / 2, peakY - heartSize / 2, (peakY + to.y) / 2 - 60, to.y - heartSize / 2] }) },
          { scale: flight.interpolate({ inputRange: [0, 0.14, 0.3, 0.85, 1], outputRange: [0.2, 1.35, 1, 0.75, 0.35] }) },
        ],
      }]}><HeartIcon size={heartSize} /></Animated.View>;
    })}
    <Animated.View testID="heart-jar" style={[styles.jar, { top: insets.top + 12, opacity: jar, transform: [{ scale: bump }] }]}>
      <HeartIcon size={jarHeart} />
      <Text style={styles.total}>{total}</Text>
    </Animated.View>
    {!!burst.sticker && <Animated.View testID="opened-sticker" style={[styles.sticker, { top: insets.top + 64, opacity: sticker,
      transform: [{ scale: sticker.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) }] }]}>
      <StickerArt id={burst.sticker} />
      <Text style={styles.opened}>새 스티커!</Text>
    </Animated.View>}
  </View>;
}

const styles = StyleSheet.create({
  heart: { position: 'absolute', left: 0, top: 0, width: heartSize, height: heartSize },
  jar: { position: 'absolute', right: 16, flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8, paddingHorizontal: 14,
    borderRadius: 24, backgroundColor: colors.surface, borderWidth: 2, borderColor: '#F2B8BD',
    shadowColor: '#3B2A20', shadowOpacity: 0.15, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4 },
  total: { fontFamily: fonts.heading, fontSize: 22, color: colors.text, minWidth: 24, textAlign: 'center' },
  sticker: { position: 'absolute', right: 16, alignItems: 'center', padding: 10, borderRadius: 20, backgroundColor: colors.surface,
    borderWidth: 2, borderColor: colors.primary, elevation: 4 },
  opened: { fontSize: 14, fontWeight: '700', color: colors.primary },
});
