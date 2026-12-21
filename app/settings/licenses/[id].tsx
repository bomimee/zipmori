import { useLocalSearchParams } from 'expo-router';
import { OpenSourceDetailView, OpenSourceStackRoute, openSourceTitle } from '@/features/legal/OpenSourceViews';

// S21-P: one package's copyright lines and license text; `id` is `name@version`.
export default function OpenSourceDetailRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <OpenSourceStackRoute title={openSourceTitle(id)}><OpenSourceDetailView id={id} /></OpenSourceStackRoute>;
}
