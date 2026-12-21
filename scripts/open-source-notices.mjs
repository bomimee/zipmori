// Writes the open-source notices the app shows (설정 → 오픈소스 라이선스) for the packages it ships.
// usage: node scripts/open-source-notices.mjs [--from <export dir>]
// What ships is read from the build, not from package.json: the npm packages whose files are in the exported JS
// bundles (their source maps, for Android, iOS and web), the native modules autolinking links on Android and iOS,
// and the Tailwind tools that write the web CSS. Without --from it runs `expo export` with source maps in a
// throwaway folder first (about three minutes). Native libraries that CocoaPods and Gradle add (for example the ones
// React Native itself builds on) are not npm packages and are not listed here: see docs/DECISIONS.md, S21-P.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const noticesPath = join(root, 'src', 'features', 'legal', 'openSourceNotices.json');
/** Where a license's copyright lines were, in a text shared by packages whose licenses differ only in those lines. */
export const copyrightToken = '{{copyright}}';
// The web export's CSS is written by Tailwind; tailwindcss-animate adds its keyframes (`@keyframes enter`).
export const webCssTools = ['tailwindcss', 'tailwindcss-animate'];
// Code-point order, so every machine writes the same file whatever its locale.
const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
// Versions by their numbers (9.1.0 before 10.0.0), then as text.
const byVersion = (a, b) => {
  const [x, y] = [a, b].map((version) => version.split(/[.+-]/).map((part) => (/^\d+$/.test(part) ? Number(part) : part)));
  for (let at = 0; at < Math.max(x.length, y.length); at += 1) {
    if (x[at] === y[at]) continue;
    if (x[at] === undefined || y[at] === undefined) return x[at] === undefined ? -1 : 1;
    return typeof x[at] === 'number' && typeof y[at] === 'number' ? x[at] - y[at] : byCode(String(x[at]), String(y[at]));
  }
  return 0;
};

/** The package folder a bundled file came from, as a path from the project root, or null for app code. */
export function packageDirOf(source) {
  const path = String(source ?? '').replace(/\\/g, '/');
  const first = path.indexOf('node_modules/');
  if (first < 0) return null;
  const last = path.lastIndexOf('node_modules/');
  const [scope, name] = path.slice(last + 'node_modules/'.length).split('/');
  if (!scope || (scope.startsWith('@') && !name)) return null;
  return path.slice(first, last) + 'node_modules/' + (scope.startsWith('@') ? `${scope}/${name}` : scope);
}

/**
 * The folder of third-party code a package keeps inside itself under `vendor/` (expo-router's react-helmet-async), or
 * null. Such a folder is listed on its own only when it has its own license file.
 */
export function vendorDirOf(source) {
  const dir = packageDirOf(source);
  if (!dir) return null;
  const path = String(source).replace(/\\/g, '/');
  const inside = path.slice(path.indexOf(dir) + dir.length);
  const vendor = /^((?:\/[^/]+)*?\/vendor\/[^/]+)\//.exec(inside);
  return vendor ? dir + vendor[1] : null;
}

/** Every package folder and vendored folder a source map names. Hermes and web maps can be index maps. */
export function bundleDirs(map) {
  const sources = (value) => value?.sources ?? (value?.sections ?? []).flatMap((section) => sources(section.map));
  const names = sources(map).filter(Boolean);
  return { packages: new Set(names.map(packageDirOf).filter(Boolean)), vendored: new Set(names.map(vendorDirOf).filter(Boolean)) };
}

// A copyright line, not a body sentence that starts with the word ("copyright notice", "copyright holders").
const copyrightLine = /^\s*(copyright\b(?!\s+(notice|holders?|owners?|and\b|law))|\(c\)\s|©)/i;

/**
 * Takes a license file's copyright lines out so packages under the same license text share one copy. Only a single
 * block near the top is taken (blank lines may sit inside it); anything else keeps the whole text as it is.
 */
export function splitCopyright(text) {
  const lines = text.replace(/\r\n?/g, '\n').trim().split('\n');
  const hits = lines.flatMap((line, at) => (copyrightLine.test(line) ? [at] : []));
  if (!hits.length) return { copyright: [], body: lines.join('\n') };
  const [start, end] = [hits[0], hits.at(-1)];
  const nonEmptyBefore = lines.slice(0, start).filter((line) => line.trim()).length;
  const gapsAreBlank = lines.slice(start, end + 1).every((line, at) => hits.includes(start + at) || !line.trim());
  if (nonEmptyBefore > 3 || !gapsAreBlank) return { copyright: [], body: lines.join('\n') };
  return {
    copyright: hits.map((at) => lines[at].trim()),
    body: [...lines.slice(0, start), copyrightToken, ...lines.slice(end + 1)].join('\n'),
  };
}

/** License, copying and notice files at the top of a package, licenses first. */
export function licenseFileNames(names) {
  const rank = (name) => (/^licen[cs]e/i.test(name) ? 0 : /^copying/i.test(name) ? 1 : /^notice/i.test(name) ? 2 : -1);
  return names.filter((name) => rank(name) >= 0 && !/\.(js|ts|json|d\.ts|map)$/i.test(name))
    .sort((a, b) => rank(a) - rank(b) || byCode(a, b));
}

/**
 * S21-Q: licenses that ask a shipped app only for their notice (Apache-2.0 also for its NOTICE file), which the
 * open-source screen gives. Others, such as GPL, LGPL, AGPL or MPL, ask for more, for example the source code or
 * how to get it. A package under one of them needs a person to decide before it ships: see docs/DECISIONS.md, S21-Q.
 */
export const permissiveLicenses = ['0BSD', 'Apache-2.0', 'BlueOak-1.0.0', 'BSD-2-Clause', 'BSD-3-Clause', 'CC0-1.0', 'ISC', 'MIT',
  'OFL-1.1', 'Unlicense', 'Zlib'];

/**
 * Whether an SPDX expression can be met with the permissive licenses alone: OR needs one side, AND needs both.
 * Ids are matched without case, and a trailing `+` (this version or later) is dropped. A WITH exception, an unknown
 * id or an expression that does not parse ("SEE LICENSE IN …", UNKNOWN) is not met: a person looks at it.
 */
export function permissiveLicense(expression, allowed = permissiveLicenses) {
  const ids = new Set(allowed.map((id) => id.toLowerCase()));
  const tokens = String(expression ?? '').match(/\(|\)|[^\s()]+/g) ?? [];
  const word = (token, name) => typeof token === 'string' && token.toLowerCase() === name;
  let at = 0;
  const fail = () => { throw new Error(`not an SPDX expression: ${expression}`); };
  const primary = () => {
    const token = tokens[at++];
    if (token === '(') {
      const value = either();
      if (tokens[at++] !== ')') fail();
      return value;
    }
    if (!token || token === ')' || ['and', 'or', 'with'].some((name) => word(token, name))) fail();
    if (word(tokens[at], 'with')) {
      if (!tokens[at + 1] || tokens[at + 1] === '(' || tokens[at + 1] === ')') fail();
      at += 2;
      return false;
    }
    return ids.has(token.replace(/\+$/, '').toLowerCase());
  };
  const both = () => {
    let value = primary();
    while (word(tokens[at], 'and')) { at += 1; value = primary() && value; }
    return value;
  };
  const either = () => {
    let value = both();
    while (word(tokens[at], 'or')) { at += 1; value = both() || value; }
    return value;
  };
  try {
    const value = either();
    return at === tokens.length && value;
  } catch {
    return false;
  }
}

/** The package's SPDX expression, from the current `license` or the old `licenses` list. */
export function licenseOf(pkg) {
  if (typeof pkg.license === 'string') return pkg.license;
  if (pkg.license?.type) return pkg.license.type;
  const old = (pkg.licenses ?? []).map((entry) => entry?.type ?? entry).filter(Boolean);
  return old.length ? old.join(' OR ') : 'UNKNOWN';
}

/** The package's repository as an https address, without the folder inside it. */
export function repositoryUrl(pkg) {
  const raw = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
  if (!raw) return undefined;
  const short = /^(?:github:)?([\w.-]+\/[\w.-]+)$/.exec(raw);
  if (short) return `https://github.com/${short[1].replace(/\.git$/, '')}`;
  const url = raw.replace(/^git\+/, '').replace(/^(git|http):\/\//, 'https://').replace(/^ssh:\/\/git@/, 'https://')
    .replace(/^git@([^:]+):/, 'https://$1/').replace(/\.git$/, '');
  return /^https:\/\/\S+$/.test(url) ? url : undefined;
}

/** A web address for the project: its repository, else its https homepage. */
export function projectUrl(pkg) {
  const home = typeof pkg.homepage === 'string' && /^https:\/\/\S+$/.test(pkg.homepage) ? pkg.homepage.split('#')[0] : undefined;
  return repositoryUrl(pkg) ?? home;
}

/** The author's name, without an email or a web address. */
export function authorName(author) {
  const raw = typeof author === 'string' ? author : author?.name;
  return String(raw ?? '').replace(/<[^>]*>/g, '').replace(/\([^)]*\)/g, '').trim() || undefined;
}

/** The first copyright line in the header comment of a package's own JavaScript files. */
export function headerCopyright(sources) {
  for (const source of sources) {
    const comment = /^\s*(?:#![^\n]*\n\s*)?\/\*([\s\S]*?)\*\//.exec(source)?.[1];
    const line = comment && /^[\s*]*(Copyright\s+(?:\(c\)|©)\s*\S.*?)\s*$/im.exec(comment)?.[1];
    if (line) return line;
  }
  return undefined;
}

/** The MIT license text (SPDX), for a package that names MIT but ships no license file. */
export const standardMit = `MIT License

${copyrightToken}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

/**
 * Gives a package that ships no license file the one it is under. First choice: the files of a listed package from
 * the same repository (`licenseFrom`), preferring the one named like the repository (react-native, expo). Else, for
 * MIT only, the standard text with the author, or the copyright line of its own source header, as the holder
 * (`standardText`). Anything else stops the run, for a person to look at: no holder is made up.
 */
export function fillMissingLicenses(entries, headerOf = () => undefined) {
  const named = (entry) => Number(entry.name.toLowerCase() !== entry.repo?.split('/').pop()?.toLowerCase());
  return entries.map((entry) => {
    if (entry.files.length) return entry;
    const [sibling] = entries
      .filter((other) => other.files.length && entry.repo && other.repo?.toLowerCase() === entry.repo.toLowerCase())
      .sort((a, b) => named(a) - named(b) || byCode(a.name, b.name));
    if (sibling) return { ...entry, files: sibling.files, licenseFrom: sibling.name };
    const where = `${entry.name}@${entry.version} (${entry.license}) ships no license file`;
    if (entry.license !== 'MIT') throw new Error(`${where}: look at it by hand`);
    const holder = entry.author ? `Copyright (c) ${entry.author}` : headerOf(entry);
    if (!holder) throw new Error(`${where} and names no copyright holder`);
    return { ...entry, files: [{ name: 'LICENSE', text: standardMit.replace(copyrightToken, holder) }], standardText: true };
  });
}

/**
 * The notices file: packages by name and version, each with its license files as copyright lines plus an index
 * into `texts`, where identical license texts are kept once.
 */
export function buildNotices(entries) {
  const texts = [];
  const textAt = new Map();
  const keep = (body) => {
    const key = body.replace(/\s+/g, ' ').trim();
    if (!textAt.has(key)) textAt.set(key, texts.push(body) - 1);
    return textAt.get(key);
  };
  const byKey = new Map();
  for (const entry of entries) byKey.set(`${entry.name}@${entry.version}`, entry);
  const packages = [...byKey.values()]
    .sort((a, b) => byCode(a.name, b.name) || byVersion(a.version, b.version))
    .map(({ name, version, license, url, files, licenseFrom, standardText, vendoredIn }) => ({
      name, version, license, ...(url ? { url } : {}), ...(vendoredIn ? { vendoredIn } : {}),
      ...(licenseFrom ? { licenseFrom } : {}), ...(standardText ? { standardText } : {}),
      files: files.map(({ text }) => {
        const { copyright, body } = splitCopyright(text);
        return { ...(copyright.length ? { copyright } : {}), text: keep(body) };
      }),
    }));
  return { packages, texts };
}

/** One package or text per line, so a regenerated file shows what changed. */
export function formatNotices({ packages, texts }) {
  const list = (items) => items.map((item) => JSON.stringify(item)).join(',\n');
  return `{"packages": [\n${list(packages)}\n],\n"texts": [\n${list(texts)}\n]}\n`;
}

function readLicenseFiles(dir) {
  return licenseFileNames(readdirSync(dir).filter((name) => statSync(join(dir, name)).isFile()))
    .map((name) => ({ name, text: readFileSync(join(dir, name), 'utf8') }))
    .filter(({ text }) => text.trim());
}

/**
 * Reads one package folder: its package.json and its license files. A vendored folder names its host package and
 * keeps the original package.json as package.json or package_original.json.
 */
export function readPackage(dir, vendoredIn) {
  const manifest = ['package.json', 'package_original.json'].map((name) => join(dir, name)).find((path) => existsSync(path));
  if (!manifest) throw new Error(`no package.json in ${dir}`);
  const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
  return {
    dir, name: pkg.name, version: pkg.version, license: licenseOf(pkg), url: projectUrl(pkg), files: readLicenseFiles(dir),
    repo: repositoryUrl(pkg), author: authorName(pkg.author), ...(vendoredIn ? { vendoredIn } : {}),
  };
}

/** The beginnings of a package's own JavaScript files (not its dependencies'), for headerCopyright. */
function sourceHeads({ dir }) {
  const heads = [];
  const walk = (at, depth) => {
    for (const entry of readdirSync(at, { withFileTypes: true }).sort((a, b) => byCode(a.name, b.name))) {
      if (heads.length >= 40 || entry.name === 'node_modules') continue;
      const path = join(at, entry.name);
      if (entry.isDirectory() && depth < 3) walk(path, depth + 1);
      else if (entry.isFile() && /\.((c|m)?js(\.flow)?|d\.ts)$/.test(entry.name)) heads.push(readFileSync(path, 'utf8').slice(0, 2048));
    }
  };
  walk(dir, 0);
  return headerCopyright(heads);
}

function sourceMaps(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceMaps(path);
    return entry.name.endsWith('.map') ? [path] : [];
  });
}

function node(args) {
  return execFileSync(process.execPath, args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] });
}

function nativePackageDirs() {
  const cli = join(root, 'node_modules', 'expo-modules-autolinking', 'bin', 'expo-modules-autolinking.js');
  const dirs = new Set();
  for (const platform of ['android', 'ios']) {
    const expoModules = JSON.parse(node([cli, 'resolve', '--platform', platform, '--json'])).modules;
    for (const module of expoModules.filter((entry) => !entry.debugOnly)) {
      const dir = join(root, 'node_modules', ...module.packageName.split('/'));
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
      if (pkg.version !== module.packageVersion) throw new Error(`${module.packageName}: autolinking found ${module.packageVersion}, node_modules has ${pkg.version}`);
      dirs.add(relative(root, dir).split(sep).join('/'));
    }
    const reactNative = JSON.parse(node([cli, 'react-native-config', '--platform', platform, '--json']));
    for (const dependency of Object.values(reactNative.dependencies)) dirs.add(relative(root, dependency.root).split(sep).join('/'));
  }
  return dirs;
}

function main() {
  const fromAt = process.argv.indexOf('--from');
  const throwaway = fromAt < 0 ? mkdtempSync(join(tmpdir(), 'zipmori-notices-')) : null;
  const exportDir = throwaway ? join(throwaway, 'dist') : process.argv[fromAt + 1];
  try {
    if (throwaway) {
      node([join(root, 'node_modules', 'expo', 'bin', 'cli'), 'export', '--platform', 'all', '--max-workers', '2',
        '--source-maps', 'external', '--output-dir', exportDir]);
    }
    const maps = sourceMaps(exportDir);
    if (!['android', 'ios', 'web'].every((platform) => maps.some((path) => path.split(sep).includes(platform)))) {
      throw new Error(`${exportDir} has no source maps for every platform: export with --platform all --source-maps`);
    }
    const dirs = new Set();
    const vendored = new Set();
    for (const path of maps) {
      const found = bundleDirs(JSON.parse(readFileSync(path, 'utf8')));
      found.packages.forEach((dir) => dirs.add(dir));
      found.vendored.forEach((dir) => vendored.add(dir));
    }
    for (const dir of nativePackageDirs()) dirs.add(dir);
    for (const name of webCssTools) dirs.add(`node_modules/${name}`);
    const entries = [...dirs].map((dir) => readPackage(join(root, dir)));
    for (const dir of [...vendored].filter((path) => readLicenseFiles(join(root, path)).length)) {
      entries.push(readPackage(join(root, dir), readPackage(join(root, packageDirOf(dir))).name));
    }
    const notices = buildNotices(fillMissingLicenses(entries, sourceHeads));
    writeFileSync(noticesPath, formatNotices(notices));
    console.log(`${notices.packages.length} packages, ${notices.texts.length} license texts → ${relative(root, noticesPath)}`);
    for (const entry of notices.packages.filter((item) => item.licenseFrom || item.standardText)) {
      const holder = entry.files.flatMap((file) => file.copyright ?? []).join(' / ');
      console.log(`no license file: ${entry.name}@${entry.version} → ${entry.licenseFrom ? `${entry.licenseFrom}'s` : 'standard MIT'} (${holder})`);
    }
    for (const entry of notices.packages.filter((item) => item.vendoredIn)) console.log(`vendored in ${entry.vendoredIn}: ${entry.name}@${entry.version}`);
    const others = notices.packages.filter((entry) => !permissiveLicense(entry.license));
    for (const entry of others) console.log(`NOT PERMISSIVE: ${entry.name}@${entry.version} (${entry.license}), decide before it ships (docs/DECISIONS.md, S21-Q)`);
  } finally {
    if (throwaway) rmSync(throwaway, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) main();
