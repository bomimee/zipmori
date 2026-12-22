import { useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Body, Button, Card, Feedback, Heading, StatusMessage } from '@/shared/ui/components';
import { a11yState } from '@/shared/ui/a11y';
import { colors, spacing } from '@/shared/ui/theme';
import { requestFor as requestWith, useCommand, type PendingRequest } from '@/shared/commands';
import { useLoaded } from '@/shared/data';
import { errorCode } from '@/shared/errors';
import {
  createPhotoRequestId, deletePhoto, listPhotos, maxPhotos, photoErrorMessage, uploadPhoto, type Photo, type PhotoTarget,
} from './photos';
import { pickPhoto, type PhotoSource } from './pickPhoto';

type Props = {
  householdId: string;
  target: PhotoTarget;
  /** Changes when the screen regains focus or its record was reloaded. */
  signal: number;
};

type PhotoQuery = { householdId: string; kind: PhotoTarget['kind']; id: string };
const fetchPhotos = (query: PhotoQuery) => listPhotos(query.householdId, { kind: query.kind, id: query.id });

const deniedMessage = '카메라 권한이 없어 촬영할 수 없어요. 기기 설정에서 카메라 권한을 허용하거나 앨범에서 골라 주세요.';

/** ITM003_Photos / LOC003_Photos with add (album or camera) and delete; changes are saved at once. */
export function PhotoSection({ householdId, target, signal }: Props) {
  const photos = useLoaded(fetchPhotos, { householdId, kind: target.kind, id: target.id }, photoErrorMessage, signal);
  const [busy, run] = useCommand();
  const [action, setAction] = useState<'upload' | 'delete' | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [broken, setBroken] = useState<string[]>([]);
  const pending = useRef<PendingRequest>(null);
  const list = photos.value ?? [];
  const start = () => { setMessage(''); setError(''); };

  const add = (source: PhotoSource) => run(async () => {
    start();
    setConfirming(null);
    try {
      const picked = await pickPhoto(source);
      if (picked.kind === 'canceled') return;
      if (picked.kind === 'denied') {
        setError(deniedMessage);
        return;
      }
      setAction('upload');
      await uploadPhoto({ householdId, target, photo: picked.photo });
      setMessage('사진을 추가했어요.');
    } catch (nextError) {
      setError(photoErrorMessage(nextError));
    } finally {
      setAction(null);
    }
    photos.retry();
  });

  const remove = (photo: Photo) => run(async () => {
    start();
    setAction('delete');
    const input = { householdId, photoId: photo.id };
    try {
      await deletePhoto(input, requestWith(pending, input, createPhotoRequestId));
      pending.current = null;
      setConfirming(null);
      if (viewing === photo.id) setViewing(null);
      setMessage('사진을 삭제했어요.');
    } catch (nextError) {
      // Already gone: nothing to retry.
      if (errorCode(nextError) === 'PT404') { pending.current = null; setConfirming(null); }
      setError(photoErrorMessage(nextError));
    } finally {
      setAction(null);
    }
    photos.retry();
  });

  const index = (photo: Photo) => list.indexOf(photo) + 1;
  const shown = list.find((photo) => photo.id === viewing);
  const doomed = list.find((photo) => photo.id === confirming);
  const usable = (photo: Photo) => !!photo.url && !broken.includes(photo.id);
  const markBroken = (photo: Photo) => setBroken((ids) => (ids.includes(photo.id) ? ids : [...ids, photo.id]));

  return <Card>
    <Heading>사진</Heading>
    {photos.status === 'loading' && <Feedback state="loading" />}
    {photos.status === 'error' && <>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{photos.error}</Text>
      <Button variant="outline" label="사진 다시 불러오기" onPress={photos.retry} />
    </>}
    {photos.status === 'ready' && <>
      <Body>{list.length ? `${list.length}/${maxPhotos}장 · 같은 가족 구성원만 볼 수 있어요.` : '아직 사진이 없어요. 사진은 꼭 넣지 않아도 돼요.'}</Body>
      {list.length > 0 && <View style={styles.grid}>
        {list.map((photo) => <Pressable key={photo.id} accessibilityRole="button" accessibilityLabel={`사진 ${index(photo)} 크게 보기`}
          {...a11yState({ selected: viewing === photo.id })} onPress={() => setViewing(viewing === photo.id ? null : photo.id)}
          style={[styles.tile, viewing === photo.id && styles.selected]}>
          {usable(photo)
            ? <Image source={{ uri: photo.url! }} resizeMethod="resize" style={styles.fill} accessible={false} onError={() => markBroken(photo)} />
            : <Text style={styles.broken}>불러오지 못함</Text>}
        </Pressable>)}
      </View>}
      {shown && <View style={styles.preview}>
        {usable(shown)
          ? <Image source={{ uri: shown.url! }} resizeMethod="resize" style={styles.large} resizeMode="contain" accessibilityLabel={`사진 ${index(shown)}`} onError={() => markBroken(shown)} />
          : <Text accessibilityRole="alert">사진을 불러오지 못했어요. 화면을 다시 열거나 잠시 후 다시 시도해 주세요.</Text>}
        <Button variant="danger" label={`사진 ${index(shown)} 삭제`} disabled={busy} onPress={() => { start(); setConfirming(shown.id); }} />
        <Button variant="outline" label="크게 보기 닫기" onPress={() => setViewing(null)} />
      </View>}
      {doomed && <>
        <Body>{`사진 ${index(doomed)}을(를) 삭제할까요? 삭제한 사진은 되돌릴 수 없어요.`}</Body>
        <Button variant="danger" label={action === 'delete' ? '삭제하는 중…' : '사진 삭제 확정'} disabled={busy} onPress={() => void remove(doomed)} />
        <Button variant="outline" label="사진 삭제 취소" disabled={busy} onPress={() => setConfirming(null)} />
      </>}
      {list.length < maxPhotos
        ? <>
          <Button variant="outline" label={action === 'upload' ? '사진 올리는 중…' : '앨범에서 사진 추가'} disabled={busy} onPress={() => void add('library')} />
          <Button variant="outline" label="촬영해서 사진 추가" disabled={busy} onPress={() => void add('camera')} />
        </>
        : <Body>{`사진은 ${maxPhotos}장까지 올릴 수 있어요. 다른 사진을 삭제하면 추가할 수 있어요.`}</Body>}
    </>}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
    {!!message && <StatusMessage>{message}</StatusMessage>}
  </Card>;
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.small },
  tile: {
    width: 88, height: 88, borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center',
  },
  selected: { borderWidth: 3, borderColor: colors.primary },
  fill: { width: '100%', height: '100%' },
  broken: { fontSize: 12, color: colors.muted, textAlign: 'center', padding: 4 },
  preview: { gap: spacing.small },
  large: { width: '100%', aspectRatio: 1, borderRadius: 12, backgroundColor: colors.background },
  error: { color: colors.danger, fontSize: 14 },
});
