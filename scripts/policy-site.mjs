// S18-M: the privacy policy and terms pages for GitHub Pages, built from the drafts in docs/. Nothing here publishes:
// the Pages workflow (.github/workflows/policy-pages.yml) runs this by hand, after the blanks are filled and the
// publication is approved (docs/RELEASE.md, 약관·처리방침 게시). Only node built-ins, so the workflow needs no npm ci.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const defaultOut = 'dist-policies';
export const siteTitle = '집모리 약관과 정책';
export const documents = [
  { source: 'docs/PRIVACY_POLICY_DRAFT.md', path: 'privacy', title: '집모리 개인정보 처리방침' },
  { source: 'docs/TERMS_DRAFT.md', path: 'terms', title: '집모리 서비스 이용약관' },
];
// A draft's link to the other draft becomes a link between the published pages.
const pageLinks = Object.fromEntries(documents.map((doc) => [doc.source.split('/').pop(), `../${doc.path}/`]));
const memoStart = '> **게시 전 작성 메모';
// `[채울 것: …]`, and the bare `[채울 것]` of the table cells: both are blanks.
const blankPattern = /\[채울\s*것[^\]]*\]/g;
const blankWords = /채울\s*것/;

/**
 * The part of a draft that is published: the title without '(초안)', and the body without the memo box at the top.
 * The privacy draft ends with the in-app wording after a `---` line (kept for the app tests): that is cut. Any other
 * quote in the body stops the build, so that a note to the operator is never published by accident.
 */
export function publishedPart(markdown, expectedTitle) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const cut = lines.indexOf('---');
  const kept = (cut < 0 ? lines : lines.slice(0, cut)).map((text, index) => ({ text, line: index + 1 }));
  const title = kept[0]?.text.match(/^# (.+?)(?: \(초안\))?$/)?.[1];
  if (title !== expectedTitle) throw new Error(`The draft's title is "${kept[0]?.text}", expected "# ${expectedTitle} (초안)".`);
  const body = [];
  let inMemo = false;
  for (const entry of kept.slice(1)) {
    if (entry.text.startsWith(memoStart)) inMemo = true;
    else if (inMemo && !entry.text.startsWith('>')) inMemo = false;
    if (inMemo) continue;
    if (entry.text.startsWith('>')) throw new Error(`Line ${entry.line} is a quote outside the memo box: move it into the memo or make it body text.`);
    body.push(entry);
  }
  return { title, body };
}

/** The `[채울 것: …]` and `[채울 것]` blanks still in the published part, with their line in the draft. */
export function blanksOf(body) {
  return body.flatMap(({ text, line }) => (text.match(blankPattern) ?? []).map((blank) => ({ line, blank })));
}

const escapeHtml = (text) => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** GitHub's heading anchors: lower case, punctuation dropped, spaces to hyphens. Korean letters stay. */
export function headingId(text) {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s/g, '-');
}

export function renderInline(text, { preview = false } = {}) {
  let html = escapeHtml(text);
  html = html.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (whole, label, target) => {
    if (blankWords.test(label)) return whole; // '[채울 것: 운영자 이름](이하 '운영자')' is a blank, not a link
    const [file, fragment] = target.split('#');
    const href = /^https:\/\//.test(target) ? target : pageLinks[file] && `${pageLinks[file]}${fragment ? `#${fragment}` : ''}`;
    if (!href) throw new Error(`The link to "${target}" has no published page.`);
    return `<a href="${href}">${label}</a>`;
  });
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>');
  return preview ? html.replace(blankPattern, (blank) => `<mark>${blank}</mark>`) : html;
}

const listItem = (text) => text.match(/^( *)(-|\d+\.) (.*)$/);
const isTableRow = (text) => text.startsWith('|');
const cellsOf = (text) => text.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());

function renderList(lines, start, options) {
  const first = listItem(lines[start]);
  const indent = first[1].length;
  const ordered = first[2] !== '-';
  const items = [];
  let index = start;
  while (index < lines.length) {
    const item = listItem(lines[index]);
    if (!item || item[1].length < indent) break;
    if (item[1].length > indent) {
      if (!items.length) break;
      const nested = renderList(lines, index, options);
      items[items.length - 1].children += nested.html;
      index = nested.next;
      continue;
    }
    if ((item[2] !== '-') !== ordered) break;
    items.push({ html: renderInline(item[3], options), children: '' });
    index += 1;
  }
  const tag = ordered ? 'ol' : 'ul';
  const startAt = ordered && Number.parseInt(first[2], 10) !== 1 ? ` start="${Number.parseInt(first[2], 10)}"` : '';
  return { html: `<${tag}${startAt}>${items.map((item) => `<li>${item.html}${item.children}</li>`).join('')}</${tag}>`, next: index };
}

function renderTable(rows, options) {
  const [head, rule, ...rest] = rows.map(cellsOf);
  if (!rule || !rule.every((cell) => /^:?-{3,}:?$/.test(cell))) throw new Error('A table needs a header row and a --- row.');
  if (rest.some((row) => row.length !== head.length)) throw new Error(`A table row does not have ${head.length} cells: ${rows[0]}`);
  // Three or more columns are too narrow on a phone: there each row becomes a card that names every cell (CSS), and the
  // roles keep the table for screen readers when the layout changes.
  const stack = head.length >= 3;
  const label = (index) => (stack ? ` data-label="${escapeHtml(head[index].replace(/\*\*/g, ''))}"` : '');
  const roles = (role) => (stack ? ` role="${role}"` : '');
  const row = (cells, tag) => `<tr${roles('row')}>${cells.map((cell, index) =>
    `<${tag}${tag === 'td' ? label(index) + roles('cell') : roles('columnheader')}>${renderInline(cell, options)}</${tag}>`).join('')}</tr>`;
  return `<div class="table${stack ? ' stack' : ''}"><table${roles('table')}><thead${roles('rowgroup')}>${row(head, 'th')}</thead><tbody${roles('rowgroup')}>${
    rest.map((cells) => row(cells, 'td')).join('')}</tbody></table></div>`;
}

/** The markdown the drafts use: headings, paragraphs, lists (nested by indent), tables, bold, code and links. */
export function renderMarkdown(lines, options = {}) {
  const out = [];
  let index = 0;
  while (index < lines.length) {
    const text = lines[index];
    const heading = text.match(/^(#{2,3}) (.+)$/);
    if (!text.trim()) { index += 1; continue; }
    if (/^# /.test(text)) throw new Error('Only the first line may be a level-one heading.');
    if (heading) {
      const level = heading[1].length;
      out.push(`<h${level} id="${escapeHtml(headingId(heading[2]))}">${renderInline(heading[2], options)}</h${level}>`);
      index += 1;
    } else if (isTableRow(text)) {
      const rows = [];
      while (index < lines.length && isTableRow(lines[index])) rows.push(lines[index++]);
      out.push(renderTable(rows, options));
    } else if (listItem(text)) {
      const list = renderList(lines, index, options);
      out.push(list.html);
      index = list.next;
    } else {
      const paragraph = [];
      while (index < lines.length && lines[index].trim() && !listItem(lines[index]) && !isTableRow(lines[index]) && !/^#{1,3} /.test(lines[index])) {
        paragraph.push(lines[index++].trim());
      }
      out.push(`<p>${renderInline(paragraph.join(' '), options)}</p>`);
    }
  }
  return out.join('\n');
}

const style = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body { margin: 0; background: #FBF4E9; color: #3B2A20; font: 16px/1.75 system-ui, -apple-system, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif; word-break: keep-all; overflow-wrap: anywhere; }
header, main, footer { max-width: 760px; margin: 0 auto; padding: 0 20px; }
header { padding-top: 20px; }
header a { color: #7A6557; text-decoration: none; font-size: 15px; }
header a, footer a, .documents a { display: inline-flex; align-items: center; min-height: 48px; }
main { background: #FFFDF8; border: 1px solid #EADBC8; border-radius: 16px; padding: 8px 24px 24px; margin-top: 12px; }
h1 { font-family: "Gowun Batang", "Nanum Myeongjo", serif; font-size: 28px; line-height: 1.4; margin: 20px 0 12px; }
h2 { font-size: 20px; margin: 32px 0 8px; padding-top: 8px; border-top: 1px solid #EADBC8; }
h3 { font-size: 17px; margin: 24px 0 8px; }
a { color: #A84B28; }
a:focus-visible { outline: 3px solid #A84B28; outline-offset: 2px; }
p, li { margin: 8px 0; }
ol, ul { padding-left: 24px; }
code { background: #F3E6D3; border-radius: 4px; padding: 0 4px; }
.table { overflow-x: auto; margin: 12px 0; }
table { border-collapse: collapse; width: 100%; font-size: 15px; }
th, td { border: 1px solid #EADBC8; padding: 8px 10px; text-align: left; vertical-align: top; }
th { background: #F3E6D3; color: #5E4A3E; }
footer { padding: 12px 20px 24px; color: #7A6557; font-size: 15px; }
footer a { margin-right: 20px; }
.documents { list-style: none; padding: 0; }
.documents a { font-size: 17px; }
.preview { background: #B42335; color: #FFFFFF; padding: 12px 20px; font-weight: 700; text-align: center; }
mark { background: #F3E6D3; color: #B42335; outline: 2px dashed #B42335; }
@media (max-width: 480px) { main { padding: 4px 16px 16px; border-radius: 12px; } h1 { font-size: 24px; } th, td { padding: 6px 8px; } }
@media (max-width: 600px) {
  .stack table, .stack tbody, .stack tr, .stack td { display: block; width: 100%; }
  .stack thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .stack tr { border: 1px solid #EADBC8; border-radius: 12px; margin: 0 0 12px; overflow: hidden; }
  .stack td { border: 0; border-top: 1px solid #EADBC8; padding: 8px 12px; }
  .stack td:first-child { border-top: 0; background: #F3E6D3; font-weight: 700; }
  .stack td::before { content: attr(data-label); display: block; color: #5E4A3E; font-size: 13px; font-weight: 700; }
}
`.trim();

// No script, no outside request: the pages load nothing but themselves, so they set no cookie and tell no one else.
const security = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

export function page({ title, main, preview = false, home = '../' }) {
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${security}">
<meta name="referrer" content="no-referrer">
${preview ? '<meta name="robots" content="noindex">\n' : ''}<title>${escapeHtml(title)}</title>
<style>${style}</style>
</head>
<body>
${preview ? '<div class="preview" role="note">게시 전 미리보기예요. 빈칸이 남아 있어 아직 게시할 수 없어요.</div>\n' : ''}<header><a href="${home}">${siteTitle}</a></header>
<main>
${main}
</main>
<footer><nav aria-label="문서">${documents.map((doc) => `<a href="${home}${doc.path}/">${doc.title.replace('집모리 ', '')}</a>`).join('')}</nav></footer>
</body>
</html>
`;
}

/**
 * Reads both drafts and returns the files of the site. Without `preview`, a blank left in either draft stops it: the
 * error names each one. With `preview`, the blanks are marked and every page says it is not ready.
 */
export function buildSite({ preview = false, read = (path) => readFileSync(join(root, path), 'utf8') } = {}) {
  const pages = documents.map((doc) => ({ doc, ...publishedPart(read(doc.source), doc.title) }));
  const blanks = pages.flatMap(({ doc, body }) => blanksOf(body).map((found) => ({ source: doc.source, ...found })));
  if (blanks.length && !preview) {
    const list = blanks.map(({ source, line, blank }) => `  ${source}:${line} ${blank}`).join('\n');
    throw new Error(`${blanks.length} blanks are not filled yet, so nothing was built:\n${list}`);
  }
  const files = { 'index.html': page({ title: siteTitle, preview, home: './', main: `<h1>${siteTitle}</h1>\n<ul class="documents">${
    documents.map((doc) => `<li><a href="${doc.path}/">${doc.title}</a></li>`).join('')}</ul>` }) };
  for (const { doc, title, body } of pages) {
    const main = `<h1>${escapeHtml(title)}</h1>\n${renderMarkdown(body.map((entry) => entry.text), { preview })}`;
    files[`${doc.path}/index.html`] = page({ title, main, preview });
  }
  // A last look at what would be published: '채울 것' in any other form is still a blank.
  const left = preview ? [] : Object.entries(files).filter(([, html]) => blankWords.test(html)).map(([path]) => path);
  if (left.length) throw new Error(`"채울 것" is still in ${left.join(', ')}: fill it in the draft, so nothing was built.`);
  return { files, blanks };
}

export function writeSite(out, files) {
  rmSync(out, { recursive: true, force: true });
  for (const [path, html] of Object.entries(files)) {
    mkdirSync(dirname(join(out, path)), { recursive: true });
    writeFileSync(join(out, path), html);
  }
}

function main() {
  const args = process.argv.slice(2);
  const preview = args.includes('--preview');
  const outAt = args.indexOf('--out');
  const out = resolve(root, outAt >= 0 ? args[outAt + 1] ?? '' : defaultOut);
  if (outAt >= 0 && !args[outAt + 1]) throw new Error('--out needs a folder.');
  try {
    const { files, blanks } = buildSite({ preview });
    writeSite(out, files);
    console.log(`${Object.keys(files).length} pages → ${relative(root, out) || '.'}${preview ? ` (preview, ${blanks.length} blanks marked)` : ''}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) main();
