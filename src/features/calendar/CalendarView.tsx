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
import { colors } from '@/shared/ui/theme';
import { Body, Button, Card, ChoiceGroup, Heading, ListRow, MultiChoiceGroup } from '@/shared/ui/components';
import {
  calendarErrorMessage, calendarKindLabels, calendarKinds, calendarModeLabels, calendarModes, calendarRange, dayCellLabel, dayCounts,
  defaultCalendarFilters, eventDetail, listCalendarEvents, monthWeeks, periodTitle, repeatFillDays, shiftDay, weekDays, weekdayLabels,
  type CalendarEvent, type CalendarFilters, type CalendarKind, type CalendarMode,
} from './calendar';

type Props = {
  householdId: string;
  refreshSignal?: number;
  /** CAL001_EVT_SelectEvent: TSK-003, CNS-003 or EXP-003. */
  onOpenEvent: (event: CalendarEvent) => void;
  /** CAL001_BTN_Add: TSK-002 or EXP-002 starting on the selected date. */
  onAddTask: (day: string) => void;
  onAddDeadline: (day: string) => void;
  /** The management lists (EXP-001, CNS-001). */
  onOpenDeadlines: () => void;
  onOpenConsumables: () => void;
};

type Params = { householdId: string; from: string; to: string; filters: CalendarFilters; today: string };
const fetchEvents = (params: Params) => listCalendarEvents(params);
const modeChoices = calendarModes.map((value) => ({ value, label: calendarModeLabels[value] }));
const kindChoices = calendarKinds.map((value) => ({ value, label: calendarKindLabels[value] }));
const everyone = 'ALL';
const shortKinds: Record<CalendarKind, string> = { TASK: '할', CONSUMABLE: '교', DEADLINE: '만' };

/** CAL-001: tasks, replacements and deadlines on a month or week grid, with the chosen day's list. */
export function CalendarView({ householdId, refreshSignal = 0, onOpenEvent, onAddTask, onAddDeadline, onOpenDeadlines, onOpenConsumables }: Props) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const today = householdToday();
  const [mode, setMode] = useState<CalendarMode>('MONTH');
  const [selected, setSelected] = useState(today);
  const [filters, setFilters] = useState<CalendarFilters>(defaultCalendarFilters);
  const [kindError, setKindError] = useState('');
  const members = useHouseholdMembers(householdId);
  const { from, to } = calendarRange(mode, selected);
  const events = useLoaded(fetchEvents, { householdId, from, to, filters, today }, calendarErrorMessage, refreshSignal);
  const rows = events.value ?? [];
  const counts = dayCounts(rows);
  const dayEvents = rows.filter((event) => event.event_date === selected);
  const stepLabel = mode === 'MONTH' ? '달' : '주';
  const assigneeChoices = [
    { value: everyone, label: '전체' },
    ...orderMembers(members.members, me).map((member) => ({ value: member.user_id, label: memberLabel(member.user_id, me, names) })),
  ];

  const cell = (day: string | null, index: number) => {
    if (!day) return <View key={`empty-${index}`} style={styles.cell} />;
    const dayCount = counts.get(day);
    const isSelected = day === selected;
    return <ReusableButton key={day} variant={isSelected ? 'default' : 'ghost'} role="button" accessibilityLabel={dayCellLabel(day, today, dayCount)}
      accessibilityState={{ selected: isSelected }} onPress={() => setSelected(day)}
      style={[styles.cell, styles.dayButton, day === today && !isSelected && styles.today]}>
      <ReusableText style={[styles.dayNumber, isSelected && styles.selectedText]}>{Number(day.slice(8, 10))}</ReusableText>
      {!!dayCount && <ReusableText style={[styles.dayCount, isSelected && styles.selectedText]}>
        {calendarKinds.filter((kind) => dayCount[kind]).map((kind) => `${shortKinds[kind]}${dayCount[kind]}`).join(' ')}
      </ReusableText>}
    </ReusableButton>;
  };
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
      <Body>할: 할 일 · 교: 소모품 교체 · 만: 만료일</Body>
      {events.status === 'loading' && <Body>일정을 불러오고 있어요.</Body>}
      {events.status === 'error' && <>
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{events.error}</Text>
        <Button label="다시 시도" onPress={events.retry} />
      </>}
      {filters.kinds.includes('TASK') && to > addDays(today, repeatFillDays)
        && <Body>1년 뒤의 반복 할 일은 아직 만들어지지 않아 표시하지 않아요.</Body>}
    </Card>
    <Card>
      <MultiChoiceGroup label="일정 유형" options={kindChoices} values={filters.kinds} error={kindError} onChange={(kinds) => {
        if (!kinds.length) { setKindError('일정 유형을 하나 이상 골라 주세요.'); return; }
        setKindError('');
        setFilters((current) => ({ ...current, kinds: calendarKinds.filter((kind) => kinds.includes(kind)) }));
      }} />
      {members.status === 'ready' && <ChoiceGroup label="담당자" options={assigneeChoices} value={filters.assignee ?? everyone}
        onChange={(value) => setFilters((current) => ({ ...current, assignee: value === everyone ? null : value }))} />}
    </Card>
    <Card>
      <Heading>{`${formatDay(selected, today)} 일정`}</Heading>
      {events.status === 'ready' && !dayEvents.length && <Body>이 날은 일정이 없어요.</Body>}
      {dayEvents.map((event) => <ListRow key={`${event.kind}:${event.id}`} title={event.title} detail={eventDetail(event, me, names)}
        leading={<AssigneeFaces ids={event.assignees} me={me} />} onPress={() => onOpenEvent(event)} />)}
      <View style={styles.row}>
        <View style={styles.grow}><Button label="이 날 할 일 등록" onPress={() => onAddTask(selected)} /></View>
        <View style={styles.grow}><Button variant="outline" label="이 날 만료 등록" onPress={() => onAddDeadline(selected)} /></View>
      </View>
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
  dayCount: { color: colors.primary, fontSize: 10 },
  selectedText: { color: '#FFFFFF' },
});
