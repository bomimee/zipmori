import { useRouter } from 'expo-router';
import { Body, Button, Card, Heading, Screen } from '@/shared/ui/components';

/** Schedule tab until CAL-001 (S14): the ways into expiry dates (EXP-001) and consumable replacements (CNS-001). */
export function ScheduleScreen() {
  const router = useRouter();
  return <Screen title="일정">
    <Body>교체 시점과 중요한 만료일을 한곳에서 확인해요.</Body>
    <Card>
      <Heading>만료일</Heading>
      <Body>보험·자동차 검사·계약·문서처럼 놓치면 안 되는 날짜와 갱신 이력을 관리해요.</Body>
      <Button label="만료일 관리" onPress={() => router.push('/deadlines')} />
    </Card>
    <Card>
      <Heading>소모품 교체</Heading>
      <Body>필터·칫솔처럼 주기적으로 바꾸는 소모품의 교체일을 관리해요.</Body>
      <Button variant="outline" label="소모품 교체 관리" onPress={() => router.push('/consumables')} />
    </Card>
    <Body>날짜별로 모아 보는 달력은 준비 중이에요.</Body>
  </Screen>;
}
