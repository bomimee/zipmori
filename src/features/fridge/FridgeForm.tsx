import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { householdToday } from '@/shared/dates';
import { Button, ChoiceGroup, Field, PillButton } from '@/shared/ui/components';
import { DateField } from '@/shared/ui/DateField';
import { colors } from '@/shared/ui/theme';
import { shoppingTitleLimit } from '@/features/shopping/shopping';
import { checkFridgeDraft, foodDays, fridgePlaces, type FridgeDraft, type FridgeFood } from './fridge';

const placeChoices = fridgePlaces.map(({ value, label, emoji }) => ({ value, label: `${emoji} ${label}` }));

/** Where it goes and, only when asked for, its use-by date: the printed date is not worth typing for everything. */
export function FridgeFields({ draft, onChange, error, disabled }: {
  draft: FridgeDraft; onChange: (part: Partial<FridgeDraft>) => void; error?: string; disabled: boolean;
}) {
  const [dating, setDating] = useState(!!draft.useBy);
  return <>
    <ChoiceGroup label="칸" options={placeChoices} value={draft.place} disabled={disabled} onChange={(place) => onChange({ place })} />
    {dating ? <DateField label="소비기한 (선택, 예: 2026-12-31)" value={draft.useBy} presets={foodDays(householdToday())} clearable error={error} disabled={disabled}
      onChangeText={(useBy) => onChange({ useBy })} />
      : <View style={styles.start}><PillButton label="＋ 소비기한 넣기 (선택)" accessibilityLabel="소비기한 넣기" disabled={disabled} onPress={() => setDating(true)} /></View>}
  </>;
}

/**
 * S24-B: the name, the place and the date of one thing, opened under its row: to correct it, or to put away what was
 * bought. What is typed stays when saving fails.
 */
export function FridgeForm({ label, initial, saveLabel, busy, onSave, onCancel, children }: {
  /** Names the form for a screen reader, e.g. "우유 고치기". */
  label: string; initial: FridgeDraft; saveLabel: string; busy: boolean; onSave: (food: FridgeFood) => void; onCancel: () => void;
  /** Further buttons under the two. */
  children?: ReactNode;
}) {
  const [draft, setDraft] = useState(initial);
  const [errors, setErrors] = useState<{ title?: string; useBy?: string }>({});
  const change = (part: Partial<FridgeDraft>) => { setDraft((current) => ({ ...current, ...part })); setErrors({}); };
  const save = () => {
    const checked = checkFridgeDraft(draft);
    if (checked.errors) setErrors(checked.errors);
    else onSave(checked.food);
  };
  return <View role="group" accessibilityLabel={label} style={styles.form}>
    <Field label="이름" value={draft.title} onChangeText={(title) => change({ title })} maxLength={shoppingTitleLimit} error={errors.title} editable={!busy} />
    <FridgeFields draft={draft} onChange={change} error={errors.useBy} disabled={busy} />
    <View style={styles.buttons}>
      <View style={styles.grow}><Button label={saveLabel} disabled={busy} onPress={save} /></View>
      <Button variant="outline" label="취소" accessibilityLabel={`${label} 취소`} disabled={busy} onPress={onCancel} />
    </View>
    {children}
  </View>;
}

const styles = StyleSheet.create({
  form: { gap: 12, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  start: { flexDirection: 'row' },
  buttons: { flexDirection: 'row', gap: 8 },
  grow: { flex: 1 },
});
