import { useState } from 'react';
import { Button, Card, Emoji, Heading, ListRow } from '@/shared/ui/components';
import { householdToday } from '@/shared/dates';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { holdLine, shownHoldCount, type ItemHold } from './holds';

type Props = { holds: readonly ItemHold[]; onOpen: (itemId: string) => void };

/**
 * S23-I on the items tab: the things someone has, the latest first, each leading to the thing. The first few are
 * shown, with a way to see all. While nobody has anything it is not there.
 */
export function ItemsInUse({ holds, onOpen }: Props) {
  const { session } = useAuth();
  const names = useMemberNames();
  const [all, setAll] = useState(false);
  if (holds.length === 0) return null;
  const today = householdToday();
  return <Card>
    <Heading>{`쓰는 중인 물건 ${holds.length}개`}</Heading>
    {(all ? holds : holds.slice(0, shownHoldCount)).map((hold) => <ListRow key={hold.item_id} title={hold.item_name || '물건'}
      detail={holdLine(hold, session?.user.id, today, names)} leading={<Emoji size={24}>🙋</Emoji>} onPress={() => onOpen(hold.item_id)} />)}
    {holds.length > shownHoldCount && <Button variant="outline" label={all ? '처음 몇 개만 보기' : `모두 보기 (${holds.length}개)`}
      onPress={() => setAll((value) => !value)} />}
  </Card>;
}
