// S21-P: the open-source notices generator, and that the checked-in notices still match what npm installs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  authorName, buildNotices, bundleDirs, copyrightToken, fillMissingLicenses, formatNotices, headerCopyright, licenseFileNames,
  licenseOf, noticesPath, packageDirOf, permissiveLicense, permissiveLicenses, projectUrl, repositoryUrl, splitCopyright, standardMit,
  vendorDirOf, webCssTools,
} from './open-source-notices.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const mitBody = 'Permission is hereby granted, free of charge, to any person obtaining a copy\nof this software.';

test('a bundled file names the package folder it came from, nested and scoped folders included', () => {
  assert.equal(packageDirOf('/node_modules/react-native/Libraries/Text/Text.js'), 'node_modules/react-native');
  assert.equal(packageDirOf('/node_modules/@supabase/auth-js/dist/module/index.js'), 'node_modules/@supabase/auth-js');
  assert.equal(packageDirOf('node_modules\\react-native-web\\node_modules\\memoize-one\\dist\\index.js'),
    'node_modules/react-native-web/node_modules/memoize-one');
  assert.equal(packageDirOf('/node_modules/@rn-primitives/switch/node_modules/@radix-ui/react-switch/dist/index.js'),
    'node_modules/@rn-primitives/switch/node_modules/@radix-ui/react-switch');
  assert.equal(packageDirOf('/src/features/legal/OpenSourceViews.tsx'), null);
  assert.equal(packageDirOf('/node_modules/@scope'), null);
  assert.equal(vendorDirOf('/node_modules/expo-router/vendor/react-helmet-async/lib/index.js'), 'node_modules/expo-router/vendor/react-helmet-async');
  assert.equal(vendorDirOf('/node_modules/react-native-web/dist/vendor/react-native/Animated/Animated.js'),
    'node_modules/react-native-web/dist/vendor/react-native');
  assert.equal(vendorDirOf('/node_modules/react/index.js'), null);
});

test('index source maps made of sections are read through, and app code is left out', () => {
  const map = { sections: [
    { map: { sources: ['/node_modules/react/index.js', '/app/_layout.tsx', null] } },
    { map: { sections: [{ map: { sources: ['/node_modules/expo-router/vendor/react-helmet-async/lib/index.js'] } }] } },
  ] };
  const found = bundleDirs(map);
  assert.deepEqual([...found.packages].sort(), ['node_modules/expo-router', 'node_modules/react']);
  assert.deepEqual([...found.vendored], ['node_modules/expo-router/vendor/react-helmet-async']);
});

test('copyright lines near the top come out so one text serves every package under the same license', () => {
  const one = splitCopyright(`MIT License\r\n\r\nCopyright (c) 2020 Expo\r\n\r\n${mitBody}\r\n`);
  assert.deepEqual(one.copyright, ['Copyright (c) 2020 Expo']);
  assert.equal(one.body, `MIT License\n\n${copyrightToken}\n\n${mitBody}`);
  const two = splitCopyright(`Copyright (c) 2014 A\n\nCopyright (c) 2018 B\n\n${mitBody}`);
  assert.deepEqual(two.copyright, ['Copyright (c) 2014 A', 'Copyright (c) 2018 B']);
  assert.equal(two.body, `${copyrightToken}\n\n${mitBody}`);
  // A body sentence that starts with the word is not a holder, and stays in the text.
  const bsd = `Copyright (c) 2015 C\n\nRedistributions of source code must retain the above\ncopyright notice, this list of conditions.`;
  assert.deepEqual(splitCopyright(bsd).copyright, ['Copyright (c) 2015 C']);
  assert.match(splitCopyright(bsd).body, /\ncopyright notice, this list/);
  // Holders spread through the file (several licenses in one) keep the whole text as it is.
  const spread = `Copyright (c) 1 D\n\n${mitBody}\n\nCopyright (c) 2 E\n\n${mitBody}`;
  assert.deepEqual(splitCopyright(spread), { copyright: [], body: spread });
  const late = `Line one\nLine two\nLine three\nLine four\nCopyright (c) F\n${mitBody}`;
  assert.deepEqual(splitCopyright(late).copyright, []);
});

test('license, copying and notice files are read, licenses first; code files with such names are not', () => {
  assert.deepEqual(licenseFileNames(['README.md', 'NOTICE', 'LICENSE_FONT', 'license.js', 'LICENSE', 'COPYING', 'package.json', 'LICENSE.md']),
    ['LICENSE', 'LICENSE.md', 'LICENSE_FONT', 'COPYING', 'NOTICE']);
});

test('package.json fields become a license name, a project address and an author without contact details', () => {
  assert.equal(licenseOf({ license: 'MIT AND OFL-1.1' }), 'MIT AND OFL-1.1');
  assert.equal(licenseOf({ license: { type: 'ISC' } }), 'ISC');
  assert.equal(licenseOf({ licenses: [{ type: 'MIT' }, { type: 'Apache-2.0' }] }), 'MIT OR Apache-2.0');
  assert.equal(licenseOf({}), 'UNKNOWN');
  assert.equal(repositoryUrl({ repository: { url: 'git+https://github.com/react/react-native.git', directory: 'packages/x' } }), 'https://github.com/react/react-native');
  assert.equal(repositoryUrl({ repository: 'git+ssh://git@github.com/react-navigation/standard-navigation.git' }), 'https://github.com/react-navigation/standard-navigation');
  assert.equal(repositoryUrl({ repository: 'http://github.com/staylor/react-helmet-async' }), 'https://github.com/staylor/react-helmet-async');
  assert.equal(repositoryUrl({ repository: 'jaulz/badgin' }), 'https://github.com/jaulz/badgin');
  assert.equal(repositoryUrl({ repository: 'git@github.com:a/b.git' }), 'https://github.com/a/b');
  assert.equal(projectUrl({ homepage: 'https://example.com/docs#readme' }), 'https://example.com/docs');
  assert.equal(projectUrl({ homepage: 'http://insecure.example' }), undefined);
  assert.equal(authorName('Satyajit Sahoo <someone@example.com> (https://example.com)'), 'Satyajit Sahoo');
  assert.equal(authorName({ name: '650 Industries, Inc.', email: 'x@example.com' }), '650 Industries, Inc.');
  assert.equal(authorName(undefined), undefined);
  assert.equal(headerCopyright(['"use strict";\nmodule.exports = 1;', '/**\n * Copyright (c) Meta Platforms, Inc. and affiliates.\n *\n * MIT\n */\n']),
    'Copyright (c) Meta Platforms, Inc. and affiliates.');
  assert.equal(headerCopyright(['// Copyright (c) not a block comment\n']), undefined);
});

test('a package without a license file gets its sibling\'s, else the standard MIT text with a real holder, else stops', () => {
  const file = (holder) => [{ name: 'LICENSE', text: `MIT License\n\nCopyright (c) ${holder}\n\n${mitBody}` }];
  const repo = 'https://github.com/expo/expo';
  const entries = [
    // Sorts before expo, so only the preference for the package named like the repository picks expo.
    { name: '@expo/asset-kit', version: '1', license: 'MIT', repo, files: file('Asset folks') },
    { name: 'expo', version: '1', license: 'MIT', repo: 'https://github.com/Expo/expo', files: file('650 Industries') },
    { name: 'expo-router', version: '1', license: 'MIT', repo, files: [] },
    { name: 'badgin', version: '1', license: 'MIT', repo: 'https://github.com/jaulz/badgin', author: 'Julian Hundeloh', files: [] },
    { name: 'metro-runtime', version: '1', license: 'MIT', repo: 'https://github.com/react/metro', files: [] },
  ];
  const filled = fillMissingLicenses(entries, (entry) => (entry.name === 'metro-runtime' ? 'Copyright (c) Meta Platforms, Inc. and affiliates.' : undefined));
  assert.equal(filled[2].licenseFrom, 'expo');
  assert.equal(filled[2].files, entries[1].files);
  assert.equal(filled[3].standardText, true);
  assert.equal(filled[3].files[0].text, standardMit.replace(copyrightToken, 'Copyright (c) Julian Hundeloh'));
  assert.match(filled[4].files[0].text, /^MIT License\n\nCopyright \(c\) Meta Platforms, Inc\. and affiliates\.\n\nPermission is hereby granted/);
  assert.throws(() => fillMissingLicenses([{ name: 'x', version: '1', license: 'MIT', files: [] }]), /names no copyright holder/);
  assert.throws(() => fillMissingLicenses([{ name: 'y', version: '1', license: 'Apache-2.0', author: 'Y', files: [] }]), /look at it by hand/);
});

test('identical license texts are kept once, packages are sorted, and the same name and version is listed once', () => {
  const notices = buildNotices([
    { name: 'b', version: '10.0.0', license: 'MIT', files: [{ text: `MIT License\n\nCopyright (c) B\n\n${mitBody}` }] },
    { name: 'b', version: '9.1.0', license: 'MIT', url: 'https://example.com/b', files: [{ text: `MIT License\n\nCopyright (c) B9\n\n${mitBody.replace(' ', '  ')}` }] },
    { name: 'a', version: '1.0.0', license: 'MIT', licenseFrom: 'c', standardText: false, files: [{ text: 'Whole text, no holder.' }] },
    { name: 'a', version: '1.0.0', license: 'MIT', files: [{ text: 'Whole text, no holder.' }] },
    { name: 'h', version: '2.0.4', license: 'Apache-2.0', vendoredIn: 'expo-router', files: [{ text: 'Apache License' }] },
  ]);
  assert.deepEqual(notices.packages.map((entry) => `${entry.name}@${entry.version}`), ['a@1.0.0', 'b@9.1.0', 'b@10.0.0', 'h@2.0.4']);
  assert.equal(notices.texts.length, 3);
  assert.deepEqual(notices.packages[1], { name: 'b', version: '9.1.0', license: 'MIT', url: 'https://example.com/b', files: [{ copyright: ['Copyright (c) B9'], text: 1 }] });
  assert.equal(notices.packages[2].files[0].text, 1);
  assert.deepEqual(notices.packages[3].vendoredIn, 'expo-router');
  assert.deepEqual(JSON.parse(formatNotices(notices)), notices);
});

test('S21-Q a license expression passes only when permissive licenses alone can meet it', () => {
  for (const expression of ['MIT', 'mit', 'MIT AND OFL-1.1', '(MIT OR GPL-3.0-only)', '(BSD-3-Clause OR GPL-2.0)', 'Apache-2.0+',
    '(MIT AND (Apache-2.0 OR LGPL-2.1-only))', 'GPL-3.0-only OR ISC']) {
    assert.equal(permissiveLicense(expression), true, expression);
  }
  for (const expression of ['GPL-3.0-only', 'LGPL-2.1-or-later', 'AGPL-3.0', 'MPL-2.0', 'CC-BY-4.0', 'MIT AND GPL-2.0', 'GPL-2.0 AND MIT',
    '(MIT OR Apache-2.0) AND MPL-2.0', 'Apache-2.0 WITH LLVM-exception', 'UNKNOWN', 'SEE LICENSE IN LICENSE.txt', '', undefined, '(MIT',
    'MIT)', 'MIT OR', 'AND MIT', 'MIT WITH', 'MIT MIT']) {
    assert.equal(permissiveLicense(expression), false, String(expression));
  }
  assert.equal(permissiveLicense('MPL-2.0', [...permissiveLicenses, 'MPL-2.0']), true);
  assert.ok(!permissiveLicenses.some((id) => /GPL|MPL|EPL|CDDL|SSPL|EUPL|CC-BY/i.test(id)));
});

// The checked-in file: run `npm run notices` after changing dependencies.
const notices = JSON.parse(readFileSync(noticesPath, 'utf8'));
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')).packages;
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

test('the notices file is in the generator\'s own format and every text is used', () => {
  // Git may check the file out with CRLF line ends (core.autocrlf); the generator writes LF.
  assert.equal(readFileSync(noticesPath, 'utf8').replace(/\r\n/g, '\n'), formatNotices(notices));
  const used = new Set(notices.packages.flatMap((entry) => entry.files.map((file) => file.text)));
  assert.deepEqual([...used].sort((a, b) => a - b), notices.texts.map((_, at) => at));
  for (const entry of notices.packages) {
    assert.ok(entry.files.length, `${entry.name} has a license text`);
    for (const file of entry.files) assert.equal(notices.texts[file.text].includes(copyrightToken), !!file.copyright, entry.name);
  }
});

test('every listed package is a version npm installs, and every dependency the app names is listed at its version', () => {
  const installed = new Set(Object.entries(lock).filter(([path]) => path).map(([path, entry]) => `${path.slice(path.lastIndexOf('node_modules/') + 13)}@${entry.version}`));
  const stale = notices.packages.filter((entry) => !entry.vendoredIn && !installed.has(`${entry.name}@${entry.version}`));
  assert.deepEqual(stale.map((entry) => `${entry.name}@${entry.version}`), [], 'run npm run notices');
  const listed = new Set(notices.packages.map((entry) => `${entry.name}@${entry.version}`));
  const missing = Object.keys(manifest.dependencies).map((name) => `${name}@${lock[`node_modules/${name}`].version}`).filter((key) => !listed.has(key));
  assert.deepEqual(missing, [], 'run npm run notices');
  for (const name of webCssTools) assert.ok(notices.packages.some((entry) => entry.name === name), name);
});

test('S21-Q every package the app ships is under a permissive license; anything else needs a decision first', () => {
  const others = notices.packages.filter((entry) => !permissiveLicense(entry.license)).map((entry) => `${entry.name}@${entry.version} (${entry.license})`);
  assert.deepEqual(others, [], 'not permissive: decide before it ships (docs/DECISIONS.md, S21-Q)');
});
