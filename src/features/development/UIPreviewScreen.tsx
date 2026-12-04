import { useState } from 'react';
import { Body, Button, Card, Feedback, Field, Screen } from '../../shared/ui/components';

// This gallery is reachable only in development; no form data is persisted.
export function UIPreviewScreen() {
  const [state, setState] = useState<'loading' | 'empty' | 'error'>('error');
  const [name, setName] = useState('');
  const [error, setError] = useState<string>();
  const [preview, setPreview] = useState('');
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
  </Screen>;
}
