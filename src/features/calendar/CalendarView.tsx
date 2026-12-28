import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button as ReusableButton } from '@/components/ui/button';
import { Text as ReusableText } from '@/components/ui/text';
import { useAuth } from '@/features/auth/AuthProvider';
import { AssigneeFaces } from '@/features/avatar/AssigneeFaces';
import { useMemberNames } from '@/features/household/MemberNames';
import { memberLabel, orderMembers } from '@/features/household/members';
import { useHouseholdMembers } from '@/features/household/useMembers';
import { useLoaded } from '@/shared/data';
import { addDays, formatDay, householdToday } from '@/shared/dates';
import { a11yState } from '@/shared/ui/a11y';
import { colors } from '@/shared/ui/theme';
import { Body, Button, Card, ChoiceGroup, Heading, ListRow, MultiChoiceGroup } from '@/shared/ui/components';
import {
  calendarErrorMessage, calendarKindLabels, calendarKinds, calendarMarkLabels, calendarMarks, calendarModeLabels, calendarModes, calendarRange, dayCellLabel, dayCounts,
  defaultCalendarFilters, eventDetail, listCalendarEvents, monthWeeks, periodTitle, repeatFillDays, shiftDay, weekDays, weekdayLabels,
  type CalendarEvent, type CalendarFilters, type CalendarMark, type CalendarMode,
} from './calendar';
import { MarkColorPicker } from './MarkColorPicker';
import { defaultMarkColors, markHex, type MarkColors } from './markColors';
import { useMarkColors } from './useMarkColors';

type Props = {
  householdId: string;
  refreshSignal?: number;
  /** CAL001_EVT_SelectEvent: TSK-003, CNS-003 or EXP-003. */
  onOpenEvent: (event: CalendarEvent) => void;
  /** CAL001_BTN_Add: TSK-002 or EXP-002 starting on the selected date; S23-F: the family birthday form. */
  onAddTask: (day: string) => void;
  onAddDeadline: (day: string) => void;
  onAddBirthday?: (day: string) => void;
  /** The management lists (EXP-001, CNS-001). */
  onOpenDeadlines: () => void;
  onOpenConsumables: () => void;
};

type Params = { householdId: string; from: string; to: string; filters: CalendarFilters; today: string };
const fetchEvents = (params: Params) => listCalendarEvents(params);
const modeChoices = calendarModes.map((value) => ({ value, label: calendarModeLabels[value] }));
const kindChoices = calendarKinds.map((value) => ({ value, label: calendarKindLabels[value] }));
const everyone = 'ALL';

/** One day of the grid: its number and a dot for each kind on it (S24-D), read as one label that also says how many. */
// On the web the Reusables button's classes (flex-row, px-4, h-10, nowrap) beat the style below, so the marks spilled out
// of the cell (S21-I). The same layout as classes replaces them there; on native the style already wins.
const dayCellClass = 'h-auto sm:h-auto flex-col gap-0 px-0 py-1 whitespace-normal';
export function DayCell({ day, today, count, selected, markColors = defaultMarkColors, onSelect }: {
  day: string; today: string; count: Record<CalendarMark, number> | undefined; selected: boolean; markColors?: MarkColors; onSelect: (day: string) => void;
}) {
  return <ReusableButton variant={selected ? 'default' : 'ghost'} className={dayCellClass} role="button" accessibilityLabel={dayCellLabel(day, today, count)}
    {...a11yState({ selected })} onPress={() => onSelect(day)}
    style={[styles.cell, styles.dayButton, day === today && !selected && styles.today]}>
    <ReusableText style={[styles.dayNumber, selected && styles.selectedText]}>{Number(day.slice(8, 10))}</ReusableText>
    {/* Always there, so a number stays at its height with or without dots. On the chosen day's fill they are white. */}
    <View testID="day-dots" style={styles.dots}>
      {calendarMarks.filter((mark) => count?.[mark]).map((mark) => <View key={mark}
        style={[styles.dot, { backgroundColor: selected ? '#FFFFFF' : markHex(markColors[mark]) }]} />)}
    </View>
  </ReusableButton>;
}

/** CAL-001: tasks, replacements and deadlines on a month or week grid, with the chosen day's list. */
export function CalendarView({ householdId, refreshSignal = 0, onOpenEvent, onAddTask, onAddDeadline, onAddBirthday, onOpenDeadlines, onOpenConsumables }: Props) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const today = householdToday();
  const [mode, setMode] = useState<CalendarMode>('MONTH');
  const [selected, setSelected] = useState(today);
  const [filters, setFilters] = useState<CalendarFilters>(defaultCalendarFilters);
  const [kindError, setKindError] = useState('');
  // One of the two folded parts at a time, so the calendar stays near.
  const [panel, setPanel] = useState<'filters' | 'colors' | null>(null);
  const togglePanel = (next: 'filters' | 'colors') => setPanel((current) => (current === next ? null : next));
  const markColors = useMarkColors(me);
  const members = useHouseholdMembers(householdId);
  const { from, to } = calendarRange(mode, selected);
  const events = useLoaded(fetchEvents, { householdId, from, to, filters, today }, calendarErrorMessage, refreshSignal);
  const rows = events.value ?? [];
  const counts = dayCounts(rows);
  const dayEvents = rows.filter((event) => event.event_date === selected);
  // S24-A: folded away, the filters still say that they leave something out.
  const narrowed = filters.assignee !== null || filters.kinds.length < calendarKinds.length;
  // S24-C: '오늘' on today; another chosen day is named, as the entry is made for that day.
  const dayWord = formatDay(selected, today).replace(/ \(.\)$/, '');
  const stepLabel = mode === 'MONTH' ? '달' : '주';
  const assigneeChoices = [
    { value: everyone, label: '전체' },
    ...orderMembers(members.members, me).map((member) => ({ value: member.user_id, label: memberLabel(member.user_id, me, names) })),
  ];

  const cell = (day: string | null, index: number) => (day
    ? <DayCell key={day} day={day} today={today} count={counts.get(day)} selected={day === selected} markColors={markColors.colors} onSelect={setSelected} />
    : <View key={`empty-${index}`} style={styles.cell} />);
  const weeks = mode === 'MONTH' ? monthWeeks(selected) : [weekDays(selected)];

  return <>
    <Card>
      <Heading>{periodTitle(mode, selected)}</Heading>
      <View style={styles.row}>
        <View style={styles.grow}><Button variant="outline" label="이전" accessibilityLabel={`이전 ${stepLabel}`} onPress={() => setSelected(shiftDay(mode, selected, -1))} /></View>
        <View style={styles.grow}><Button variant="outline" label="오늘" onPress={() => setSelected(today)} /></View>
        <View style={styles.grow}><Button variant="outline" label="다음" accessibilityLabel={`다음 ${stepLabel}`} onPress={() => setSelected(shiftDay(mode, selected, 1))} /></View>
      </View>
      <ChoiceGroup label="보기" options={modeChoices} value={mode} onChange={setMode} />
      <View accessibilityLabel="달력" style={styles.grid}>
        <View style={styles.week}>
          {weekdayLabels.map((label) => <Text key={label} importantForAccessibility="no" style={[styles.cell, styles.weekday]}>{label}</Text>)}
        </View>
        {weeks.map((week) => <View key={week.find(Boolean) ?? ''} style={styles.week}>{week.map(cell)}</View>)}
      </View>
      <View style={styles.legend}>
        {calendarMarks.map((mark) => <View key={mark} style={styles.legendItem}>
          <View testID={`legend-${mark}`} style={[styles.legendDot, { backgroundColor: markHex(markColors.colors[mark]) }]} />
          <Text style={styles.legendText}>{calendarMarkLabels[mark]}</Text>
        </View>)}
      </View>
      {events.status === 'loading' && <Body>일정을 불러오고 있어요.</Body>}
      {events.status === 'error' && <>
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{events.error}</Text>
        <Button label="다시 시도" onPress={events.retry} />
      </>}
      {filters.kinds.includes('TASK') && to > addDays(today, repeatFillDays)
        && <Body>1년 뒤의 반복 집안일은 아직 만들어지지 않아 표시하지 않아요.</Body>}
      <View style={styles.row}>
        <View style={styles.grow}><Button variant="outline" label={panel === 'filters' ? '필터 닫기' : narrowed ? '필터 (일부만 보는 중)' : '필터'}
          onPress={() => togglePanel('filters')} /></View>
        <View style={styles.grow}><Button variant="outline" label={panel === 'colors' ? '점 색 닫기' : '점 색 바꾸기'} onPress={() => togglePanel('colors')} /></View>
      </View>
    </Card>
    {panel === 'colors' && <MarkColorPicker chosen={markColors.colors} unsaved={markColors.unsaved} onChange={markColors.change} />}
    {panel === 'filters' && <Card>
      <MultiChoiceGroup label="일정 유형" options={kindChoices} values={filters.kinds} error={kindError} onChange={(kinds) => {
        if (!kinds.length) { setKindError('일정 유형을 하나 이상 골라 주세요.'); return; }
        setKindError('');
        setFilters((current) => ({ ...current, kinds: calendarKinds.filter((kind) => kinds.includes(kind)) }));
      }} />
      {members.status === 'ready' && <ChoiceGroup label="담당자" options={assigneeChoices} value={filters.assignee ?? everyone}
        onChange={(value) => setFilters((current) => ({ ...current, assignee: value === everyone ? null : value }))} />}
    </Card>}
    <Card>
      <Heading>{`${formatDay(selected, today)} 일정`}</Heading>
      {events.status === 'ready' && !dayEvents.length && <Body>{selected === today ? '오늘은 일정이 없어요.' : '일정이 없어요.'}</Body>}
      {dayEvents.map((event) => <ListRow key={`${event.kind}:${event.id}`} title={event.title} detail={eventDetail(event, me, names, today)}
        leading={<AssigneeFaces ids={event.assignees} me={me} />} onPress={() => onOpenEvent(event)} />)}
      <View style={styles.row}>
        <View style={styles.grow}><Button label={`${dayWord} 집안일 등록`} onPress={() => onAddTask(selected)} /></View>
        <View style={styles.grow}><Button variant="outline" label={`${dayWord} 만료 등록`} onPress={() => onAddDeadline(selected)} /></View>
      </View>
      {/* A third button does not fit the row at 390px, so it has a row of its own. */}
      {onAddBirthday && <Button variant="outline" label={`🎂 ${dayWord} 생일 등록`} accessibilityLabel={`${dayWord} 생일 등록`} onPress={() => onAddBirthday(selected)} />}
    </Card>
    <Card>
      <Button variant="outline" label="만료일 관리" onPress={onOpenDeadlines} />
      <Button variant="outline" label="소모품 교체 관리" onPress={onOpenConsumables} />
    </Card>
  </>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  grow: { flexGrow: 1 },
  grid: { gap: 4 },
  week: { flexDirection: 'row' },
  cell: { flexBasis: `${100 / 7}%`, flexGrow: 0, flexShrink: 0, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  dayButton: { paddingHorizontal: 0, paddingVertical: 4, height: 'auto', flexDirection: 'column' },
  today: { borderWidth: 1, borderColor: colors.primary },
  weekday: { minHeight: 24, textAlign: 'center', color: colors.muted },
  dayNumber: { color: colors.text, fontSize: 15 },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 3, height: 7, marginTop: 3 },
  dot: { width: 7, height: 7, borderRadius: 3.5 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 16, rowGap: 6 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 9, height: 9, borderRadius: 4.5 },
  legendText: { color: colors.softText, fontSize: 14 },
  selectedText: { color: '#FFFFFF' },
});
