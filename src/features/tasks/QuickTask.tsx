import { useRef, useState } from 'react';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { householdToday } from '@/shared/dates';
import { QuickAddField } from '@/shared/ui/QuickAddField';
import { createTask, newTaskDraft, taskErrorMessage } from './tasks';
import { requestFor } from './useTasks';

/**
 * S23-B: a name is enough. It is saved as my task for today with the form's other defaults (TSK-002); a time, other
 * assignees or a repeat are set from its detail afterwards. The field adds nothing from an empty line and stops at
 * 100 characters, so the name is always one the form would take. On the tasks tab since S24-A (it was on the home).
 */
export function QuickTask({ householdId, me, onAdded }: { householdId: string; me: string; onAdded: () => void }) {
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');
  const [added, setAdded] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const edit = (text: string) => {
    setTitle(text);
    setError('');
    setAdded('');
  };
  const add = () => void run(async () => {
    const name = title.trim();
    // Today is read at the press: a list left open past midnight still means the new day.
    const values = { householdId, ...newTaskDraft(householdToday(), me), title: name };
    setError('');
    try {
      await createTask(values, requestFor(pending, values));
      // The next add is a new task, even under the same name.
      pending.current = null;
      // A name typed while this one was being saved stays.
      setTitle((current) => (current.trim() === name ? '' : current));
      setAdded(name);
      onAdded();
    } catch (nextError) {
      setError(taskErrorMessage(nextError));
    }
  });
  return <QuickAddField label="오늘 내 집안일 빠르게 추가" placeholder="예: 분리수거 내놓기" value={title} onChangeText={edit} onAdd={add}
    addLabel="오늘 내 집안일로 추가" error={error} notice={added && `오늘 내 집안일에 추가했어요: ${added}`} busy={busy} maxLength={100} />;
}
