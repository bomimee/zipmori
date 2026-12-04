import { Text } from 'react-native';
import { Feedback, Screen } from '@/shared/ui/components';
import { useHousehold } from './HouseholdProvider';

export function HouseholdStatus() {
  const { status, error, refresh } = useHousehold();
  return <Screen title="가족 공간 확인">
    <Feedback state={status === 'error' ? 'error' : 'loading'} onRetry={() => void refresh()} />
    {!!error && <Text accessibilityRole="alert">{error}</Text>}
  </Screen>;
}
