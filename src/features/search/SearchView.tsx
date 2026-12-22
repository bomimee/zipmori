import { useState } from 'react';
import { Text, View } from 'react-native';
import { useLoaded } from '@/shared/data';
import { householdToday } from '@/shared/dates';
import { Body, Button, Card, ChoiceGroup, EmptyState, Field, Heading, ListRow } from '@/shared/ui/components';
import {
  clearHistoryErrorMessage, clearRecentSearches, groupResults, keywordMaxLength, listRecentSearches, resultDetail, searchCategoryChoices, searchErrorMessage,
  searchHousehold, searchKindLabels, validateKeyword, type SearchCategory, type SearchResult,
} from './search';

type Props = {
  householdId: string;
  /** COM003_EVT_SelectResult: ITM-003, LOC-003, TSK-003 or EXP-003. */
  onOpen: (result: SearchResult) => void;
};
type Query = { keyword: string; category: SearchCategory; attempt: number };
type SearchParams = { householdId: string; query: Query | null };
const fetchResults = ({ householdId, query }: SearchParams) =>
  (query ? searchHousehold({ householdId, keyword: query.keyword, category: query.category }) : Promise.resolve(null));
const fetchRecent = ({ householdId }: { householdId: string; version: number }) => listRecentSearches(householdId);
const recentErrorMessage = () => '최근 검색어를 불러오지 못했어요.';

/** COM-003: search what the family keeps and plans; recent keywords until a search is made. */
export function SearchView({ householdId, onOpen }: Props) {
  const today = householdToday();
  const [input, setInput] = useState('');
  const [inputError, setInputError] = useState('');
  const [category, setCategory] = useState<SearchCategory>('ALL');
  const [query, setQuery] = useState<Query | null>(null);
  const [recentVersion, setRecentVersion] = useState(0);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState('');
  const results = useLoaded(fetchResults, { householdId, query }, searchErrorMessage);
  const recent = useLoaded(fetchRecent, { householdId, version: recentVersion }, recentErrorMessage);

  const run = (text: string, nextCategory: SearchCategory) => {
    const { keyword, error } = validateKeyword(text);
    setInputError(error);
    if (error) return;
    setInput(keyword);
    setQuery((current) => ({ keyword, category: nextCategory, attempt: (current?.attempt ?? 0) + 1 }));
  };
  const reset = () => {
    setInput('');
    setInputError('');
    setQuery(null);
    setRecentVersion((value) => value + 1);
  };
  const choose = (next: SearchCategory) => {
    setCategory(next);
    if (query) run(query.keyword, next);
  };
  const clearHistory = async () => {
    setClearing(true);
    setClearError('');
    try {
      await clearRecentSearches(householdId);
      setConfirmClear(false);
      setRecentVersion((value) => value + 1);
    } catch (error) {
      setClearError(clearHistoryErrorMessage(error));
    } finally {
      setClearing(false);
    }
  };

  const groups = groupResults(results.value ?? []);
  return <>
    <Card>
      <Field label="검색어" value={input} onChangeText={(text) => { setInput(text); setInputError(''); }} error={inputError}
        maxLength={keywordMaxLength} returnKeyType="search" onSubmitEditing={() => run(input, category)}
        placeholder="물건·장소·할 일·만료일 이름이나 메모" />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <View style={{ flexGrow: 1 }}><Button label="검색" onPress={() => run(input, category)} /></View>
        {(!!input || !!query) && <View style={{ flexGrow: 1 }}><Button variant="outline" label="지우기" onPress={reset} /></View>}
      </View>
      <ChoiceGroup label="검색 범위" options={searchCategoryChoices} value={category} onChange={choose} />
    </Card>

    {!query && <Card>
      <Heading>최근 검색어</Heading>
      {recent.status === 'loading' && <Body>최근 검색어를 불러오고 있어요.</Body>}
      {recent.status === 'error' && <>
        <Text accessibilityRole="alert">{recent.error}</Text>
        <Button variant="outline" label="최근 검색어 다시 불러오기" onPress={recent.retry} />
      </>}
      {recent.status === 'ready' && !recent.value?.length && <EmptyState emoji="🕘">최근 검색어가 없어요. 나에게만 10개까지 보여요.</EmptyState>}
      {(recent.value ?? []).map((keyword) => <ListRow key={keyword} title={keyword} detail="다시 검색"
        onPress={() => run(keyword, category)} />)}
      {!!recent.value?.length && (confirmClear ? <>
        <Body>내 최근 검색어를 모두 지울까요? 다른 가족의 기록은 그대로예요.</Body>
        <Button variant="danger" label={clearing ? '지우는 중…' : '검색 기록 지우기'} disabled={clearing} onPress={() => void clearHistory()} />
        <Button variant="outline" label="취소" disabled={clearing} onPress={() => setConfirmClear(false)} />
      </> : <Button variant="outline" label="검색 기록 삭제" onPress={() => setConfirmClear(true)} />)}
      {!!clearError && <Text accessibilityRole="alert">{clearError}</Text>}
    </Card>}

    {query && <>
      {results.status === 'loading' && <Body>검색하고 있어요.</Body>}
      {results.status === 'error' && <Card>
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{results.error}</Text>
        <Button label="다시 시도" onPress={results.retry} />
      </Card>}
      {results.status === 'ready' && !groups.length && <Card>
        <EmptyState emoji="🔎">{`"${query.keyword}"에 맞는 결과가 없어요.`}</EmptyState>
      </Card>}
      {results.status === 'ready' && groups.map((group) => <Card key={group.kind}>
        <Heading>{`${searchKindLabels[group.kind]} ${group.total}개`}</Heading>
        {group.rows.map((row) => <ListRow key={`${row.kind}:${row.id}`} title={row.title} detail={resultDetail(row, today)} onPress={() => onOpen(row)} />)}
        {query.category === 'ALL' && group.total > group.rows.length
          && <Button variant="outline" label={`${searchKindLabels[group.kind]} ${group.total}개 모두 보기`} onPress={() => choose(group.kind)} />}
      </Card>)}
    </>}
  </>;
}
