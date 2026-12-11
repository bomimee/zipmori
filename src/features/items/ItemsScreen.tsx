import { useRouter } from 'expo-router';
import { Body, Button, Card, Heading, Screen } from '@/shared/ui/components';

/** Items tab. S06 provides the storage hierarchy; the item list (ITM-001) arrives in S07. */
export function ItemsScreen() {
  const router = useRouter();
  return <Screen title="물건">
    <Card>
      <Heading>보관 장소</Heading>
      <Body>집·방·가구·상자를 계층으로 정리해 두면 물건이 어디 있는지 가족 모두 빠르게 찾을 수 있어요.</Body>
      <Button label="보관 장소 보기" onPress={() => router.push('/locations')} />
    </Card>
  </Screen>;
}
