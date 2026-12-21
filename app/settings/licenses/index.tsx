import { useRouter } from 'expo-router';
import { OpenSourceListView, OpenSourceStackRoute } from '@/features/legal/OpenSourceViews';

// S21-P: 계정 설정 → 오픈소스 라이선스. A row opens the package's license text.
export default function OpenSourceListRoute() {
  const router = useRouter();
  return <OpenSourceStackRoute title="오픈소스 라이선스">
    <OpenSourceListView onOpen={(id) => router.push({ pathname: '/settings/licenses/[id]', params: { id } })} />
  </OpenSourceStackRoute>;
}
