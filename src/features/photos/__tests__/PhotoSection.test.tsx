import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PhotoSection } from '../PhotoSection';
import { createPhotoRequestId, deletePhoto, listPhotos, uploadPhoto, type Photo } from '../photos';
import { pickPhoto } from '../pickPhoto';

// Real Reusables components; the Supabase API boundary and the system picker are replaced.
jest.setTimeout(30_000);
jest.mock('../photos', () => ({
  ...jest.requireActual('../photos'),
  listPhotos: jest.fn(), uploadPhoto: jest.fn(), deletePhoto: jest.fn(), createPhotoRequestId: jest.fn(),
}));
jest.mock('../pickPhoto', () => ({ pickPhoto: jest.fn() }));

const target = { kind: 'ITEM' as const, id: 'item' };
const photo = (id: string, url: string | null = `https://storage/${id}`): Photo => ({
  id, object_name: `home/${id}.jpg`, content_type: 'image/jpeg', created_by: 'me', created_at: '2026-12-11T00:00:00Z', url,
});
const picked = { uri: 'file:///shelf.jpg', mimeType: 'image/jpeg', fileSize: 2048 };
let stored: Photo[];

beforeEach(() => {
  stored = [photo('a'), photo('b')];
  jest.mocked(listPhotos).mockImplementation(async () => [...stored]);
  let id = 0;
  jest.mocked(createPhotoRequestId).mockImplementation(() => `photo-request-${++id}`);
});

const show = () => render(<PhotoSection householdId="home" target={target} signal={0} />);

test('ITM003_Photos: photos open large, and one from the album is uploaded and listed', async () => {
  await show();
  expect(await screen.findByText('2/5장 · 같은 가족 구성원만 볼 수 있어요.')).toBeTruthy();
  expect(listPhotos).toHaveBeenCalledWith('home', target);
  await fireEvent.press(screen.getByRole('button', { name: '사진 2 크게 보기' }));
  expect(screen.getByLabelText('사진 2')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '크게 보기 닫기' }));
  expect(screen.queryByLabelText('사진 2')).toBeNull();

  jest.mocked(pickPhoto).mockResolvedValue({ kind: 'picked', photo: picked });
  jest.mocked(uploadPhoto).mockImplementation(async () => {
    stored.push(photo('c'));
    return { household_id: 'home', photo_id: 'c', object_name: 'home/c.jpg' };
  });
  await fireEvent.press(screen.getByRole('button', { name: '앨범에서 사진 추가' }));
  expect(await screen.findByText('사진을 추가했어요.')).toBeTruthy();
  expect(pickPhoto).toHaveBeenCalledWith('library');
  expect(uploadPhoto).toHaveBeenCalledWith({ householdId: 'home', target, photo: picked });
  expect(await screen.findByText('3/5장 · 같은 가족 구성원만 볼 수 있어요.')).toBeTruthy();
});

test('a canceled pick changes nothing; a refused camera explains the album alternative; failures are shown', async () => {
  stored = [];
  await show();
  expect(await screen.findByText('아직 사진이 없어요. 사진은 꼭 넣지 않아도 돼요.')).toBeTruthy();
  jest.mocked(pickPhoto).mockResolvedValueOnce({ kind: 'canceled' });
  await fireEvent.press(screen.getByRole('button', { name: '촬영해서 사진 추가' }));
  await waitFor(() => expect(pickPhoto).toHaveBeenCalledWith('camera'));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(listPhotos).toHaveBeenCalledTimes(1);

  jest.mocked(pickPhoto).mockResolvedValueOnce({ kind: 'denied' });
  await fireEvent.press(screen.getByRole('button', { name: '촬영해서 사진 추가' }));
  expect(await screen.findByText('카메라 권한이 없어 촬영할 수 없어요. 기기 설정에서 카메라 권한을 허용하거나 앨범에서 골라 주세요.')).toBeTruthy();
  expect(uploadPhoto).not.toHaveBeenCalled();

  // Another member filled the last slot meanwhile: the refusal is explained and the list re-read.
  jest.mocked(pickPhoto).mockResolvedValue({ kind: 'picked', photo: picked });
  jest.mocked(uploadPhoto).mockRejectedValueOnce({ code: '22023', message: 'PHOTO_LIMIT' });
  await fireEvent.press(screen.getByRole('button', { name: '앨범에서 사진 추가' }));
  expect(await screen.findByText('사진은 5장까지 올릴 수 있어요. 다른 사진을 삭제한 뒤 추가해 주세요.')).toBeTruthy();
  await waitFor(() => expect(listPhotos).toHaveBeenCalledTimes(2));
  jest.mocked(pickPhoto).mockRejectedValueOnce(new Error('picker crashed'));
  await fireEvent.press(screen.getByRole('button', { name: '앨범에서 사진 추가' }));
  expect(await screen.findByText('사진 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.')).toBeTruthy();
});

test('five photos fill the slots; a photo without a link shows that it could not be loaded', async () => {
  stored = [photo('a'), photo('b', null), photo('c'), photo('d'), photo('e')];
  await show();
  expect(await screen.findByText('사진은 5장까지 올릴 수 있어요. 다른 사진을 삭제하면 추가할 수 있어요.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '앨범에서 사진 추가' })).toBeNull();
  expect(screen.queryByRole('button', { name: '촬영해서 사진 추가' })).toBeNull();
  expect(screen.getByText('불러오지 못함')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '사진 2 크게 보기' }));
  expect(screen.getByText('사진을 불러오지 못했어요. 화면을 다시 열거나 잠시 후 다시 시도해 주세요.')).toBeTruthy();
});

test('a photo is deleted only after confirmation, and a retry reuses its request', async () => {
  await show();
  await fireEvent.press(await screen.findByRole('button', { name: '사진 1 크게 보기' }));
  await fireEvent.press(screen.getByRole('button', { name: '사진 1 삭제' }));
  expect(screen.getByText('사진 1을(를) 삭제할까요? 삭제한 사진은 되돌릴 수 없어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '사진 삭제 취소' }));
  expect(deletePhoto).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByRole('button', { name: '사진 1 삭제' }));
  jest.mocked(deletePhoto).mockRejectedValueOnce(new TypeError('Network request failed'));
  await fireEvent.press(screen.getByRole('button', { name: '사진 삭제 확정' }));
  expect(await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeTruthy();
  jest.mocked(deletePhoto).mockImplementationOnce(async () => {
    stored = stored.filter((entry) => entry.id !== 'a');
    return { household_id: 'home', photo_id: 'a', object_name: 'home/a.jpg', deleted: true };
  });
  await fireEvent.press(await screen.findByRole('button', { name: '사진 삭제 확정' }));
  expect(await screen.findByText('사진을 삭제했어요.')).toBeTruthy();
  expect(jest.mocked(deletePhoto).mock.calls).toEqual([
    [{ householdId: 'home', photoId: 'a' }, 'photo-request-1'], [{ householdId: 'home', photoId: 'a' }, 'photo-request-1'],
  ]);
  expect(await screen.findByText('1/5장 · 같은 가족 구성원만 볼 수 있어요.')).toBeTruthy();
  expect(screen.queryByText('사진 삭제 확정')).toBeNull();
});

test('photo load failures, including a server without photos yet, can be retried', async () => {
  jest.mocked(listPhotos).mockRejectedValueOnce({ code: 'PGRST202', message: 'missing' });
  await show();
  expect(await screen.findByText('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '앨범에서 사진 추가' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '사진 다시 불러오기' }));
  expect(await screen.findByText('2/5장 · 같은 가족 구성원만 볼 수 있어요.')).toBeTruthy();
});
