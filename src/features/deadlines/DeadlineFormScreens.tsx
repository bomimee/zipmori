import { Text } from 'react-native';
import { Body, Button, Card, Feedback } from '@/shared/ui/components';
import { BirthdayForm } from './BirthdayForm';
import { DeadlineForm } from './DeadlineForm';
import type { DeadlineCategory } from './deadlines';
import { useDeadlineDetail } from './useDeadlines';

type Shared = { householdId: string; onSaved: (deadlineId: string) => void; onCancel: () => void };

/** EXP-002 create: the caller becomes the owner. A birthday is registered through its own form (S23-F). */
export function NewDeadline({ initialCategory, initialTitle, initialExpiresOn, ...props }: Shared & {
  initialExpiresOn?: string; initialTitle?: string; initialCategory?: DeadlineCategory;
}) {
  if (initialCategory === 'BIRTHDAY') return <BirthdayForm initialDay={initialExpiresOn} {...props} />;
  return <DeadlineForm initialExpiresOn={initialExpiresOn} initialTitle={initialTitle} initialCategory={initialCategory} {...props} />;
}

/** EXP-002 EDIT, always starting from the latest stored copy; only where D-11 allows editing. */
export function EditDeadline({ deadlineId, onDeleted, ...props }: Shared & { deadlineId: string; onDeleted: () => void }) {
  const detail = useDeadlineDetail(props.householdId, deadlineId);
  if (detail.status === 'loading') return <Feedback state="loading" />;
  const deadline = detail.deadline;
  if (!deadline) {
    return <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{detail.error}</Text>
      {detail.missing ? <Button label="만료일 목록으로" onPress={onDeleted} /> : <Button label="다시 시도" onPress={detail.retry} />}
    </Card>;
  }
  const birthday = deadline.category === 'BIRTHDAY';
  if (!deadline.can_edit) {
    return <Card>
      <Body>{birthday ? '이 생일은 등록한 사람만 수정할 수 있어요.' : '이 만료일은 등록한 사람만 수정할 수 있어요.'}</Body>
      <Button label="돌아가기" onPress={props.onCancel} />
    </Card>;
  }
  const Form = birthday ? BirthdayForm : DeadlineForm;
  return <Form key={deadline.version} deadline={deadline} onReload={detail.retry} onDeleted={onDeleted} {...props} />;
}
