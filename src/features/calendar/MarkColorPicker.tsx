import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button as ReusableButton } from '@/components/ui/button';
import { Text as ReusableText } from '@/components/ui/text';
import { a11yState } from '@/shared/ui/a11y';
import { Body, Button, Card, ChoiceGroup, StatusMessage } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';
import { calendarMarkLabels, calendarMarks, type CalendarMark } from './calendar';
import { chooseMarkColor, defaultMarkColors, isDefaultMarkColors, markColorName, markPalette } from './markColors';
import { MarkLegend } from './MarkLegend';
import { useMarkColors } from './useMarkColors';

const markChoices = calendarMarks.map((value) => ({ value, label: calendarMarkLabels[value] }));

/** S24-D: which kind, then its color. It applies as a color is chosen; there is nothing to save. S24-E: from SET-003. */
export function MarkColorPicker({ actorId }: { actorId: string }) {
  const { colors: chosen, unsaved, change } = useMarkColors(actorId);
  const [mark, setMark] = useState<CalendarMark>('TASK');
  const [notice, setNotice] = useState('');
  return <Card>
    <Body>홈 달력의 점 색이에요. 고르면 바로 바뀌고, 이 기기의 내 달력에만 적용돼요.</Body>
    <MarkLegend chosen={chosen} />
    <ChoiceGroup label="바꿀 일정" options={markChoices} value={mark} onChange={(next) => { setMark(next); setNotice(''); }} />
    <View role="radiogroup" accessibilityLabel={`${calendarMarkLabels[mark]} 색`} style={styles.swatches}>
      {markPalette.map((swatch) => {
        const checked = chosen[mark] === swatch.id;
        // On the web the button's classes beat the style, so what differs from them is said in classes as well.
        return <ReusableButton key={swatch.id} variant="outline" role="radio" accessibilityLabel={swatch.name} {...a11yState({ checked })}
          className={`h-auto px-0.5 py-1.5 sm:h-auto ${checked ? 'border-2 border-primary bg-secondary' : 'border-2'}`} style={[styles.tile, checked && styles.checked]} onPress={() => {
            const { next, swapped } = chooseMarkColor(chosen, mark, swatch.id);
            change(next);
            setNotice(swapped ? `두 색을 서로 바꿨어요. ${[mark, swapped].map((one) => `${calendarMarkLabels[one]} ${markColorName(next[one])}`).join(', ')}` : '');
          }}>
          <View style={styles.inTile}>
            <View style={[styles.swatch, { backgroundColor: swatch.hex }]}>{checked && <Text style={styles.check}>✓</Text>}</View>
            <ReusableText numberOfLines={1} style={styles.word}>{swatch.name}</ReusableText>
          </View>
        </ReusableButton>;
      })}
    </View>
    {!!notice && <StatusMessage>{notice}</StatusMessage>}
    {unsaved && <StatusMessage>색을 이 기기에 저장하지 못했어요. 앱을 다시 열면 전 색으로 보일 수 있어요.</StatusMessage>}
    {!isDefaultMarkColors(chosen) && <Button variant="outline" label="기본 색으로" onPress={() => { change(defaultMarkColors); setNotice('기본 색으로 바꿨어요.'); }} />}
  </Card>;
}

const styles = StyleSheet.create({
  // Five to a line from 360px on, each at least 48 wide to press.
  swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  tile: { width: '18%', flexGrow: 1, minWidth: 48, height: 'auto', minHeight: 60, paddingHorizontal: 2, paddingVertical: 6, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.border },
  checked: { borderColor: colors.primary, backgroundColor: colors.soft },
  inTile: { alignItems: 'center', gap: 2 },
  swatch: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  check: { color: '#FFFFFF', fontSize: 15, lineHeight: 20, fontWeight: '700' },
  word: { fontSize: 13, fontWeight: '600', color: colors.text },
});
