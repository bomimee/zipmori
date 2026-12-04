import { Redirect } from 'expo-router';
import { UIPreviewScreen } from '../src/features/development/UIPreviewScreen';
export default function UIPreview() {
  if (!__DEV__) return <Redirect href="/" />;
  return <UIPreviewScreen />;
}
