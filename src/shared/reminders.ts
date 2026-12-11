// Reminder offsets (days before a date, 0 = on the day) in words, shared by consumables and deadlines.
/** "당일", "3일 전". */
export const reminderLabel = (days: number) => (days === 0 ? '당일' : `${days}일 전`);
/** "7일 전, 3일 전, 당일", in the order the reminders arrive. */
export const describeReminders = (reminders: readonly number[]) =>
  (reminders.length ? [...reminders].sort((a, b) => b - a).map(reminderLabel).join(', ') : '알림 없음');
