import { Body, ChoiceGroup, Field, MultiChoiceGroup } from '@/shared/ui/components';
import {
  isoWeekdayLabels, isoWeekdays, repeatEveryLabels, repeatFrequencies, type RepeatDraft, type RepeatEvery, type RepeatFieldErrors, type RepeatPlan,
  type RepeatPlanErrors,
} from './repeat';

const everyChoices = (['ONCE', ...repeatFrequencies] as const).map((value: RepeatEvery) => ({ value, label: repeatEveryLabels[value] }));
const weekdayChoices = isoWeekdays.map((day) => ({ value: String(day), label: isoWeekdayLabels[day] }));
const intervalLabels = { DAILY: '며칠마다 (1이면 매일)', WEEKLY: '몇 주마다 (1이면 매주)', MONTHLY: '몇 달마다 (1이면 매월)' } as const;

/** What a repeat of the chosen kind needs: how many days, weeks or months apart, and which weekdays or day of the month. */
export function RepeatRuleFields({ draft, errors, disabled = false, name, onChange }: {
  draft: RepeatDraft; errors: RepeatFieldErrors; disabled?: boolean;
  /** Whose repeat it is, where a screen has several. */
  name?: string;
  onChange: (changes: Partial<Pick<RepeatDraft, 'interval' | 'weekdays' | 'dayOfMonth'>>) => void;
}) {
  // Shown short; read with whose it is.
  const named = (label: string) => (name ? `${name} ${label}` : label);
  return <>
    {draft.frequency === 'WEEKLY' && <MultiChoiceGroup label="요일 (1개 이상)" accessibilityLabel={named('요일 (1개 이상)')} options={weekdayChoices}
      disabled={disabled} values={draft.weekdays.map(String)} error={errors.weekdays} onChange={(days) => onChange({ weekdays: days.map(Number).sort((a, b) => a - b) })} />}
    {draft.frequency === 'MONTHLY' && <>
      <Field label="반복할 날짜 (1~31일)" accessibilityLabel={named('반복할 날짜 (1~31일)')} value={draft.dayOfMonth}
        keyboardType="number-pad" maxLength={2} editable={!disabled} error={errors.dayOfMonth} onChangeText={(dayOfMonth) => onChange({ dayOfMonth })} />
      {Number(draft.dayOfMonth) >= 29 && <Body>{`그날이 없는 달은 말일에 만들고, 다음 달은 다시 ${Number(draft.dayOfMonth)}일에 만들어요.`}</Body>}
    </>}
    <Field label={intervalLabels[draft.frequency]} accessibilityLabel={named(intervalLabels[draft.frequency])} value={draft.interval}
      keyboardType="number-pad" maxLength={3} editable={!disabled} error={errors.interval} onChangeText={(interval) => onChange({ interval })} />
  </>;
}

/** S24-C: once, daily, weekly or monthly, chosen where a task is added. `draft` is the plan with its starting day filled in. */
export function RepeatPlanFields({ plan, draft, errors, disabled, name, onChange }: {
  plan: RepeatPlan; draft: RepeatDraft; errors: RepeatPlanErrors; disabled?: boolean; name?: string; onChange: (plan: RepeatPlan) => void;
}) {
  return <>
    {/* 2 days apart is not 2 weeks apart, so another kind starts at every one again. */}
    <ChoiceGroup label="반복" accessibilityLabel={name ? `${name} 반복` : '반복'} options={everyChoices} value={plan.every} disabled={disabled} error={errors.every}
      onChange={(every) => onChange({ ...plan, every, interval: every === plan.every ? plan.interval : '1' })} />
    {draft.enabled && <RepeatRuleFields draft={draft} errors={errors} disabled={disabled} name={name} onChange={(changes) => onChange({ ...plan, ...changes })} />}
  </>;
}
