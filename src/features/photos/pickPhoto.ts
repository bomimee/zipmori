import * as ImagePicker from 'expo-image-picker';
import type { PickedPhoto } from './photos';

export type PhotoSource = 'library' | 'camera';
export type PickResult = { kind: 'picked'; photo: PickedPhoto } | { kind: 'canceled' } | { kind: 'denied' };

const options: ImagePicker.ImagePickerOptions = {
  mediaTypes: ['images'],
  allowsMultipleSelection: false,
  exif: false,
  // Re-encoded JPEG keeps most phone photos well under the 10 MB limit.
  quality: 0.8,
  // iOS: JPEG instead of HEIC, which the bucket does not accept.
  preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
};

/** One image from the album (system picker, no permission needed) or the camera (asks first). */
export async function pickPhoto(source: PhotoSource): Promise<PickResult> {
  if (source === 'camera') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return { kind: 'denied' };
  }
  const result = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  const asset = result.canceled ? undefined : result.assets[0];
  if (!asset) return { kind: 'canceled' };
  return { kind: 'picked', photo: { uri: asset.uri, mimeType: asset.mimeType, fileSize: asset.fileSize, fileName: asset.fileName } };
}
