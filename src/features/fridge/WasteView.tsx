import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { formatDay, householdToday } from '@/shared/dates';
import { ABOVE, useRowCommands } from '@/shared/rowCommands';
import { Body, Button, Card, ChipButton, EmptyState, Heading, ListRow, PillButton, StatusMessage } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';
import { keepsFor } from './foodGuide';
import { createFridgeRequestId } from './fridge';
import { useWaste } from './useWaste';
import { compareText, daysText, groupWaste, monthName, oftenTimes, removeWaste, reviewMonth, reviewMonths, wasteErrorMessage, type Waste } from './waste';

/**
 * S24-N: the food thrown away in a month, by food, so that the family buys less of what it often throws away. It says
 * nothing of who did. One written down by mistake is taken off again.
 */
export function WasteView({ householdId, refreshSignal = 0 }: { householdId: string; refreshSignal?: number }) {
  const today = householdToday();
  const { asked, busy, run, said, hush, request, settle } = useRowCommands(refreshSignal, wasteErrorMessage, createFridgeRequestId);
  const [back, setBack] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const { before, first, last } = reviewMonth(today, back);
  const state = useWaste(householdId, before, last, refreshSignal + asked);
  const turn = (by: number) => { hush(); setOpen(null); setBack(back + by); };
  const forget = (entry: Waste) => void run(async () => {
    await settle(ABOVE, state.change, async () => {
      const input = { householdId, wasteId: entry.id };
      await removeWaste(input, request('forget', input));
      return { notice: `기록을 지웠어요: ${entry.title}`, change: (waste: Waste[]) => waste.filter(({ id }) => id !== entry.id) };
    });
  });

  const failure = (text: string) => <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{text}</Text>;
  const name = monthName(first, today);
  const waste = state.value?.filter((entry) => entry.thrown_on >= first);
  const groups = groupWaste(waste ?? []);
  const compared = waste && compareText(waste.length, state.value!.length - waste.length, monthName(before, first), back > 0);
  return <>
    <View style={styles.months}>
      <PillButton label="‹ 이전 달" accessibilityLabel="이전 달 보기" disabled={busy || back >= reviewMonths - 1} onPress={() => turn(1)} />
      <Text accessibilityRole="header" style={styles.month}>{name}</Text>
      <PillButton label="다음 달 ›" accessibilityLabel="다음 달 보기" disabled={busy || back === 0} onPress={() => turn(-1)} />
    </View>
    {!waste ? state.status === 'loading' ? <Body>버린 음식을 불러오고 있어요.</Body> : <>
      {failure(state.error)}
      <Button variant="outline" label="버린 음식 다시 불러오기" onPress={state.retry} />
    </> : <Card>
      <Heading>{waste.length ? `버린 음식 ${waste.length}개` : '버린 음식'}</Heading>
      {!!compared && <Body>{compared}</Body>}
      {!!said?.notice && <StatusMessage>{said.notice}</StatusMessage>}
      {!!said?.error && failure(said.error)}
      {groups.length ? <>
        {groups[0].entries.length >= oftenTimes && <Body>자주 버린 것부터 보여요. 다음 장보기 때는 조금만 사 보세요.</Body>}
        <View role="group" accessibilityLabel="버린 음식" style={styles.list}>
          {groups.map(({ name: food, entries }) => {
            const days = keepsFor(food, 'FRIDGE');
            const shown = open === food;
            return <View key={food} style={styles.entry}>
              <ListRow title={food} detail={daysText(entries, today)} badge={entries.length >= oftenTimes ? { text: `${entries.length}번`, tone: 'warn' } : undefined}
                disabled={busy} onPress={() => { hush(); setOpen(shown ? null : food); }} />
              {shown && <View role="group" accessibilityLabel={`${food} 버린 날`} style={styles.panel}>
                {days !== null && <Body>{`냉장고에서는 보통 ${days}일쯤 가요.`}</Body>}
                <Body>잘못 적은 날은 눌러서 지워 주세요.</Body>
                <View style={styles.chips}>{entries.map((entry) => <ChipButton key={entry.id} emoji="🗑️" label={formatDay(entry.thrown_on, today)}
                  accessibilityLabel={`기록 지우기: ${entry.title}, ${formatDay(entry.thrown_on, today)}`} disabled={busy} onPress={() => forget(entry)} />)}</View>
              </View>}
            </View>;
          })}
        </View>
      </> : <EmptyState emoji="🌱">{`${name}에 버렸다고 적은 음식이 없어요.`}</EmptyState>}
      <Body>냉장고에서 &apos;버렸어요&apos;를 누르면 여기에 모여요. 누가 버렸는지는 남기지 않아요.</Body>
    </Card>}
  </>;
}

const styles = StyleSheet.create({
  error: { color: colors.danger },
  months: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  month: { flexShrink: 1, textAlign: 'center', fontSize: 18, fontWeight: '700', color: colors.text },
  list: { gap: 8 },
  entry: { gap: 8 },
  panel: { gap: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
