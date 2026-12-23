import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button as ReusableButton } from '@/components/ui/button';
import { Text as ReusableText } from '@/components/ui/text';
import {
  addDays, addMonths, comingSaturday, dayInWords, formatDay, householdToday, isCalendarDate, isClockTime, monthStart, monthWeeks, nextMonday,
  timeInWords, weekdayLabels,
} from '@/shared/dates';
import { a11yState } from './a11y';
import { ChoiceGroup, Field, PillButton, type FieldProps } from './components';
import { colors, spacing } from './theme';

/**
 * S23-A: dates and times are picked, not typed. Each field keeps its text box (far dates, keyboards, screen readers)
 * and adds quick choices and a calendar or clock under it. The form's own checks still decide what is saved.
 */
export type DayPreset = { label: string; day: string };
export type TimePreset = { label: string; time: string };

/** Quick days for something to do soon, for something that already happened, and for a date months or years away. */
export const soonDays = (today: string): DayPreset[] => [
  { label: '오늘', day: today }, { label: '내일', day: addDays(today, 1) },
  { label: '토요일', day: comingSaturday(today) }, { label: '다음 주 월요일', day: nextMonday(today) },
];
export const pastDays = (today: string): DayPreset[] => [
  { label: '오늘', day: today }, { label: '어제', day: addDays(today, -1) },
  { label: '일주일 전', day: addDays(today, -7) }, { label: '한 달 전', day: addMonths(today, -1) },
];
export const laterDays = (from: string, months: readonly number[] = [1, 6, 12, 24]): DayPreset[] =>
  months.map((count) => ({ label: count % 12 ? `${count}개월 뒤` : `${count / 12}년 뒤`, day: addMonths(from, count) }));
export const dayTimes: TimePreset[] = [
  { label: '오전 9시', time: '09:00' }, { label: '낮 12시', time: '12:00' }, { label: '오후 6시', time: '18:00' }, { label: '오후 9시', time: '21:00' },
];

/** "기한 (선택, 예: 2026-03-01)" is the field "기한": what its quick choices and calendar are named after. */
const fieldName = (label: string) => label.replace(/\s*\(.*\)\s*$/, '');

type Picker = { disabled?: boolean; /** An optional field can be emptied without typing. */ clearable?: boolean };
type DateFieldProps = Omit<FieldProps, 'value' | 'onChangeText'> & Picker & {
  value: string;
  onChangeText: (day: string) => void;
  /** Quick days; ones out of range, or the same day twice, are left out. */
  presets?: readonly DayPreset[];
  today?: string;
  /** The first and last day the calendar offers. Typed text is still checked by the form. */
  min?: string;
  max?: string;
};

export function DateField({ label, value, onChangeText, presets = [], today = householdToday(), min, max, disabled = false, clearable = false, ...field }: DateFieldProps) {
  const name = fieldName(label);
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(today);
  const text = value.trim();
  const picked = isCalendarDate(text) ? text : '';
  const allowed = (day: string) => (!min || day >= min) && (!max || day <= max);
  const quick = presets.filter((preset, index) => allowed(preset.day) && presets.findIndex((other) => other.day === preset.day) === index);
  const offQuick = !!picked && !quick.some((preset) => preset.day === picked);
  const choose = (day: string) => { onChangeText(day); setOpen(false); };
  const toggle = () => {
    // Opens on the chosen month, else on the nearest month that can be picked.
    if (!open) setShown(picked || (min && today < min ? min : max && today > max ? max : today));
    setOpen(!open);
  };
  return <View style={styles.wrap}>
    <Field label={label} value={value} onChangeText={onChangeText} maxLength={10} editable={!disabled} {...field} />
    <View style={styles.chips}>
      {quick.map((preset) => <PillButton key={preset.label} label={preset.label} accessibilityLabel={`${name}: ${preset.label}`} selected={preset.day === picked}
        disabled={disabled} onPress={() => choose(preset.day)} />)}
      <PillButton label={open ? '달력 닫기' : offQuick ? `📅 ${formatDay(picked, today)}` : '📅 달력'} accessibilityLabel={`${name} 달력 ${open ? '닫기' : '열기'}`}
        selected={!open && offQuick} disabled={disabled} onPress={toggle} />
      {clearable && !!text && <PillButton label="지우기" accessibilityLabel={`${name} 지우기`} disabled={disabled} onPress={() => { onChangeText(''); setOpen(false); }} />}
    </View>
    {open && <MonthGrid name={name} shown={shown} picked={picked} today={today} allowed={allowed} onShow={setShown} onPick={choose} />}
  </View>;
}

// On the web the Reusables button's size classes beat the style, as in the calendar tab (S21-I): the same layout as classes.
const cellClass = 'h-auto sm:h-auto flex-col gap-0 px-0 py-1 whitespace-normal';
const stepClass = 'h-auto sm:h-auto px-3';
function MonthGrid({ name, shown, picked, today, allowed, onShow, onPick }: {
  name: string; shown: string; picked: string; today: string; allowed: (day: string) => boolean; onShow: (day: string) => void; onPick: (day: string) => void;
}) {
  const first = monthStart(shown);
  // Words, not bare arrows: the month steps sit beside the title and the year steps under the grid, so the title keeps
  // its line on a 390px phone.
  const step = (label: string, spoken: string, months: number, wide = false) => <ReusableButton variant="outline" className={stepClass} accessibilityRole="button"
    accessibilityLabel={`${name} 달력: ${spoken}`} onPress={() => onShow(addMonths(first, months))} style={[styles.step, wide && styles.wideStep]}>
    <ReusableText style={styles.stepText}>{label}</ReusableText>
  </ReusableButton>;
  return <View accessibilityLabel={`${name} 달력`} style={styles.calendar}>
    <View style={styles.nav}>
      {step('‹ 이전 달', '이전 달', -1)}
      <Text accessibilityLiveRegion="polite" style={styles.month}>{`${Number(first.slice(0, 4))}년 ${Number(first.slice(5, 7))}월`}</Text>
      {step('다음 달 ›', '다음 달', 1)}
    </View>
    <View style={styles.week}>
      {weekdayLabels.map((weekday) => <Text key={weekday} importantForAccessibility="no" style={[styles.cell, styles.weekday]}>{weekday}</Text>)}
    </View>
    {monthWeeks(first).map((week) => <View key={week.find(Boolean) ?? ''} style={styles.week}>
      {week.map((day, index) => {
        if (!day) return <View key={`blank-${index}`} style={styles.cell} />;
        const selected = day === picked;
        const off = !allowed(day);
        return <ReusableButton key={day} variant={selected ? 'default' : 'ghost'} className={cellClass} role="button"
          accessibilityLabel={day === today ? `${dayInWords(day, today)}, 오늘` : dayInWords(day, today)} {...a11yState({ selected, disabled: off })} disabled={off}
          onPress={() => onPick(day)} style={[styles.cell, styles.day, day === today && !selected && styles.today, off && styles.off]}>
          <ReusableText style={[styles.dayNumber, selected && styles.pickedText]}>{Number(day.slice(8, 10))}</ReusableText>
        </ReusableButton>;
      })}
    </View>)}
    <View style={styles.nav}>{step('« 1년 전', '이전 해', -12, true)}{step('1년 뒤 »', '다음 해', 12, true)}</View>
  </View>;
}

type TimeFieldProps = Omit<FieldProps, 'value' | 'onChangeText'> & Picker & {
  value: string;
  onChangeText: (time: string) => void;
  presets?: readonly TimePreset[];
};
const periods = [{ value: 'AM', label: '오전' }, { value: 'PM', label: '오후' }] as const;
const hours = Array.from({ length: 12 }, (_, index) => ({ value: String(index + 1), label: `${index + 1}시` }));
const minutes = ['00', '10', '20', '30', '40', '50'].map((value) => ({ value, label: `${value}분` }));
const pad = (value: number) => String(value).padStart(2, '0');

export function TimeField({ label, value, onChangeText, presets = dayTimes, disabled = false, clearable = false, ...field }: TimeFieldProps) {
  const name = fieldName(label);
  const [open, setOpen] = useState(false);
  const text = value.trim();
  const picked = isClockTime(text) ? text : '';
  const offQuick = !!picked && !presets.some((preset) => preset.time === picked);
  // The clock starts from the time shown, or 9 in the morning; each part pressed keeps the other two.
  const [hour, minute] = (picked || '09:00').split(':').map(Number);
  const set = (part: { period?: 'AM' | 'PM'; hour?: number; minute?: number }) => {
    const period = part.period ?? (hour < 12 ? 'AM' : 'PM');
    const clock = part.hour ?? (hour % 12 || 12);
    onChangeText(`${pad((clock % 12) + (period === 'PM' ? 12 : 0))}:${pad(part.minute ?? minute)}`);
  };
  return <View style={styles.wrap}>
    <Field label={label} value={value} onChangeText={onChangeText} maxLength={5} keyboardType="numbers-and-punctuation" editable={!disabled} {...field} />
    <View style={styles.chips}>
      {presets.map((preset) => <PillButton key={preset.label} label={preset.label} accessibilityLabel={`${name}: ${preset.label}`} selected={preset.time === picked}
        disabled={disabled} onPress={() => { onChangeText(preset.time); setOpen(false); }} />)}
      <PillButton label={open ? '시간 닫기' : offQuick ? `⏰ ${timeInWords(picked)}` : '⏰ 다른 시간'} accessibilityLabel={`${name} 시간 ${open ? '닫기' : '고르기'}`}
        selected={!open && offQuick} disabled={disabled} onPress={() => setOpen(!open)} />
      {clearable && !!text && <PillButton label="지우기" accessibilityLabel={`${name} 지우기`} disabled={disabled} onPress={() => { onChangeText(''); setOpen(false); }} />}
    </View>
    {open && <View style={styles.clock}>
      <ChoiceGroup label="오전·오후" accessibilityLabel={`${name}: 오전·오후`} options={periods} value={picked ? (hour < 12 ? 'AM' : 'PM') : ''} disabled={disabled}
        onChange={(period) => set({ period })} />
      <ChoiceGroup label="시" accessibilityLabel={`${name}: 시`} options={hours} value={picked ? String(hour % 12 || 12) : ''} disabled={disabled}
        onChange={(next) => set({ hour: Number(next) })} />
      <ChoiceGroup label="분" accessibilityLabel={`${name}: 분`} options={minutes} value={picked && minute % 10 === 0 ? pad(minute) : ''} disabled={disabled}
        onChange={(next) => set({ minute: Number(next) })} />
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.small },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.small },
  // No side padding: on a 390px phone the seven day cells are then 44px wide, as in the calendar tab.
  calendar: { gap: spacing.small, paddingVertical: spacing.small, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  clock: { gap: spacing.small, padding: spacing.small, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  nav: { flexDirection: 'row', alignItems: 'center', gap: spacing.small, paddingHorizontal: spacing.small },
  step: { minHeight: 48, minWidth: 48, paddingHorizontal: 12, borderRadius: 24, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  wideStep: { flex: 1 },
  stepText: { color: colors.primary, fontSize: 15, fontWeight: '600' },
  month: { flex: 1, textAlign: 'center', fontSize: 15, fontWeight: '600', color: colors.text },
  week: { flexDirection: 'row' },
  cell: { flexBasis: `${100 / 7}%`, flexGrow: 0, flexShrink: 0, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  day: { paddingHorizontal: 0, paddingVertical: 4, height: 'auto', flexDirection: 'column' },
  today: { borderWidth: 1, borderColor: colors.primary },
  off: { opacity: 0.35 },
  weekday: { minHeight: 24, textAlign: 'center', color: colors.muted },
  dayNumber: { color: colors.text, fontSize: 15 },
  pickedText: { color: '#FFFFFF' },
});
