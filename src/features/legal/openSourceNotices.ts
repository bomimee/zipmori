import generated from './openSourceNotices.json';

/** One license file of a package: its copyright lines, if they were taken out, and the shared text they go back into. */
export type NoticeFile = { copyright?: string[]; text: number };
export type OpenSourcePackage = {
  name: string;
  version: string;
  /** The SPDX expression the package names. */
  license: string;
  url?: string;
  /** Third-party code kept inside this package (expo-router's react-helmet-async). */
  vendoredIn?: string;
  /** The package ships no license file; these are the files of a package from the same repository. */
  licenseFrom?: string;
  /** The package ships no license file; this is the standard text of its license with the holder filled in. */
  standardText?: boolean;
  files: NoticeFile[];
};
export type OpenSourceNotices = { packages: OpenSourcePackage[]; texts: string[] };

/**
 * S21-P: what the app ships, written by `npm run notices` (scripts/open-source-notices.mjs) from the exported bundles
 * and native autolinking. Run it again after changing dependencies; the harness test fails until it is.
 */
export const openSourceNotices = generated as OpenSourceNotices;

const copyrightToken = '{{copyright}}';

export const noticeKey = (entry: Pick<OpenSourcePackage, 'name' | 'version'>) => `${entry.name}@${entry.version}`;

export function findNotice(notices: OpenSourceNotices, key: string | undefined) {
  return key ? notices.packages.find((entry) => noticeKey(entry) === key) ?? null : null;
}

/** A license file as it reads in the package: its copyright lines back where they were. */
export function licenseFileText(notices: OpenSourceNotices, file: NoticeFile) {
  const text = notices.texts[file.text] ?? '';
  return file.copyright ? text.replace(copyrightToken, () => file.copyright!.join('\n')) : text;
}

const listItem = /^([-*•]\s|\d+[.)]\s|\([a-z0-9]+\)\s|[a-z][.)]\s)/i;
const ruleLine = /^[-=_*~#\s]+$/;

/**
 * For reading on a phone: license files are wrapped by hand at about 80 characters, which a narrow screen wraps again
 * into ragged lines. A line of 50 characters or more takes the next line of its paragraph after a space. Blank lines,
 * list items, separator lines and copyright lines still start a line, and indentation goes. Separator lines are cut to
 * 24 characters so they fit on one line. The words do not change.
 */
export function readableLicense(text: string) {
  const lines: string[] = [];
  for (const raw of text.split('\n')) {
    const trimmed = raw.trim();
    const line = ruleLine.test(trimmed) ? trimmed.slice(0, 24) : trimmed;
    const previous = lines.at(-1);
    const continues = !!line && !!previous && previous.length >= 50 && !ruleLine.test(previous) && !ruleLine.test(line)
      && !listItem.test(line) && !/^copyright\b/i.test(line);
    if (continues) lines[lines.length - 1] = `${previous} ${line}`;
    else lines.push(line);
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n');
}

/** Where the license shown comes from, when it is not simply the package's own file. */
export function noticeOrigin(entry: OpenSourcePackage) {
  if (entry.vendoredIn) return `${entry.vendoredIn}에 들어 있는 코드예요.`;
  if (entry.licenseFrom) return `패키지에 라이선스 파일이 없어 같은 저장소의 ${entry.licenseFrom} 라이선스를 보여 줘요.`;
  if (entry.standardText) return `패키지에 라이선스 파일이 없어 ${entry.license} 라이선스 표준 문구에 저작권자를 넣어 보여 줘요.`;
  return null;
}
