import { Body, Card, Heading, Screen } from '../../shared/ui/components';

export function HomeScreen({ householdName }: { householdName?: string }) {
  return <Screen title="집모리"><Body>가족과 함께, 집안의 모든 것을 관리해요.</Body>
    <Card><Heading>{householdName ?? '함께 관리할 가족 공간'}</Heading><Body>가족 탭에서 공간을 선택하고 함께할 가족을 초대할 수 있어요.</Body></Card>
    <Card><Heading>오늘 함께 할 일</Heading><Body>할 일 기능을 준비하고 있어요. 담당한 집안일과 함께 처리할 일을 여기에서 확인하게 돼요.</Body></Card>
    <Card><Heading>다가오는 일정</Heading><Body>소모품 교체 시점과 중요한 만료일을 한곳에서 챙겨요.</Body></Card>
  </Screen>;
}
