import { Button as ReusableButton } from '@/components/ui/button';
import { Card as ReusableCard } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Text as ReusableText } from '@/components/ui/text';
import { useState, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { a11yState } from './a11y';
import { colors, fonts, spacing } from './theme';

// `belowHeader`: a native stack header already covers the top inset. `trailing` (S24-A) sits at the end of the title's line.
export function Screen({ title, children, belowHeader = false, trailing }: { title: string; children: ReactNode; belowHeader?: boolean; trailing?: ReactNode }) {
  return <SafeAreaView style={styles.screen} edges={belowHeader ? ['left', 'right'] : ['top', 'left', 'right']}><ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    {trailing ? <View style={styles.titleRow}><Text accessibilityRole="header" style={[styles.title, styles.titleWhole]}>{title}</Text>{trailing}</View>
      : <Text accessibilityRole="header" style={styles.title}>{title}</Text>}{children}
  </ScrollView></SafeAreaView>;
}
/**
 * S22-A: a screen whose top part stays in place while the rest scrolls under it, e.g. a preview that follows the
 * choices made below it.
 */
export function PinnedScreen({ title, pinned, children, belowHeader = false }: { title: string; pinned: ReactNode; children: ReactNode; belowHeader?: boolean }) {
  return <SafeAreaView style={styles.screen} edges={belowHeader ? ['left', 'right'] : ['top', 'left', 'right']}>
    <View style={styles.pinned}><View style={styles.pinnedContent}><Text accessibilityRole="header" style={styles.pinnedTitle}>{title}</Text>{pinned}</View></View>
    <ScrollView testID="pinned-screen-scroll" style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">{children}</ScrollView>
  </SafeAreaView>;
}
/** S22-E: a picture for the eye beside words that say the same; screen readers skip it. */
export function Emoji({ children, size = 22 }: { children: string; size?: number }) {
  return <Text accessible={false} importantForAccessibility="no" accessibilityElementsHidden aria-hidden style={{ fontSize: size, lineHeight: Math.round(size * 1.25) }}>{children}</Text>;
}
/**
 * S22-I: a small pressable picture and name, such as a place in a trail or an item kept in a place. 48 high like every
 * button; the label may say more than the chip shows. S23-D `stacked`: the picture above a short word, so the chip is
 * narrow enough to sit beside a row on a phone. S23-I `note`: a few words after the name that stay when a long name
 * is cut short (who has the item). S24-Q: in place of an emoji it takes a picture that is hidden from screen readers.
 */
export function ChipButton({ emoji, label, note = '', accessibilityLabel, onPress, disabled = false, stacked = false }: {
  emoji: string | ReactElement; label: string; note?: string; accessibilityLabel?: string; onPress: () => void; disabled?: boolean; stacked?: boolean;
}) {
  // As in ListRow, on the web the size classes (h-10, px-4, py-2) would otherwise beat the height and padding of the style.
  return <ReusableButton variant="outline" className={stacked ? 'h-auto px-2 py-1.5 sm:h-auto' : undefined} accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? (note ? `${label}, ${note}` : label)} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={[styles.choice, styles.outlineButton, styles.chip, stacked && styles.chipStacked, disabled && { opacity: 0.45 }]}>
    <View style={stacked ? styles.chipStack : styles.chipContent}>
      {typeof emoji === 'string' ? <Emoji size={stacked ? 20 : 16}>{emoji}</Emoji> : emoji}
      <ReusableText numberOfLines={1} style={stacked ? styles.chipStackText : styles.chipText}>{label}</ReusableText>
      {!!note && <ReusableText numberOfLines={1} style={styles.chipNote}>{`· ${note}`}</ReusableText>}
    </View>
  </ReusableButton>;
}
/**
 * S24-R: one mark in a circle at the end of a row, for what is done to the rows of a list again and again. The label says
 * to a screen reader what it does; for the eye the screen says once what the mark means. `selected`: what it opened is open.
 */
export function RoundButton({ mark, accessibilityLabel, selected = false, disabled = false, onPress }: {
  mark: string; accessibilityLabel: string; selected?: boolean; disabled?: boolean; onPress: () => void;
}) {
  // The classes as in ChipButton: on the web those of the button would beat the shape and colors of the style.
  return <ReusableButton variant="outline" className={`h-auto rounded-full px-0 py-0 sm:h-auto ${selected ? 'border-primary bg-secondary' : 'bg-card'}`} accessibilityRole="button" accessibilityLabel={accessibilityLabel} {...a11yState({ selected, disabled })}
    disabled={disabled} onPress={onPress} style={[styles.choice, styles.outlineButton, styles.round, selected && styles.roundOn, disabled && { opacity: 0.45 }]}>
    <Text accessible={false} importantForAccessibility="no" accessibilityElementsHidden aria-hidden style={styles.roundMark}>{mark}</Text>
  </ReusableButton>;
}
/** S22-I: a pressable picture tile with its name and short badges, two to a row (e.g. the places inside a place). */
export function TileButton({ emoji, title, badges = [], accessibilityLabel, onPress }: {
  emoji: string; title: string; badges?: string[]; accessibilityLabel?: string; onPress: () => void;
}) {
  return <ReusableButton variant="outline" accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? title} onPress={onPress} style={styles.tile}>
    <View style={styles.tileContent}>
      <Emoji size={30}>{emoji}</Emoji>
      <ReusableText numberOfLines={2} style={styles.tileTitle}>{title}</ReusableText>
      {badges.length > 0 && <View style={styles.badges}>{badges.map((badge) => <Text key={badge} style={styles.badge}>{badge}</Text>)}</View>}
    </View>
  </ReusableButton>;
}
/** S24-K: a word or a number on a filled tag beside a name. The words carry the meaning, the color only repeats it. */
export type BadgeContent = { text: string; tone: 'danger' | 'warn' };
function Badge({ text, tone }: BadgeContent) {
  return <Text style={[styles.mark, tone === 'danger' ? styles.markDanger : styles.markWarn]}>{text}</Text>;
}
export function Tiles({ children }: { children: ReactNode }) { return <View style={styles.tiles}>{children}</View>; }
/** S22-E: a picture and one short sentence, for an empty list or a short status line. */
export function EmptyState({ emoji, children }: { emoji: string; children: string }) {
  return <View style={styles.empty}><Emoji size={28}>{emoji}</Emoji><View style={styles.emptyText}><Body>{children}</Body></View></View>;
}
export function Card({ children }: { children: ReactNode }) { return <ReusableCard style={styles.card}>{children}</ReusableCard>; }
export function Heading({ children }: { children: ReactNode }) { return <Text accessibilityRole="header" style={styles.heading}>{children}</Text>; }
export function Body({ children }: { children: ReactNode }) { return <ReusableText style={styles.body}>{children}</ReusableText>; }
export function StatusMessage({ children }: { children: ReactNode }) {
  // Android supports ARIA role="status", but rejects accessibilityRole="status".
  return <Text role="status" accessibilityLiveRegion="polite">{children}</Text>;
}
type ButtonVariant = 'primary' | 'outline' | 'danger';
// `accessibilityLabel` names a short visible label in full, e.g. "완료" read as "분리수거 바로 완료".
export function Button({ label, onPress, disabled = false, variant = 'primary', accessibilityLabel }: { label: string; onPress: () => void; disabled?: boolean; variant?: ButtonVariant; accessibilityLabel?: string }) {
  return <ReusableButton variant={variant === 'outline' ? 'outline' : variant === 'danger' ? 'destructive' : 'default'} accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={[styles.button, variant === 'outline' && styles.outlineButton, variant === 'danger' && styles.dangerButton, disabled && { opacity: 0.45 }]}>
    <ReusableText style={[styles.buttonText, variant === 'outline' && { color: colors.primary }]}>{label}</ReusableText>
  </ReusableButton>;
}
// A tappable list entry: a title with an optional secondary line, read as one label.
/**
 * `leading` sits before the text, as decoration: the row is still read as its title and detail. `urgent` (S24-B) gives
 * the second line the color of a warning; its words say why. `done` (S24-H) crosses the title out, as on the shopping
 * list; the checkbox beside the row and its words say so too. `badge` (S24-K) is a mark beside the title, read after it.
 */
export function ListRow({ title, detail, onPress, disabled = false, leading, urgent = false, done = false, badge }: {
  title: string; detail?: string; onPress: () => void; disabled?: boolean; leading?: ReactNode; urgent?: boolean; done?: boolean; badge?: BadgeContent;
}) {
  // h-auto: on the web the Reusables size classes (h-10, sm:h-9) come after React Native Web's own and beat the
  // `height: 'auto'` of the row style, so a row whose text wraps past its 56px spilled over its neighbours (S23-D).
  const name = <ReusableText style={[styles.rowTitle, !!badge && styles.rowTitleMarked, done && styles.rowTitleDone]}>{title}</ReusableText>;
  return <ReusableButton variant="outline" className="h-auto sm:h-auto" accessibilityRole="button" accessibilityLabel={[title, badge?.text, detail].filter(Boolean).join(', ')} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={[styles.row, disabled && { opacity: 0.45 }]}>
    <View style={styles.rowContent}>
      {leading}
      <View style={styles.rowText}>{badge ? <View style={styles.rowMarked}>{name}<Badge {...badge} /></View> : name}{!!detail && <ReusableText style={[styles.rowDetail, urgent && { color: colors.danger }]}>{detail}</ReusableText>}</View>
    </View>
  </ReusableButton>;
}
/**
 * S23-A: a short pressable choice that shows whether it is the one in effect, such as a quick date. `badge` (S24-K) is a
 * mark after the label; what it means has to be in the accessibilityLabel.
 */
export function PillButton({ label, accessibilityLabel, selected = false, disabled = false, onPress, badge }: {
  label: string; accessibilityLabel?: string; selected?: boolean; disabled?: boolean; onPress: () => void; badge?: BadgeContent;
}) {
  return <ReusableButton variant={selected ? 'default' : 'outline'} accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} {...a11yState({ selected, disabled })}
    disabled={disabled} onPress={onPress} style={[styles.choice, selected ? undefined : styles.outlineButton, disabled && { opacity: 0.45 }]}>
    <ReusableText style={[styles.buttonText, !selected && { color: colors.primary }]}>{label}</ReusableText>
    {!!badge && <Badge {...badge} />}
  </ReusableButton>;
}
export type Choice<T extends string> = { value: T; label: string };
// Single choice from a short fixed list, exposed as a radio group.
/** `accessibilityLabel` names the group in full when the visible label is short, e.g. "시" read as "기한 시간: 시". */
export function ChoiceGroup<T extends string>({ label, accessibilityLabel = label, options, value, onChange, error, disabled = false }: {
  label: string; accessibilityLabel?: string; options: readonly Choice<T>[]; value: T | ''; onChange: (value: T) => void; error?: string; disabled?: boolean;
}) {
  return <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <View role="radiogroup" accessibilityLabel={accessibilityLabel} style={styles.choices}>
      {options.map((option) => {
        const checked = option.value === value;
        // The Reusables Button defaults to role="button", which outranks accessibilityRole.
        return <ReusableButton key={option.value} variant={checked ? 'default' : 'outline'} role="radio" accessibilityLabel={option.label} {...a11yState({ checked, disabled })} disabled={disabled} onPress={() => onChange(option.value)}
          style={[styles.choice, checked ? undefined : styles.outlineButton, disabled && { opacity: 0.45 }]}>
          <ReusableText style={[styles.buttonText, !checked && { color: colors.primary }]}>{option.label}</ReusableText>
        </ReusableButton>;
      })}
    </View>
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
  </View>;
}
/**
 * S23-K: one picture from a set, or none, as a radio group of tiles with the picture above its word (TSK002_Picture).
 * The word names the tile for a screen reader too. Until '그림 고르기' only the choice shows, picture and word.
 */
export function PictureChoiceGroup<T extends string>({ label, options, value, onChange, noneLabel = '없음', disabled = false }: {
  label: string; options: readonly { value: T; emoji: string; word: string }[]; value: string | null; onChange: (value: T | null) => void;
  noneLabel?: string; disabled?: boolean;
}) {
  // Folded to what is chosen until asked for: the tiles take several lines of a form. They stay open after a choice,
  // so that a screen reader's focus is not taken away with them.
  const [open, setOpen] = useState(false);
  const chosen = options.find((option) => option.value === value);
  const tile = (key: string, word: string, emoji: string | null, checked: boolean, press: () => void) =>
    // As in ListRow, on the web the size classes (h-10, px-4, py-2) would otherwise beat the height and padding of the style.
    <ReusableButton key={key} variant={checked ? 'default' : 'outline'} role="radio" accessibilityLabel={word} {...a11yState({ checked, disabled })}
      disabled={disabled} onPress={press} className="h-auto px-1 py-1.5 sm:h-auto"
      style={[styles.pictureTile, checked ? undefined : styles.outlineButton, disabled && { opacity: 0.45 }]}>
      <View style={styles.chipStack}>
        {emoji ? <Emoji size={24}>{emoji}</Emoji> : <View style={styles.pictureNone} />}
        <ReusableText numberOfLines={1} style={[styles.chipStackText, checked && { color: colors.surface }]}>{word}</ReusableText>
      </View>
    </ReusableButton>;
  return <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <View style={styles.pictureNow}>
      {chosen && <Emoji size={28}>{chosen.emoji}</Emoji>}
      {/* A name this app does not know (a newer server's) is a picture all the same, only not shown. */}
      <Text style={styles.pictureWord}>{chosen ? chosen.word : value === null ? noneLabel : '이 앱에 없는 그림'}</Text>
      <Button variant="outline" label={open ? '그림 닫기' : '그림 고르기'} onPress={() => setOpen((now) => !now)} disabled={disabled} />
    </View>
    {open && <View role="radiogroup" accessibilityLabel={label} style={styles.choices}>
      {tile('', noneLabel, null, value === null, () => onChange(null))}
      {options.map((option) => tile(option.value, option.word, option.emoji, option.value === value, () => onChange(option.value)))}
    </View>}
  </View>;
}
// Several choices from a short list, exposed as checkboxes; a check mark shows the choice besides the fill.
export function MultiChoiceGroup<T extends string>({ label, accessibilityLabel = label, options, values, onChange, error, disabled = false }: {
  label: string; accessibilityLabel?: string; options: readonly Choice<T>[]; values: readonly T[]; onChange: (values: T[]) => void; error?: string; disabled?: boolean;
}) {
  return <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <View role="group" accessibilityLabel={accessibilityLabel} style={styles.choices}>
      {options.map((option) => {
        const checked = values.includes(option.value);
        const toggle = () => onChange(checked ? values.filter((value) => value !== option.value) : [...values, option.value]);
        return <ReusableButton key={option.value} variant={checked ? 'default' : 'outline'} role="checkbox" accessibilityLabel={option.label} {...a11yState({ checked, disabled })} disabled={disabled} onPress={toggle}
          style={[styles.choice, checked ? undefined : styles.outlineButton, disabled && { opacity: 0.45 }]}>
          <ReusableText style={[styles.buttonText, !checked && { color: colors.primary }]}>{checked ? `✓ ${option.label}` : option.label}</ReusableText>
        </ReusableButton>;
      })}
    </View>
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
  </View>;
}
// An on/off setting: the label (and detail) name the switch, which reads as on or off; a wide touch area.
export function ToggleRow({ label, detail, value, onChange, disabled = false }: {
  label: string; detail?: string; value: boolean; onChange: (value: boolean) => void; disabled?: boolean;
}) {
  // The whole row toggles: the switch is 16~18px tall and the web ignores hitSlop. The row is not a control of its own
  // (no role, no tab stop; a web Pressable needs tabIndex for that, focusable is not read); screen readers and the
  // keyboard use the switch, which carries the full label.
  return <Pressable style={styles.toggle} accessible={false} tabIndex={-1} disabled={disabled} onPress={() => onChange(!value)}>
    <View style={styles.rowText}><Text style={styles.label}>{label}</Text>{!!detail && <Text style={styles.rowDetail}>{detail}</Text>}</View>
    <Switch checked={value} onCheckedChange={onChange} disabled={disabled}
      accessibilityLabel={detail ? `${label}, ${detail}` : label} accessibilityState={{ checked: value, disabled }} />
  </Pressable>;
}
export type FieldProps =ComponentProps<typeof Input> & { label: string; error?: string; endAdornment?: ReactNode };
export function Field({ label, accessibilityLabel = label, error, endAdornment, style, ...inputProps }: FieldProps) {
  return <View style={styles.field}><Text style={styles.label}>{label}</Text><View>
    <Input {...inputProps} accessibilityLabel={accessibilityLabel} accessibilityHint={error} style={[styles.input, endAdornment ? { paddingRight: 60 } : undefined, error ? { borderColor: colors.danger } : undefined, style]} />
    {endAdornment && <View style={styles.endAdornment}>{endAdornment}</View>}
  </View>{!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}</View>;
}
export function Feedback({ state, onRetry }: { state: 'loading' | 'empty' | 'error'; onRetry?: () => void }) {
  if (state === 'loading') return <View accessible accessibilityRole="progressbar" {...a11yState({ busy: true })} accessibilityLabel="불러오는 중"><ActivityIndicator accessible={false} color={colors.primary} /><Body>불러오는 중이에요.</Body></View>;
  return <Card>{state === 'empty' ? <Body>아직 등록된 내용이 없어요.</Body> : <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>불러오지 못했어요. 다시 시도해 주세요.</Text>}{state === 'error' && onRetry && <Button label="다시 시도" onPress={onRetry} />}</Card>;
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background }, content: { padding: spacing.large, gap: spacing.medium, maxWidth: 640, width: '100%', alignSelf: 'center' },
  // The heading font is bold itself; a fontWeight on a custom family can make Android fall back to the system font.
  title: { fontSize: 28, fontFamily: fonts.heading, color: colors.text, marginVertical: spacing.medium },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.medium },
  // What sits beside the title gives way, not the title: on the web a text shrinks and wraps unless told not to.
  titleWhole: { flexShrink: 0 },
  pinned: { backgroundColor: colors.background, borderBottomWidth: 1, borderBottomColor: colors.border },
  pinnedContent: { paddingHorizontal: spacing.large, paddingBottom: spacing.medium, gap: spacing.small, maxWidth: 640, width: '100%', alignSelf: 'center' },
  pinnedTitle: { fontSize: 22, fontFamily: fonts.heading, color: colors.text, marginTop: spacing.small },
  heading: { fontSize: 18, fontFamily: fonts.heading, color: colors.text },
  card: { padding: spacing.medium, gap: spacing.medium, backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.border },
  body: { fontSize: 16, lineHeight: 25, color: colors.muted }, label: { fontSize: 15, fontWeight: '600', color: colors.text },
  field: { gap: spacing.small }, input: { minHeight: 48, padding: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 10, color: colors.text, backgroundColor: colors.surface },
  endAdornment: { position: 'absolute', right: 0, top: 0, bottom: 0, justifyContent: 'center' },
  error: { color: colors.danger, fontSize: 14 }, button: { minHeight: 48, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary, borderRadius: 12, padding: 12 },
  buttonText: { color: colors.surface, fontSize: 16, fontWeight: '600' },
  outlineButton: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  dangerButton: { backgroundColor: colors.danger },
  row: { height: 'auto', minHeight: 56, justifyContent: 'flex-start', paddingVertical: 12, paddingHorizontal: 16, borderRadius: 12, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  // flexGrow: the web Reusables button centers its content with a class that beats justifyContent; filling the row keeps
  // the text at the start, as on native.
  rowContent: { flexDirection: 'row', alignItems: 'center', gap: 12, flexGrow: 1, flexShrink: 1 },
  rowText: { flexShrink: 1, gap: 2 }, rowTitle: { fontSize: 16, fontWeight: '600', color: colors.text },
  rowTitleDone: { color: colors.muted, textDecorationLine: 'line-through' }, rowDetail: { fontSize: 14, color: colors.muted },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.small },
  empty: { flexDirection: 'row', alignItems: 'center', gap: spacing.small },
  chip: { paddingHorizontal: 12, maxWidth: '100%' },
  chipContent: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  chipText: { fontSize: 15, fontWeight: '600', color: colors.text, flexShrink: 1 },
  // The name gives way first; the note is cut only when it is long itself (a nickname has up to 30 letters).
  chipNote: { fontSize: 15, fontWeight: '600', color: colors.text, flexShrink: 0, maxWidth: 140 },
  chipStacked: { height: 'auto', paddingHorizontal: 8, paddingVertical: 6, borderRadius: 16 },
  chipStack: { alignItems: 'center' },
  chipStackText: { fontSize: 13, fontWeight: '600', color: colors.text },
  pictureTile: { width: 68, height: 'auto', minHeight: 64, paddingHorizontal: 4, paddingVertical: 6, borderRadius: 16 },
  pictureNone: { height: 30 },
  pictureNow: { flexDirection: 'row', alignItems: 'center', gap: spacing.small },
  pictureWord: { flex: 1, fontSize: 16, color: colors.text },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.small },
  // Two to a row: 47% twice plus the 8px gap fits from a 200px wide card up.
  tile: { flexBasis: '47%', flexGrow: 0, height: 'auto', minHeight: 104, paddingVertical: 12, paddingHorizontal: 12, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  tileContent: { alignItems: 'flex-start', gap: 4, flexGrow: 1, alignSelf: 'stretch' },
  tileTitle: { fontSize: 16, fontWeight: '600', color: colors.text },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  badge: { fontSize: 13, color: colors.sageText, backgroundColor: colors.sage, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2, overflow: 'hidden' },
  mark: { fontSize: 13, fontWeight: '700', borderRadius: 8, paddingHorizontal: 7, paddingVertical: 2, overflow: 'hidden' },
  markDanger: { color: colors.surface, backgroundColor: colors.danger },
  markWarn: { color: colors.warnText, backgroundColor: colors.warn },
  // A long name wraps within the line and the mark follows on the next one.
  rowMarked: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6, rowGap: 2 }, rowTitleMarked: { flexShrink: 1 },
  emptyText: { flex: 1 },
  toggle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.medium, minHeight: 48 },
  // 48: the touch size of every button (the design's 44px chips are drawn at 48, DECISIONS '디자인 방향').
  // S21-O: one-letter choices ('월', '나') were 45~47px wide on the web; the touch area is 48 both ways.
  choice: { minHeight: 48, minWidth: 48, paddingHorizontal: 16, borderRadius: 24 },
  round: { width: 48, height: 48, paddingHorizontal: 0, paddingVertical: 0 },
  roundOn: { backgroundColor: colors.soft, borderColor: colors.primary },
  roundMark: { fontSize: 20, lineHeight: 26, fontWeight: '700', color: colors.primary },
});
