import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatDay, householdToday } from '@/shared/dates';
import { Body, Button, ChoiceGroup, Field, PillButton } from '@/shared/ui/components';
import { DateField } from '@/shared/ui/DateField';
import { colors } from '@/shared/ui/theme';
import { shoppingTitleLimit } from '@/features/shopping/shopping';
import { boughtChoices, changeDraft, checkFridgeDraft, foodDays, fridgePlaces, notKnown, type FridgeDraft, type FridgeFood } from './fridge';
import { keepsFor, type Suggestion } from './foodGuide';

const placeChoices = fridgePlaces.map(({ value, label, emoji }) => ({ value, label: `${emoji} ${label}` }));

/**
 * A use-by date, only when asked for: the printed one is not worth typing for everything. S24-J-A: a vegetable or fruit
 * has none, so the day it is best eaten by (`suggestion`) is said in a line, as a recommended one, to be changed or left out.
 */
export function UseByField({ value, suggestion, onChange, error, disabled }: {
  value: string; suggestion: Suggestion | null; onChange: (useBy: string) => void; error?: string; disabled: boolean;
}) {
  const today = householdToday();
  const recommended = !!suggestion && value === suggestion.day;
  // Once opened it stays, also while the text is emptied to write another date.
  const [dating, setDating] = useState(!!value && !recommended);
  const open = () => setDating(true);
  if (!dating && recommended) return <View style={styles.date}>
    <Body>{value < today ? `권장 날짜는 ${formatDay(value, today)}까지였어요. 상태를 확인하고 드세요.`
      : `권장 날짜는 ${formatDay(value, today)}까지예요. 포장에 적힌 날짜가 있으면 그 날짜로 바꿔 주세요.`}</Body>
    <View style={styles.start}>
      <PillButton label="날짜 바꾸기" accessibilityLabel="소비기한 바꾸기" disabled={disabled} onPress={open} />
      <PillButton label="빼기" accessibilityLabel="권장 날짜 빼기" disabled={disabled} onPress={() => onChange('')} />
    </View>
  </View>;
  if (!dating && !value) return <View style={styles.start}>
    {!!suggestion && <PillButton label={`권장 날짜 넣기 (${formatDay(suggestion.day, today)})`} accessibilityLabel={`권장 날짜 넣기: ${formatDay(suggestion.day, today)}까지`}
      disabled={disabled} onPress={() => onChange(suggestion.day)} />}
    <PillButton label="＋ 소비기한 넣기 (선택)" accessibilityLabel="소비기한 넣기" disabled={disabled} onPress={open} />
  </View>;
  const quick = suggestion ? [{ label: suggestion.days === null ? '권장 날짜' : `권장 ${suggestion.days}일`, day: suggestion.day }] : [];
  return <DateField label="소비기한 (선택, 예: 2026-12-31)" value={value} presets={[...quick, ...foodDays(today)]} clearable error={error} disabled={disabled} onChangeText={onChange} />;
}

/**
 * Where it goes, and its date. S24-K-B: for a vegetable or fruit, whose recommended date is counted from it, also the day it
 * was bought; `recorded` is the one known before the form was opened.
 */
export function FridgeFields({ draft, onChange, suggestion, recorded = null, error, disabled }: {
  draft: FridgeDraft; onChange: (part: Partial<Pick<FridgeDraft, 'place' | 'useBy' | 'boughtOn'>>) => void; suggestion: Suggestion | null; recorded?: string | null;
  error?: string; disabled: boolean;
}) {
  return <>
    <ChoiceGroup label="칸" options={placeChoices} value={draft.place} disabled={disabled} onChange={(place) => onChange({ place })} />
    {keepsFor(draft.title, draft.place) !== null && <>
      <ChoiceGroup label="언제 샀어요?" options={boughtChoices(householdToday(), [recorded, draft.boughtOn])} value={draft.boughtOn ?? notKnown} disabled={disabled}
        onChange={(day) => onChange({ boughtOn: day === notKnown ? null : day })} />
      {draft.boughtOn === null && !draft.useBy && <Body>산 날을 고르면 권장 날짜를 넣어 드려요. 모르면 넣지 않아요.</Body>}
    </>}
    <UseByField value={draft.useBy} suggestion={suggestion} error={error} disabled={disabled} onChange={(useBy) => onChange({ useBy })} />
  </>;
}

/**
 * S24-B: the name, the place and the date of one thing, opened under its row: to correct it, or to put away what was
 * bought. What is typed stays when saving fails.
 */
export function FridgeForm({ label, initial, suggest, saveLabel, busy, onSave, onCancel, children }: {
  /** Names the form for a screen reader, e.g. "우유 고치기". */
  label: string; initial: FridgeDraft; saveLabel: string; busy: boolean; onSave: (food: FridgeFood) => void; onCancel: () => void;
  /** The date recommended for what the form holds. */
  suggest: (draft: FridgeDraft) => Suggestion | null;
  /** Further buttons under the two. */
  children?: ReactNode;
}) {
  const [draft, setDraft] = useState(initial);
  const [errors, setErrors] = useState<{ title?: string; useBy?: string }>({});
  const change = (part: Partial<Omit<FridgeDraft, 'suggested'>>) => { setDraft((current) => changeDraft(current, part, suggest)); setErrors({}); };
  const save = () => {
    const checked = checkFridgeDraft(draft);
    if (checked.errors) setErrors(checked.errors);
    else onSave(checked.food);
  };
  return <View role="group" accessibilityLabel={label} style={styles.form}>
    <Field label="이름" value={draft.title} onChangeText={(title) => change({ title })} maxLength={shoppingTitleLimit} error={errors.title} editable={!busy} />
    <FridgeFields draft={draft} onChange={change} suggestion={suggest(draft)} recorded={initial.boughtOn} error={errors.useBy} disabled={busy} />
    <View style={styles.buttons}>
      <View style={styles.grow}><Button label={saveLabel} disabled={busy} onPress={save} /></View>
      <Button variant="outline" label="취소" accessibilityLabel={`${label} 취소`} disabled={busy} onPress={onCancel} />
    </View>
    {children}
  </View>;
}

const styles = StyleSheet.create({
  form: { gap: 12, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  date: { gap: 8 },
  start: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  buttons: { flexDirection: 'row', gap: 8 },
  grow: { flex: 1 },
});
