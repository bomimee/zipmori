import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { addHeartNotice } from '@/features/stickers/heartNotice';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { formatDay, householdToday } from '@/shared/dates';
import { Body, Button, Card, ChoiceGroup, EmptyState, Feedback, Field, ListRow, StatusMessage } from '@/shared/ui/components';
import {
  consumableErrorMessage, consumableRowDetail, consumableStatusFilterLabels, consumableStatusFilters, defaultConsumableFilters,
  describeCycle, isStaleConsumableError, replaceConsumable, type ConsumableFilters, type ConsumableSummary,
} from './consumables';
import { requestFor, useConsumableList } from './useConsumables';

type Props = {
  householdId: string; refreshSignal?: number;
  /** CNS001_EVT_Select: CNS-003. */
  onOpen: (consumable: ConsumableSummary) => void;
  /** CNS001_BTN_Add: CNS-002. */
  onAdd: () => void;
};

const statusChoices = consumableStatusFilters.map((value) => ({ value, label: consumableStatusFilterLabels[value] }));
const emptyStates = {
  ALL: { emoji: '🪥', text: '아직 소모품이 없어요. 필터·칫솔처럼 바꿔 줄 것을 추가해 보세요.' },
  DUE_SOON: { emoji: '🌿', text: '7일 안에 교체할 소모품이 없어요.' },
  OVERDUE: { emoji: '👍', text: '교체일이 지난 소모품이 없어요.' },
  NORMAL: { emoji: '📭', text: '여유 있는 소모품이 없어요.' },
} as const;

/** CNS-001: consumables by next replacement date, with the due count, status filter, search and quick replacement. */
export function ConsumableList({ householdId, refreshSignal = 0, onOpen, onAdd }: Props) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const [filters, setFilters] = useState<ConsumableFilters>(defaultConsumableFilters);
  const [searchInput, setSearchInput] = useState('');
  const [reload, setReload] = useState(0);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const list = useConsumableList({ householdId, filters, signal: refreshSignal + reload });
  const today = householdToday();
  const change = (next: Partial<ConsumableFilters>) => {
    setFilters((current) => ({ ...current, ...next }));
    setMessage('');
    setError('');
  };
  const search = () => change({ query: searchInput.trim().slice(0, 100) });
  const narrowed = filters.status !== 'ALL' || !!filters.query;

  // CNS001_BTN_Complete: replaced today, checked against the round this row shows (TC-010).
  const replace = (row: ConsumableSummary) => run(async () => {
    setMessage('');
    setError('');
    const input = { householdId, consumableId: row.consumable_id, expectedRound: row.round, replacedOn: today };
    try {
      const receipt = await replaceConsumable(input, requestFor(pending, input));
      pending.current = null;
      const done = `'${row.name}'을(를) 오늘 교체했어요. 다음 교체일은 ${formatDay(receipt.next_replace_on, today)}이에요.`;
      setMessage(done);
      addHeartNotice(householdId, done, 'CONSUMABLE', setMessage);
      setReload((value) => value + 1);
    } catch (nextError) {
      setError(consumableErrorMessage(nextError));
      if (isStaleConsumableError(nextError)) setReload((value) => value + 1);
    }
  });

  const summary = [
    filters.status !== 'ALL' && consumableStatusFilterLabels[filters.status],
    filters.query && `'${filters.query}' 검색`,
    `소모품 ${list.total}개`,
  ].filter(Boolean).join(' · ');

  return <>
    {/* The due count comes with the rows (over every status), so an empty filtered page has nothing to say. */}
    {list.status === 'ready' && (list.rows.length > 0 || !narrowed) && <Card>
      {list.dueCount ? <EmptyState emoji="🧻">{`교체 임박·지남 ${list.dueCount}개`}</EmptyState>
        : <EmptyState emoji="🌿">지금 바꿀 소모품이 없어요.</EmptyState>}
    </Card>}
    <Button label="소모품 추가" onPress={onAdd} />
    <ChoiceGroup label="교체 상태" options={statusChoices} value={filters.status} onChange={(status) => change({ status })} />
    <Field label="소모품 검색 (이름·물건·규격)" value={searchInput} onChangeText={setSearchInput} maxLength={100} returnKeyType="search" onSubmitEditing={search} />
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <View style={{ flex: 1 }}><Button variant="outline" label="검색" onPress={search} /></View>
      {narrowed && <View style={{ flex: 1 }}><Button variant="outline" label="검색·필터 초기화" onPress={() => {
        change(defaultConsumableFilters);
        setSearchInput('');
      }} /></View>}
    </View>
    {!!message && <StatusMessage>{message}</StatusMessage>}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    {list.status === 'ready' && <Body>{summary}</Body>}
    {list.status === 'loading' && <Feedback state="loading" />}
    {list.status === 'error' && <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{list.error}</Text>
      <Button label="다시 시도" onPress={list.retry} />
    </Card>}
    {list.status === 'ready' && list.rows.length === 0 && <Card>
      {filters.query ? <EmptyState emoji="🔎">조건에 맞는 소모품이 없어요.</EmptyState>
        : <EmptyState emoji={emptyStates[filters.status].emoji}>{emptyStates[filters.status].text}</EmptyState>}
    </Card>}
    {list.rows.map((row) => <View key={row.consumable_id} style={{ flexDirection: 'row', gap: 8 }}>
      <View style={{ flex: 1 }}>
        <ListRow title={row.name} detail={`${consumableRowDetail(row, me, today, names)} · ${describeCycle(row.cycle_value, row.cycle_unit)}`} onPress={() => onOpen(row)} />
      </View>
      {row.status !== 'NORMAL' && <View style={{ width: 96, justifyContent: 'center' }}>
        <Button variant="outline" label="교체 완료" accessibilityLabel={`${row.name} 오늘 교체 완료`} disabled={busy} onPress={() => void replace(row)} />
      </View>}
    </View>)}
    {list.hasMore && <Button variant="outline" label={list.loadingMore ? '불러오는 중…' : '더 보기'} disabled={list.loadingMore} onPress={list.loadMore} />}
    {!!list.moreError && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{list.moreError}</Text>}
  </>;
}
