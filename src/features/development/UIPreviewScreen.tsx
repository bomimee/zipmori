import { useState } from 'react';
import { View } from 'react-native';
import { Avatar } from '../avatar/Avatar';
import { AssigneeFaces } from '../avatar/AssigneeFaces';
import { defaultAvatarStyle } from '../avatar/avatars';
import { heartNotice } from '../stickers/heartNotice';
import { StickerArt } from '../stickers/StickerArt';
import { parseStickerBook } from '../stickers/stickers';
import { Body, Button, Card, Feedback, Field, Heading, ListRow, Screen, StatusMessage } from '../../shared/ui/components';

// S21-H: made-up people and hearts, to see the design pieces on each platform without signing in. Not family data.
const previewPeople = ['preview-a', 'preview-b', 'preview-c', 'preview-d'];
const previewHearts = heartNotice(parseStickerBook({ hearts: 7, today: 3, daily_limit: 10, stickers: [] }), 'TASK');

// This gallery is reachable only in development; no form data is persisted.
export function UIPreviewScreen() {
  const [state, setState] = useState<'loading' | 'empty' | 'error'>('error');
  const [name, setName] = useState('');
  const [error, setError] = useState<string>();
  const [preview, setPreview] = useState('');
  const [opened, setOpened] = useState(0);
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
      <View testID="preview-stickers" style={{ flexDirection: 'row', gap: 8 }}>
        <StickerArt id="lamp" />
        <StickerArt id="sofa" />
        <StickerArt id="bookshelf" locked />
      </View>
    </Card>
  </Screen>;
}
