import {
  findNotice, licenseFileText, noticeKey, noticeOrigin, openSourceNotices, readableLicense, type OpenSourceNotices, type OpenSourcePackage,
} from '../openSourceNotices';

const names = new Set(openSourceNotices.packages.map((entry) => entry.name));
const shown = (name: string) => openSourceNotices.packages.find((entry) => entry.name === name)!;

test('S21-P the notices list what ships: bundled code, native-only modules and the web CSS tools, not the build tools', () => {
  for (const name of ['react', 'react-native', 'react-native-web', 'expo', 'expo-router', '@supabase/supabase-js', 'lucide-react-native',
    'react-native-gesture-handler', 'expo-system-ui', 'tailwindcss', 'tailwindcss-animate', 'react-helmet-async']) {
    expect([name, names.has(name)]).toEqual([name, true]);
  }
  for (const name of ['metro', '@babel/core', 'typescript', 'jest', 'eslint', 'lightningcss', 'caniuse-lite', '@electric-sql/pglite']) {
    expect([name, names.has(name)]).toEqual([name, false]);
  }
  expect(new Set(openSourceNotices.packages.map(noticeKey)).size).toBe(openSourceNotices.packages.length);
});

test('S21-P a license reads as the package gives it, copyright lines back in place', () => {
  expect(licenseFileText(openSourceNotices, shown('react-native').files[0]))
    .toMatch(/^MIT License\n\nCopyright \(c\) Meta Platforms, Inc\. and affiliates\.\n\nPermission is hereby granted/);
  // The title font (S21-A): the package's MIT license and the font's own SIL Open Font License.
  const font = shown('@expo-google-fonts/gowun-batang').files.map((file) => licenseFileText(openSourceNotices, file));
  expect(font[0]).toMatch(/^MIT License\n\nCopyright \(c\) 2020 Expo\n/);
  expect(font[1]).toMatch(/^Copyright 2021 The Gowun Batang Project Authors/);
  expect(font[1]).toContain('SIL OPEN FONT LICENSE Version 1.1');
  for (const entry of openSourceNotices.packages) {
    for (const file of entry.files) expect([entry.name, licenseFileText(openSourceNotices, file).includes('{{copyright}}')]).toEqual([entry.name, false]);
  }
});

test('S21-P packages without their own license file say where the text comes from', () => {
  expect(noticeOrigin(shown('expo-router'))).toBe('패키지에 라이선스 파일이 없어 같은 저장소의 expo 라이선스를 보여 줘요.');
  expect(noticeOrigin(shown('badgin'))).toBe('패키지에 라이선스 파일이 없어 MIT 라이선스 표준 문구에 저작권자를 넣어 보여 줘요.');
  expect(licenseFileText(openSourceNotices, shown('badgin').files[0])).toMatch(/^MIT License\n\nCopyright \(c\) Julian Hundeloh\n/);
  expect(noticeOrigin(shown('react-helmet-async'))).toBe('expo-router에 들어 있는 코드예요.');
  expect(noticeOrigin(shown('react'))).toBeNull();
});

test('S21-P license files wrapped by hand read as paragraphs, lists, rules and holders keeping their own lines', () => {
  const text = [
    '   Apache License',
    '',
    'Copyright (c) 2014-present, a long list of contributors to the project',
    'Copyright (c) 2020 B',
    '',
    'Permission is hereby granted, free of charge, to any person obtaining a copy',
    '      of this software and associated documentation files (the "Software"), to deal',
    'in the Software.',
    '',
    '',
    '',
    '1. Redistributions of source code must retain the above copyright notice and',
    'this list of conditions.',
    '(b) You must give any other recipients of the Work or Derivative Works a copy',
    '-----------------------------------------------------------',
    'SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007',
    '-----------------------------------------------------------',
    'Short line',
    'stays apart.',
  ].join('\n');
  expect(readableLicense(text).split('\n')).toEqual([
    'Apache License',
    '',
    'Copyright (c) 2014-present, a long list of contributors to the project',
    'Copyright (c) 2020 B',
    '',
    'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software.',
    '',
    '1. Redistributions of source code must retain the above copyright notice and this list of conditions.',
    '(b) You must give any other recipients of the Work or Derivative Works a copy',
    '------------------------',
    'SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007',
    '------------------------',
    'Short line',
    'stays apart.',
  ]);
  // Every real text keeps its words in order; only separator lines get shorter.
  const words = (value: string) => value.split(/\s+/).filter((word) => word && !/^[-=_*~#]+$/.test(word));
  for (const text of openSourceNotices.texts) expect(words(readableLicense(text))).toEqual(words(text));
});

test('S21-P lookups and copyright lines are taken literally', () => {
  const entry: OpenSourcePackage = { name: '@scope/a', version: '1.0.0', license: 'MIT', files: [{ copyright: ['Copyright (c) $& and $1 Ltd.', 'Copyright (c) B'], text: 0 }] };
  const notices: OpenSourceNotices = { packages: [entry], texts: ['MIT License\n\n{{copyright}}\n\nPermission.'] };
  expect(licenseFileText(notices, entry.files[0])).toBe('MIT License\n\nCopyright (c) $& and $1 Ltd.\nCopyright (c) B\n\nPermission.');
  expect(findNotice(notices, '@scope/a@1.0.0')).toBe(entry);
  expect(findNotice(notices, '@scope/a@2.0.0')).toBeNull();
  expect(findNotice(notices, undefined)).toBeNull();
});
