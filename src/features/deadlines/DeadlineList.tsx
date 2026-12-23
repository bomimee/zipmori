import { useState } from 'react';
import { Text, View } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { memberLabel, orderMembers } from '@/features/household/members';
import { useHouseholdMembers } from '@/features/household/useMembers';
import { householdToday } from '@/shared/dates';
import { Body, Button, Card, ChoiceGroup, EmptyState, Feedback, Field, ListRow } from '@/shared/ui/components';
import {
  birthdayStatusFilterLabels, deadlineCategoryFilters, deadlineCategoryLabels, deadlineRowDetail, deadlineSortLabels, deadlineSorts,
  deadlineStatusFilterLabels, deadlineStatusFilters, defaultDeadlineFilters, type DeadlineCategoryFilter, type DeadlineFilters, type DeadlineSummary,
} from './deadlines';
import { useDeadlineList } from './useDeadlines';

type Props = {
  householdId: string; refreshSignal?: number;
  /** EXP001_EVT_Select: EXP-003. */
  onOpen: (deadline: DeadlineSummary) => void;
  /** EXP001_BTN_Add: EXP-002. */
  onAdd: () => void;
  /** S23-F: the birthday form. */
  onAddBirthday?: () => void;
  /** The category filter to start from (the family screen opens the birthdays). */
  initialCategory?: DeadlineCategoryFilter;
  /** EXP001_BTN_Calendar: CAL-001. */
  onCalendar?: () => void;
};

const categoryChoices = deadlineCategoryFilters.map((value) => ({ value, label: value === 'ALL' ? '전체' : deadlineCategoryLabels[value] }));
const sortChoices = deadlineSorts.map((value) => ({ value, label: deadlineSortLabels[value] }));
const everyone = 'ALL';
const emptyStates = {
  ALL: { emoji: '📅', text: '아직 만료일이 없어요. 보험·검사처럼 놓치면 안 되는 날을 추가해 보세요.' },
  DUE_SOON: { emoji: '🌿', text: '30일 안에 만료되는 항목이 없어요.' },
  EXPIRED: { emoji: '👍', text: '만료된 항목이 없어요.' },
  NORMAL: { emoji: '📭', text: '여유 있는 항목이 없어요.' },
} as const;

/** EXP-001: the deadlines the caller may read, soonest first or by name, with the due count, filters and search. */
export function DeadlineList({ householdId, refreshSignal = 0, onOpen, onAdd, onAddBirthday, initialCategory = 'ALL', onCalendar }: Props) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const [filters, setFilters] = useState<DeadlineFilters>(() => ({ ...defaultDeadlineFilters, category: initialCategory }));
  const [searchInput, setSearchInput] = useState('');
  const list = useDeadlineList({ householdId, filters, signal: refreshSignal });
  const members = useHouseholdMembers(householdId);
  const today = householdToday();
  const change = (next: Partial<DeadlineFilters>) => setFilters((current) => ({ ...current, ...next }));
  const search = () => change({ query: searchInput.trim().slice(0, 100) });
  const narrowed = filters.category !== 'ALL' || filters.status !== 'ALL' || !!filters.target || !!filters.query;
  const targetChoices = [
    { value: everyone, label: '전체' },
    ...orderMembers(members.members, me).map((member) => ({ value: member.user_id, label: memberLabel(member.user_id, me, names) })),
  ];

  // S23-F: the birthdays are their own view of this list. Their count, their states and their search are called by
  // their names, the due count (which leaves birthdays out) says nothing there, and the screen opened for them puts
  // their button first.
  const birthdays = filters.category === 'BIRTHDAY';
  const birthdaysFirst = initialCategory === 'BIRTHDAY';
  const statusLabels = birthdays ? birthdayStatusFilterLabels : deadlineStatusFilterLabels;
  const statusChoices = deadlineStatusFilters.map((value) => ({ value, label: statusLabels[value] }));
  const summary = [
    filters.category !== 'ALL' && !birthdays && deadlineCategoryLabels[filters.category],
    filters.status !== 'ALL' && statusLabels[filters.status],
    filters.target && `대상 ${memberLabel(filters.target, me, names)}`,
    filters.query && `'${filters.query}' 검색`,
    `${birthdays ? '생일' : filters.category === 'ALL' ? '만료일·생일' : '만료일'} ${list.total}개`,
  ].filter(Boolean).join(' · ');
  // Nothing but the birthday filter is on: there are none yet, and one's own is never among them.
  const noBirthdays = birthdays && filters.status === 'ALL' && !filters.target && !filters.query;
  const addBirthday = onAddBirthday && <Button variant={birthdaysFirst ? 'primary' : 'outline'} label="🎂 가족 생일 등록"
    accessibilityLabel="가족 생일 등록" onPress={onAddBirthday} />;

  return <>
    {/* The due count comes with the rows (over everything the caller reads), so an empty filtered page has nothing to say. */}
    {list.status === 'ready' && !birthdays && (list.rows.length > 0 || !narrowed) && <Card>
      {list.dueCount ? <EmptyState emoji="⏰">{`만료 임박·만료됨 ${list.dueCount}개`}</EmptyState>
        : <EmptyState emoji="🌿">한 달 안에 만료될 게 없어요.</EmptyState>}
    </Card>}
    {birthdaysFirst && addBirthday}
    <Button variant={birthdaysFirst ? 'outline' : 'primary'} label="만료 추가" onPress={onAdd} />
    {!birthdaysFirst && addBirthday}
    {onCalendar && <Button variant="outline" label="달력으로 보기" onPress={onCalendar} />}
    <ChoiceGroup label="카테고리" options={categoryChoices} value={filters.category} onChange={(category) => change({ category })} />
    <ChoiceGroup label="상태" options={statusChoices} value={filters.status} onChange={(status) => change({ status })} />
    {members.status === 'ready' && <ChoiceGroup label="대상 가족" options={targetChoices} value={filters.target ?? everyone}
      onChange={(value) => change({ target: value === everyone ? null : value })} />}
    <ChoiceGroup label="정렬" options={sortChoices} value={filters.sort} onChange={(sort) => change({ sort })} />
    <Field label={birthdays ? '생일 검색 (이름·메모)' : '만료일 검색 (이름·메모)'} value={searchInput} onChangeText={setSearchInput} maxLength={100} returnKeyType="search" onSubmitEditing={search} />
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <View style={{ flex: 1 }}><Button variant="outline" label="검색" onPress={search} /></View>
      {narrowed && <View style={{ flex: 1 }}><Button variant="outline" label="검색·필터 초기화" onPress={() => {
        change({ ...defaultDeadlineFilters, sort: filters.sort });
        setSearchInput('');
      }} /></View>}
    </View>
    {list.status === 'ready' && <Body>{summary}</Body>}
    {list.status === 'loading' && <Feedback state="loading" />}
    {list.status === 'error' && <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{list.error}</Text>
      <Button label="다시 시도" onPress={list.retry} />
    </Card>}
    {list.status === 'ready' && list.rows.length === 0 && <Card>
      {noBirthdays ? <EmptyState emoji="🎂">아직 등록한 가족 생일이 없어요. 내 생일은 다른 가족에게만 보여요.</EmptyState>
        : filters.query || filters.category !== 'ALL' || filters.target
          ? <EmptyState emoji="🔎">{birthdays ? '조건에 맞는 생일이 없어요.' : '조건에 맞는 만료일이 없어요.'}</EmptyState>
          : <EmptyState emoji={emptyStates[filters.status].emoji}>{emptyStates[filters.status].text}</EmptyState>}
    </Card>}
    {list.rows.map((row) => <ListRow key={row.deadline_id} title={row.title} detail={deadlineRowDetail(row, me, today, names)} onPress={() => onOpen(row)} />)}
    {list.hasMore && <Button variant="outline" label={list.loadingMore ? '불러오는 중…' : '더 보기'} disabled={list.loadingMore} onPress={list.loadMore} />}
    {!!list.moreError && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{list.moreError}</Text>}
  </>;
}
