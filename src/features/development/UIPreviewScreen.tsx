import { useState } from 'react';
import { Text, View } from 'react-native';
import { Avatar } from '../avatar/Avatar';
import { AssigneeFaces } from '../avatar/AssigneeFaces';
import type { CalendarMark } from '../calendar/calendar';
import { DayCell } from '../calendar/CalendarView';
import { defaultAvatarStyle } from '../avatar/avatars';
import { heartNotice } from '../stickers/heartNotice';
import { StickerArt } from '../stickers/StickerArt';
import { parseStickerBook } from '../stickers/stickers';
import { LocationTrail } from '../locations/LocationTrail';
import { locationKindEmoji, type Location } from '../locations/locations';
import {
  Body, Button, Card, ChipButton, ChoiceGroup, Feedback, Field, Heading, ListRow, MultiChoiceGroup, Screen, StatusMessage, TileButton, Tiles, ToggleRow,
} from '../../shared/ui/components';
import { DateField, TimeField, soonDays } from '../../shared/ui/DateField';
import { PasswordField } from '../../shared/ui/PasswordField';
import { QuickAddField } from '../../shared/ui/QuickAddField';
import { TabIcon, type TabIconName } from '../../shared/ui/TabIcon';
import { colors } from '../../shared/ui/theme';

// S21-H: made-up people and hearts, to see the design pieces on each platform without signing in. Not family data.
const previewPeople = ['preview-a', 'preview-b', 'preview-c', 'preview-d'];
const previewHearts = heartNotice(parseStickerBook({ hearts: 7, today: 3, daily_limit: 10, stickers: [] }), 'TASK');
// S21-I: a made-up week for the calendar cells; the dates are fixed so the cells look the same on every day.
const previewWeek = ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19'];
const previewCounts: Record<string, Record<CalendarMark, number>> = {
  '2026-12-15': { TASK: 2, CONSUMABLE: 0, DEADLINE: 0, BIRTHDAY: 0 }, '2026-12-17': { TASK: 1, CONSUMABLE: 1, DEADLINE: 1, BIRTHDAY: 1 },
};
const sizeChoices = [{ value: 'S', label: '작게' }, { value: 'M', label: '보통' }, { value: 'L', label: '크게' }] as const;
// S22-I: a made-up place three levels down, to see the path chips and the "inside" card without signing in.
const previewPlace: Location = {
  id: 'preview-shelf', parent_id: 'preview-shelf-unit', name: '예시 2층 칸', kind: 'SHELF', description: null, version: 1,
  child_count: 2, item_count: 3, total_item_count: 8,
  path: [{ id: 'preview-room', name: '예시 거실' }, { id: 'preview-shelf-unit', name: '예시 책장' }],
};
const previewInside = [
  { name: '예시 왼쪽 상자', kind: 'BOX' as const, badges: ['물건 3'] },
  { name: '예시 바구니', kind: 'BOX' as const, badges: ['안쪽 1곳', '물건 2'] },
];
// S22-J: the bottom tabs as the app shows them, the first one open.
const previewTabs: { name: TabIconName; label: string }[] = [
  { name: 'home', label: '홈' }, { name: 'items', label: '물건' }, { name: 'tasks', label: '할 일' }, { name: 'shopping', label: '장보기' }, { name: 'family', label: '가족' },
];
const previewItems = [{ emoji: '🎨', label: '예시 레고 ×3' }, { emoji: '🔌', label: '예시 건전지' }, { emoji: '📄', label: '예시 설명서' }];

// This gallery is reachable only in development; no form data is persisted.
export function UIPreviewScreen() {
  const [state, setState] = useState<'loading' | 'empty' | 'error'>('error');
  const [name, setName] = useState('');
  const [error, setError] = useState<string>();
  const [preview, setPreview] = useState('');
  const [opened, setOpened] = useState(0);
  const [day, setDay] = useState('2026-12-17');
  const [one, setOne] = useState<'S' | 'M' | 'L'>('M');
  const [many, setMany] = useState<('S' | 'M' | 'L')[]>(['S']);
  const [secret, setSecret] = useState('');
  const [switched, setSwitched] = useState(false);
  const [due, setDue] = useState('2026-12-30');
  const [dueTime, setDueTime] = useState('');
  const [line, setLine] = useState('');
  const [lineAdded, setLineAdded] = useState('');
  const [thanked, setThanked] = useState(0);
  return <Screen title="UI 상태 확인"><Body>개발용 공통 컴포넌트 확인</Body>
    <Button label="로딩 보기" onPress={() => setState('loading')} />
    <Button label="빈 상태 보기" onPress={() => setState('empty')} />
    <Button label="오류 보기" onPress={() => setState('error')} />
    <Feedback state={state} onRetry={() => setState('empty')} />
    <Card><Field label="가족 공간 이름" value={name} onChangeText={setName} error={error} />
      <Button label="미리보기" onPress={() => {
        const value = name.trim();
        if (!value || value.length > 50) { setError('이름을 1~50자로 입력해 주세요.'); return; }
        setError(undefined); setPreview(value);
      }} />
      {preview ? <Body>{preview}의 공간이에요.</Body> : null}
      <Body>입력 검증 확인용이며 저장되지 않아요.</Body>
    </Card>
    <Card>
      <Heading>디자인 요소</Heading>
      <Body>예시 사람과 하트예요. 실제 가족 데이터가 아니고 저장되지 않아요.</Body>
      <View testID="preview-avatars" style={{ flexDirection: 'row', gap: 8 }}>
        {previewPeople.map((id, index) => <Avatar key={id} style={defaultAvatarStyle(id)} label={`예시 아바타 ${index + 1}`} />)}
      </View>
      <ListRow title="예시 할 일" detail="오늘 · 담당 예시 4명" onPress={() => setOpened((count) => count + 1)}
        leading={<AssigneeFaces ids={previewPeople} me={previewPeople[0]} />} />
      {opened > 0 && <Body>{`예시 할 일 줄을 ${opened}번 눌렀어요.`}</Body>}
      <StatusMessage>{`'예시 할 일'을(를) 완료했어요. ${previewHearts}`}</StatusMessage>
      <View testID="preview-tabs" style={{ flexDirection: 'row', justifyContent: 'space-around', paddingVertical: 6, borderTopWidth: 1, borderColor: colors.border }}>
        {previewTabs.map((tab, index) => <View key={tab.name} style={{ alignItems: 'center', gap: 2 }}>
          <TabIcon name={tab.name} focused={index === 0} />
          <Text style={{ fontSize: 10, color: index === 0 ? colors.primary : colors.muted }}>{tab.label}</Text>
        </View>)}
      </View>
      <View testID="preview-stickers" style={{ flexDirection: 'row', gap: 8 }}>
        <StickerArt id="lamp" />
        <StickerArt id="sofa" />
        <StickerArt id="bookshelf" locked />
      </View>
    </Card>
    <Card>
      <Heading>날짜·시간 고르기</Heading>
      <Body>예시 날짜예요(오늘은 2026-12-23으로 고정). 빠른 선택, 달력, 시간 고르기를 확인해요.</Body>
      <DateField label="기한 (선택, 예: 2026-03-01)" value={due} onChangeText={setDue} presets={soonDays('2026-12-23')} today="2026-12-23" clearable />
      <TimeField label="시간 (선택, 예: 09:30)" value={dueTime} onChangeText={setDueTime} clearable />
    </Card>
    <Card>
      <Heading>한 줄로 추가</Heading>
      <Body>예시 입력이에요. 저장되지 않아요. 이름을 쓰고 추가를 누르거나 키보드의 완료 키를 눌러요.</Body>
      <QuickAddField label="예시 한 줄" placeholder="예: 예시 할 일" value={line} onChangeText={(text) => { setLine(text); setLineAdded(''); }}
        onAdd={() => { setLineAdded(line.trim()); setLine(''); }} addLabel="예시 한 줄 추가" notice={lineAdded && `예시로 추가했어요: ${lineAdded}`} maxLength={100} />
    </Card>
    <Card>
      <Heading>버튼 안 배치</Heading>
      <Body>예시 날짜와 선택지예요. 웹에서 버튼 안의 글·아이콘 배치를 확인해요.</Body>
      <View testID="preview-week" style={{ flexDirection: 'row' }}>
        {previewWeek.map((date) => <DayCell key={date} day={date} today="2026-12-16" count={previewCounts[date]} selected={date === day} onSelect={setDay} />)}
      </View>
      <ChoiceGroup label="예시 하나 고르기" options={sizeChoices} value={one} onChange={setOne} />
      <MultiChoiceGroup label="예시 여러 개 고르기" options={sizeChoices} values={many} onChange={setMany} />
      <PasswordField label="예시 비밀번호" autoComplete="new-password" value={secret} onChangeText={setSecret} />
      {/* Flips from the previous state, so one press that called onChange twice would show as no change. */}
      <ToggleRow label="예시 스위치" detail="줄 어디를 눌러도 바뀌어요" value={switched} onChange={() => setSwitched((on) => !on)} />
      {/* S23-D: a row whose words wrap, beside the narrow stacked chip, as on the home's thanks card. Nothing is sent. */}
      <View testID="preview-thanks-row" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <ListRow title="예시로 길게 쓴 할 일 이름이 줄바꿈되는지 보기" detail="예시 사람 · 어제 완료" onPress={() => setOpened((count) => count + 1)} />
        </View>
        <ChipButton stacked emoji="💛" label="고마워요" accessibilityLabel="예시 고마워요 보내기" onPress={() => setThanked((count) => count + 1)} />
      </View>
      {thanked > 0 && <Body>{`예시 고마워요를 ${thanked}번 눌렀어요. 보내지지 않아요.`}</Body>}
    </Card>
    <Card>
      <Heading>장소 경로와 안에 든 것</Heading>
      <Body>예시 장소예요. 위쪽 장소 칩, 지금 장소, 안쪽 장소 타일과 물건 칩을 확인해요.</Body>
      <View testID="preview-place">
        <LocationTrail location={previewPlace} onOpen={() => setOpened((count) => count + 1)} />
      </View>
      <Tiles>{previewInside.map((place) => <TileButton key={place.name} emoji={locationKindEmoji[place.kind]} title={place.name} badges={place.badges}
        onPress={() => setOpened((count) => count + 1)} />)}</Tiles>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {previewItems.map((item) => <ChipButton key={item.label} emoji={item.emoji} label={item.label} onPress={() => setOpened((count) => count + 1)} />)}
      </View>
    </Card>
  </Screen>;
}
