import { Body, Card, Screen } from './components';
export function EmptyScreen({ title, description }: { title: string; description: string }) {
  return <Screen title={title}><Body>{description}</Body><Card><Body>아직 연결된 가족 공간이 없어요.</Body></Card></Screen>;
}
