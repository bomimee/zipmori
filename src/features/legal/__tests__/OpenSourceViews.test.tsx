import type { ReactElement } from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { OpenSourceNotices } from '../openSourceNotices';
import { OpenSourceDetailView, OpenSourceListView, openSourceTitle } from '../OpenSourceViews';

jest.setTimeout(30_000);

const notices: OpenSourceNotices = {
  packages: [
    { name: '@scope/kit', version: '2.1.0', license: 'MIT', url: 'https://github.com/scope/kit', files: [{ copyright: ['Copyright (c) 2024 Kit'], text: 0 }] },
    { name: 'helper', version: '1.0.0', license: 'Apache-2.0', vendoredIn: '@scope/kit', files: [{ text: 1 }, { text: 2 }] },
  ],
  texts: ['MIT License\n\n{{copyright}}\n\nPermission is granted.', 'Apache License\nVersion 2.0', 'NOTICE: helper includes parts of other work.'],
};
const show = (element: ReactElement) => render(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } }}>{element}</SafeAreaProvider>);

test('S21-P the list counts the packages and opens one by name and version', async () => {
  const onOpen = jest.fn();
  await show(<OpenSourceListView notices={notices} onOpen={onOpen} />);
  expect(screen.getByText('집모리는 아래 오픈소스 소프트웨어 2개로 만들었어요. 항목을 누르면 저작권 표시와 라이선스 전문을 볼 수 있어요.')).toBeTruthy();
  expect(screen.getAllByRole('button').map((row) => row.props.accessibilityLabel)).toEqual(['@scope/kit, 2.1.0 · MIT', 'helper, 1.0.0 · Apache-2.0']);
  await fireEvent.press(screen.getByRole('button', { name: 'helper, 1.0.0 · Apache-2.0' }));
  expect(onOpen).toHaveBeenCalledWith('helper@1.0.0');
});

test('S21-P a package shows its version, license, project and full texts, copyright lines in place', async () => {
  await show(<OpenSourceDetailView notices={notices} id="@scope/kit@2.1.0" />);
  expect(screen.getByText('버전: 2.1.0')).toBeTruthy();
  expect(screen.getByText('라이선스: MIT')).toBeTruthy();
  expect(screen.getByText('프로젝트: https://github.com/scope/kit')).toBeTruthy();
  expect(screen.getByText('MIT License\n\nCopyright (c) 2024 Kit\n\nPermission is granted.')).toBeTruthy();
  expect(openSourceTitle('@scope/kit@2.1.0', notices)).toBe('@scope/kit');
});

test('S21-P vendored code says where it lives and shows every file, license then notice', async () => {
  await show(<OpenSourceDetailView notices={notices} id="helper@1.0.0" />);
  expect(screen.getByText('@scope/kit에 들어 있는 코드예요.')).toBeTruthy();
  expect(screen.queryByText(/^프로젝트:/)).toBeNull();
  expect(screen.getByText('Apache License\nVersion 2.0')).toBeTruthy();
  expect(screen.getByText('NOTICE: helper includes parts of other work.')).toBeTruthy();
});

test('S21-P a link to a package that is not listed says so', async () => {
  await show(<OpenSourceDetailView notices={notices} id="gone@0.0.1" />);
  expect(screen.getByText('이 오픈소스 항목을 찾을 수 없어요. 목록에서 다시 골라 주세요.')).toBeTruthy();
  expect(openSourceTitle('gone@0.0.1', notices)).toBe('오픈소스 라이선스');
  expect(openSourceTitle(undefined, notices)).toBe('오픈소스 라이선스');
});
