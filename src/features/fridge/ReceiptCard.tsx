import { StyleSheet, Text, View } from 'react-native';
import { getMyAgeGroup } from '@/features/guardian/guardian';
import type { PhotoSource } from '@/features/photos/pickPhoto';
import { useLoaded } from '@/shared/data';
import { Body, Button, Card, Heading, StatusMessage } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';
import { receiptAgeMessage, receiptErrorMessage, receiptsADay } from './receipt';

type Props = {
  busy: boolean; reading: boolean;
  /** What the photos so far gave, or '' before the first. */
  summary: string; error?: string; onRead: (source: PhotoSource) => void;
};

/**
 * S24-J-B: where a receipt is photographed. What is sent, to whom, and that an AI reads it is said before a photo can
 * be chosen. An account under 14 is told that it is not for them: their photos do not leave for the API, which the
 * server sees to as well.
 */
export function ReceiptCard({ open, onOpen, ...reader }: Props & { open: boolean; onOpen: () => void }) {
  return <Card>
    {open ? <Reader {...reader} /> : <>
      <Button variant="outline" label="🧾 영수증으로 채우기" accessibilityLabel="영수증으로 채우기" disabled={reader.busy} onPress={onOpen} />
      <Body>영수증 사진으로 산 것을 채워요. 장보기에 있던 것은 산 것으로 표시할 수 있어요.</Body>
    </>}
  </Card>;
}

const fetchAge = () => getMyAgeGroup();

function Reader({ busy, reading, summary, error, onRead }: Props) {
  const age = useLoaded(fetchAge, null, receiptErrorMessage);
  if (age.value?.age_group === 'UNDER_14') return <><Heading>영수증으로 채우기</Heading><Body>{receiptAgeMessage}</Body></>;
  // When the age could not be read the server decides.
  const waiting = busy || age.status === 'loading';
  return <>
    <Heading>영수증으로 채우기</Heading>
    {/* Read before the first photo; after it what was read should not be pushed off the screen. */}
    {!summary && <>
      <Body>영수증이나 온라인 주문 화면의 사진을 AI(Claude)가 읽어서 산 것을 아래에 채우고, 장보기에 있는 것을 찾아 줘요. 틀릴 수 있으니 확인하고 눌러 주세요.</Body>
      <Body>사진은 AI를 운영하는 미국 회사 Anthropic으로 보내고, 그곳에서 보통 30일 안에 지워져요. 집모리는 사진을 저장하지 않아요.</Body>
    </>}
    <Body>{`이름·주소·카드 번호는 가리거나 잘라 주세요. 긴 영수증은 나누어 찍고, 하루에 ${receiptsADay}장까지 읽어요.`}</Body>
    <View style={styles.buttons}>
      <View style={styles.grow}><Button label={summary ? '더 찍기' : '영수증 찍기'} accessibilityLabel={summary ? '영수증 더 찍기' : '영수증 찍기'} disabled={waiting} onPress={() => onRead('camera')} /></View>
      <View style={styles.grow}><Button variant="outline" label="앨범에서 고르기" accessibilityLabel="영수증 사진 앨범에서 고르기" disabled={waiting} onPress={() => onRead('library')} /></View>
    </View>
    {reading ? <StatusMessage>AI가 영수증을 읽고 있어요. 조금 걸릴 수 있으니 이 화면을 그대로 두세요.</StatusMessage>
      : !!summary && !error && <StatusMessage>{summary}</StatusMessage>}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
  </>;
}

const styles = StyleSheet.create({
  error: { color: colors.danger },
  buttons: { flexDirection: 'row', gap: 8 },
  grow: { flex: 1 },
});
