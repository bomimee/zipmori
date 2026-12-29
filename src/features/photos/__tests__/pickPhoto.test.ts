import * as ImagePicker from 'expo-image-picker';
import { pickPhoto } from '../pickPhoto';

jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(), launchCameraAsync: jest.fn(), launchImageLibraryAsync: jest.fn(),
  UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' },
}));

const asset = { uri: 'file:///a.jpg', mimeType: 'image/jpeg', fileSize: 1024, fileName: 'a.jpg', width: 3060, height: 4080, base64: null, exif: null };
const picked = { kind: 'picked', photo: { uri: 'file:///a.jpg', mimeType: 'image/jpeg', fileSize: 1024, fileName: 'a.jpg', width: 3060, height: 4080 } };
beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(ImagePicker.requestCameraPermissionsAsync).mockResolvedValue({ granted: true } as never);
  for (const launch of [ImagePicker.launchCameraAsync, ImagePicker.launchImageLibraryAsync]) jest.mocked(launch).mockResolvedValue({ canceled: false, assets: [asset] } as never);
});

test('a photo comes from the camera or the album, as large as it is, compressed as asked', async () => {
  await expect(pickPhoto('library')).resolves.toEqual(picked);
  await expect(pickPhoto('library', { quality: 0.6 })).resolves.toEqual(picked);
  expect(jest.mocked(ImagePicker.launchImageLibraryAsync).mock.calls.map(([options]) => options)).toEqual([
    { mediaTypes: ['images'], allowsMultipleSelection: false, exif: false, quality: 0.8, preferredAssetRepresentationMode: 'compatible' },
    { mediaTypes: ['images'], allowsMultipleSelection: false, exif: false, quality: 0.6, preferredAssetRepresentationMode: 'compatible' },
  ]);
  // The album asks for nothing; the camera does.
  expect(ImagePicker.requestCameraPermissionsAsync).not.toHaveBeenCalled();
  await expect(pickPhoto('camera', { quality: 0.6 })).resolves.toEqual(picked);
  await pickPhoto('camera');
  expect(jest.mocked(ImagePicker.launchCameraAsync).mock.calls.map(([options]) => [options?.quality, options?.exif])).toEqual([[0.6, false], [0.8, false]]);
});

test('no photo is chosen without a right to the camera, or when the person goes back', async () => {
  jest.mocked(ImagePicker.requestCameraPermissionsAsync).mockResolvedValueOnce({ granted: false } as never);
  await expect(pickPhoto('camera')).resolves.toEqual({ kind: 'denied' });
  expect(ImagePicker.launchCameraAsync).not.toHaveBeenCalled();
  jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValueOnce({ canceled: true, assets: null } as never);
  await expect(pickPhoto('library')).resolves.toEqual({ kind: 'canceled' });
});
