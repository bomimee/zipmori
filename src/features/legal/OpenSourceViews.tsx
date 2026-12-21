import type { ReactNode } from 'react';
import { Stack } from 'expo-router';
import { stackHeaderOptions } from '@/features/household/HouseholdStackRoute';
import { Body, Card, ListRow, Screen } from '@/shared/ui/components';
import { findNotice, licenseFileText, noticeKey, noticeOrigin, openSourceNotices, readableLicense, type OpenSourceNotices } from './openSourceNotices';

/** S21-P: the notices sit above the settings with a back header. They need no account: nothing here is personal. */
export function OpenSourceStackRoute({ title, children }: { title: string; children: ReactNode }) {
  return <>
    <Stack.Screen options={stackHeaderOptions} />
    <Screen title={title} belowHeader>{children}</Screen>
  </>;
}

/** The open-source software the app ships, one row per package; a row opens its copyright and license text. */
export function OpenSourceListView({ notices = openSourceNotices, onOpen }: { notices?: OpenSourceNotices; onOpen: (id: string) => void }) {
  return <>
    <Body>{`집모리는 아래 오픈소스 소프트웨어 ${notices.packages.length}개로 만들었어요. 항목을 누르면 저작권 표시와 라이선스 전문을 볼 수 있어요.`}</Body>
    {notices.packages.map((entry) => <ListRow key={noticeKey(entry)} title={entry.name} detail={`${entry.version} · ${entry.license}`}
      onPress={() => onOpen(noticeKey(entry))} />)}
  </>;
}

/** One package: its version, license and project, then each license file as the package gives it, rewrapped to read. */
export function OpenSourceDetailView({ notices = openSourceNotices, id }: { notices?: OpenSourceNotices; id: string | undefined }) {
  const entry = findNotice(notices, id);
  if (!entry) return <Body>이 오픈소스 항목을 찾을 수 없어요. 목록에서 다시 골라 주세요.</Body>;
  const origin = noticeOrigin(entry);
  return <>
    <Card>
      <Body>{`버전: ${entry.version}`}</Body>
      <Body>{`라이선스: ${entry.license}`}</Body>
      {!!entry.url && <Body>{`프로젝트: ${entry.url}`}</Body>}
      {!!origin && <Body>{origin}</Body>}
    </Card>
    {entry.files.map((file, at) => <Card key={at}><Body>{readableLicense(licenseFileText(notices, file))}</Body></Card>)}
  </>;
}

/** The title for a package's screen: its name, or the list's title when the link names no package. */
export const openSourceTitle = (id: string | undefined, notices: OpenSourceNotices = openSourceNotices) => findNotice(notices, id)?.name ?? '오픈소스 라이선스';
