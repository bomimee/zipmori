// S18-M: the privacy policy and terms pages built for GitHub Pages, and the workflow that may publish them by hand.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  blanksOf, buildSite, defaultOut, documents, headingId, publishedPart, renderInline, renderMarkdown, writeSite,
} from './policy-site.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const readRepo = (path) => readFileSync(join(root, path), 'utf8');

const privacy = (body) => `# 집모리 개인정보 처리방침 (초안)\r\n\r\n> **게시 전 작성 메모 — 게시할 때 이 상자는 지운다.**\r\n>\r\n> - 운영자에게만 보이는 메모\r\n\r\n${body}\r\n\r\n---\r\n\r\n## 가입 동의 화면 문구\r\n\r\n> 앱 문구 메모\r\n\r\n| 구분 | 내용 |\r\n| --- | --- |\r\n| 목적 | 본인 확인 |\r\n`;
const terms = (body) => `# 집모리 서비스 이용약관 (초안)\n\n> **게시 전 작성 메모 — 게시할 때 이 상자는 지운다.**\n> - 약관 메모\n\n${body}\n`;
const reader = (files) => (path) => files[path];
const filled = reader({
  'docs/PRIVACY_POLICY_DRAFT.md': privacy('집모리 운영팀(이하 \'운영자\')은 처리방침을 둡니다.\n\n## 1. 처리 목적\n\n1. **회원 관리**: 본인 확인\n\n## 13. 처리방침의 변경\n\n- 이 처리방침은 2027-01-01부터 적용합니다.'),
  'docs/TERMS_DRAFT.md': terms('## 제13조 (개인정보 보호)\n\n운영자는 [개인정보 처리방침](PRIVACY_POLICY_DRAFT.md)에 따라 보호합니다.\n\n## 부칙\n\n이 약관은 2027-01-01부터 적용합니다.'),
});

test('the published part drops the memo box, the in-app wording after ---, and the 초안 mark, and keeps draft line numbers', () => {
  const { title, body } = publishedPart(privacy('[채울 것: 운영자 이름](이하 \'운영자\')은 둡니다.\n\n## 1. 처리 목적'), '집모리 개인정보 처리방침');
  assert.equal(title, '집모리 개인정보 처리방침');
  const text = body.map((entry) => entry.text).join('\n');
  assert.doesNotMatch(text, /작성 메모|운영자에게만|가입 동의 화면 문구|앱 문구 메모|본인 확인/);
  assert.match(text, /## 1\. 처리 목적/);
  assert.deepEqual(blanksOf(body), [{ line: 7, blank: '[채울 것: 운영자 이름]' }]);
});

test('a wrong title or a quote outside the memo box stops the build', () => {
  assert.throws(() => publishedPart('# 다른 문서 (초안)\n', '집모리 서비스 이용약관'), /expected "# 집모리 서비스 이용약관 \(초안\)"/);
  assert.throws(() => publishedPart(terms('## 제1조 (목적)\n\n> 운영자 메모가 본문에 남음'), '집모리 서비스 이용약관'), /Line 8 is a quote outside the memo box/);
  assert.doesNotThrow(() => publishedPart('# 집모리 서비스 이용약관\n\n본문', '집모리 서비스 이용약관'));
});

test('markdown becomes plain, escaped HTML: headings with GitHub ids, paragraphs, nested lists, tables', () => {
  const html = renderMarkdown([
    '## 10. 자동 수집 장치(쿠키 등)의 설치·운영과 거부', '', '① 첫 문단', '이어지는 줄 <b>&</b>', '', '③ 파기 절차:', '',
    '1. **파기 절차**', '   - 매일 파기', '   - 승인 뒤 파기', '2. **파기 방법**', '   - 재생할 수 없게', '',
    '④ 다른 법령:', '  - (가) 3개월', '', '| 구분 | 내용 |', '| --- | --- |', '| 목적 | `본인` 확인 |', '', '### 세부', '',
    '3. 셋째부터', '4. 넷째',
  ]);
  assert.match(html, /<h2 id="10-자동-수집-장치쿠키-등의-설치운영과-거부">10\. 자동 수집 장치\(쿠키 등\)의 설치·운영과 거부<\/h2>/);
  assert.match(html, /<p>① 첫 문단 이어지는 줄 &lt;b&gt;&amp;&lt;\/b&gt;<\/p>/);
  assert.match(html, /<ol><li><strong>파기 절차<\/strong><ul><li>매일 파기<\/li><li>승인 뒤 파기<\/li><\/ul><\/li><li><strong>파기 방법<\/strong><ul><li>재생할 수 없게<\/li><\/ul><\/li><\/ol>/);
  assert.match(html, /<p>④ 다른 법령:<\/p>\n<ul><li>\(가\) 3개월<\/li><\/ul>/);
  assert.match(html, /<div class="table"><table><thead><tr><th>구분<\/th><th>내용<\/th><\/tr><\/thead><tbody><tr><td>목적<\/td><td><code>본인<\/code> 확인<\/td><\/tr><\/tbody><\/table><\/div>/);
  assert.match(html, /<h3 id="세부">세부<\/h3>/);
  assert.match(html, /<ol start="3"><li>셋째부터<\/li><li>넷째<\/li><\/ol>/);
  assert.equal(headingId('제13조 (개인정보 보호)'), '제13조-개인정보-보호');
});

test('a table of three or more columns can become labeled cards on a phone, keeping its roles', () => {
  const html = renderMarkdown(['| 위탁받는 자 | **업무** | 국가 |', '| --- | --- | --- |', '| Supabase | 저장 | 인도 |']);
  assert.match(html, /<div class="table stack"><table role="table"><thead role="rowgroup"><tr role="row"><th role="columnheader">위탁받는 자<\/th>/);
  assert.match(html, /<td data-label="위탁받는 자" role="cell">Supabase<\/td><td data-label="업무" role="cell">저장<\/td><td data-label="국가" role="cell">인도<\/td>/);
  assert.throws(() => renderMarkdown(['| 가 | 나 |', '| --- | --- |', '| 하나 |']), /does not have 2 cells/);
  assert.throws(() => renderMarkdown(['| 가 | 나 |', '| 다 | 라 |']), /header row and a --- row/);
  assert.throws(() => renderMarkdown(['# 두 번째 제목']), /level-one heading/);
});

test('links go only to the other published page or to https; a blank before a parenthesis is not a link', () => {
  assert.equal(renderInline('[개인정보 처리방침](PRIVACY_POLICY_DRAFT.md)'), '<a href="../privacy/">개인정보 처리방침</a>');
  assert.equal(renderInline('[3절](PRIVACY_POLICY_DRAFT.md#3-개인정보의-처리-및-보유-기간)'), '<a href="../privacy/#3-개인정보의-처리-및-보유-기간">3절</a>');
  assert.equal(renderInline('[약관](TERMS_DRAFT.md)'), '<a href="../terms/">약관</a>');
  assert.equal(renderInline('[개인정보 포털](https://www.privacy.go.kr)'), '<a href="https://www.privacy.go.kr">개인정보 포털</a>');
  assert.throws(() => renderInline('[계약](ACCOUNT_DELETION.md)'), /"ACCOUNT_DELETION\.md" has no published page/);
  assert.throws(() => renderInline('[옛 주소](http://example.com)'), /has no published page/);
  assert.equal(renderInline("[채울 것: 운영자 이름](이하 '운영자')"), '[채울 것: 운영자 이름](이하 &#39;운영자&#39;)');
  assert.equal(renderInline('[채울 것: 연락처](x.md)'), '[채울 것: 연락처](x.md)');
  assert.equal(renderInline('[채울 것: 시행일]부터', { preview: true }), '<mark>[채울 것: 시행일]</mark>부터');
  assert.equal(renderInline('| [채울 것] | [채울것: 붙여 씀] |', { preview: true }), '| <mark>[채울 것]</mark> | <mark>[채울것: 붙여 씀]</mark> |');
});

test('nothing is built while a blank is left; the error names each one with its draft line', () => {
  const blanks = reader({
    'docs/PRIVACY_POLICY_DRAFT.md': privacy('[채울 것: 운영자 이름](이하 \'운영자\')은 둡니다.\n\n| 구분 | 내용 |\n| --- | --- |\n| 이름 | [채울 것] |\n| 직책 | [채울것] |'),
    'docs/TERMS_DRAFT.md': terms('## 부칙\n\n이 약관은 [채울 것: 시행일, YYYY-MM-DD]부터 적용합니다.'),
  });
  assert.throws(() => buildSite({ read: blanks }), (error) => {
    assert.match(error.message, /^4 blanks are not filled yet, so nothing was built:/);
    assert.match(error.message, /docs\/PRIVACY_POLICY_DRAFT\.md:7 \[채울 것: 운영자 이름\]/);
    assert.match(error.message, /docs\/PRIVACY_POLICY_DRAFT\.md:11 \[채울 것\]\n/);
    assert.match(error.message, /docs\/PRIVACY_POLICY_DRAFT\.md:12 \[채울것\]\n/);
    assert.match(error.message, /docs\/TERMS_DRAFT\.md:8 \[채울 것: 시행일, YYYY-MM-DD\]/);
    return true;
  });
  const { files, blanks: found } = buildSite({ read: blanks, preview: true });
  assert.equal(found.length, 4);
  for (const html of Object.values(files)) {
    assert.match(html, /<meta name="robots" content="noindex">/);
    assert.match(html, /게시 전 미리보기예요\. 빈칸이 남아 있어 아직 게시할 수 없어요\./);
  }
  assert.match(files['privacy/index.html'], /<mark>\[채울 것: 운영자 이름\]<\/mark>/);
  assert.match(files['privacy/index.html'], /<td><mark>\[채울 것\]<\/mark><\/td>/);
  // '채울 것' outside brackets is not a blank the drafts use, but it must not be published either.
  const loose = reader({ 'docs/PRIVACY_POLICY_DRAFT.md': privacy('운영자: 채울 것 (나중에)'), 'docs/TERMS_DRAFT.md': terms('본문') });
  assert.throws(() => buildSite({ read: loose }), /"채울 것" is still in privacy\/index\.html: fill it in the draft, so nothing was built\./);
  assert.doesNotThrow(() => buildSite({ read: loose, preview: true }));
});

test('a filled draft builds three self-contained pages that load nothing from elsewhere', () => {
  const { files, blanks } = buildSite({ read: filled });
  assert.deepEqual(blanks, []);
  assert.deepEqual(Object.keys(files).sort(), ['index.html', 'privacy/index.html', 'terms/index.html']);
  for (const html of Object.values(files)) {
    assert.match(html, /^<!doctype html>\n<html lang="ko">/);
    assert.match(html, /<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">/);
    assert.doesNotMatch(html, /<script|<img|<link|<iframe|\ssrc=|http:\/\/|@import|url\(|noindex|미리보기|채울 것|초안|작성 메모/);
    assert.match(html, /<nav aria-label="문서"><a href="(\.\.\/|\.\/)privacy\/">개인정보 처리방침<\/a><a href="(\.\.\/|\.\/)terms\/">서비스 이용약관<\/a><\/nav>/);
  }
  assert.match(files['index.html'], /<ul class="documents"><li><a href="privacy\/">집모리 개인정보 처리방침<\/a><\/li><li><a href="terms\/">집모리 서비스 이용약관<\/a><\/li><\/ul>/);
  assert.match(files['privacy/index.html'], /<title>집모리 개인정보 처리방침<\/title>[\s\S]*<h1>집모리 개인정보 처리방침<\/h1>\n<p>집모리 운영팀\(이하 &#39;운영자&#39;\)은 처리방침을 둡니다\.<\/p>/);
  assert.doesNotMatch(files['privacy/index.html'], /가입 동의 화면 문구|운영자에게만/);
  assert.match(files['terms/index.html'], /<a href="\.\.\/privacy\/">개인정보 처리방침<\/a>에 따라 보호합니다\./);

  const out = mkdtempSync(join(tmpdir(), 'zipmori-policies-'));
  try {
    writeSite(out, files);
    writeSite(out, files); // again over the last build: nothing stale stays
    assert.deepEqual(readdirSync(out, { recursive: true }).map((path) => path.replace(/\\/g, '/')).sort(),
      ['index.html', 'privacy', 'privacy/index.html', 'terms', 'terms/index.html']);
    assert.equal(readFileSync(join(out, 'terms/index.html'), 'utf8'), files['terms/index.html']);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('the real drafts: every section is published, no memo is, and the build waits for the blanks', () => {
  const { files, blanks } = buildSite({ preview: true });
  for (const doc of documents) {
    const draft = readRepo(doc.source).replace(/\r\n/g, '\n');
    const published = draft.slice(0, draft.indexOf('\n---\n') < 0 ? undefined : draft.indexOf('\n---\n'));
    const sections = [...published.matchAll(/^## (.+)$/gm)].map((match) => match[1]);
    assert.ok(sections.length >= 10, `${doc.source} has its sections`);
    const html = files[`${doc.path}/index.html`];
    for (const section of sections) assert.ok(html.includes(`id="${headingId(section)}"`), `${doc.source}: ${section}`);
    assert.doesNotMatch(html, /작성 메모|게시할 때 이 상자는 지운다|가입 동의 화면 문구|법정대리인 동의 화면 문구|\(초안\)/);
    assert.equal((html.match(/<mark>/g) ?? []).length, blanks.filter((blank) => blank.source === doc.source).length);
  }
  if (blanks.length) assert.throws(() => buildSite(), /blanks are not filled yet/);
  else assert.doesNotThrow(() => buildSite());
});

test('the Pages workflow runs only by hand, builds without --preview, and only its deploy job may write Pages', () => {
  const workflow = readRepo('.github/workflows/policy-pages.yml').replace(/\r\n/g, '\n');
  const triggers = workflow.slice(workflow.indexOf('\non:\n') + 5, workflow.indexOf('\npermissions:'));
  assert.equal(triggers.trim(), 'workflow_dispatch:');
  assert.match(workflow, /\npermissions:\n {2}contents: read\nconcurrency:/);
  assert.match(workflow, /- run: node scripts\/policy-site\.mjs --out dist-policies\n/);
  assert.doesNotMatch(workflow, /--preview|npm (ci|install)/);
  assert.match(workflow, /uses: actions\/upload-pages-artifact@v4\n {8}with:\n {10}path: dist-policies\n/);
  assert.match(workflow, / {2}deploy:\n {4}needs: build\n[\s\S]* {4}permissions:\n {6}pages: write\n {6}id-token: write\n {4}environment:\n {6}name: github-pages\n/);
  assert.equal((workflow.match(/pages: write/g) ?? []).length, 1);
  assert.match(workflow, /uses: actions\/deploy-pages@v4/);
});

test('the build output stays out of git, and npm runs both builds', () => {
  assert.equal(defaultOut, 'dist-policies');
  assert.ok(readRepo('.gitignore').split(/\r?\n/).includes('dist-policies/'));
  const { scripts } = JSON.parse(readRepo('package.json'));
  assert.equal(scripts.policies, 'node scripts/policy-site.mjs');
  assert.equal(scripts['policies:preview'], 'node scripts/policy-site.mjs --preview');
  assert.match(scripts['test:harness'], /scripts\/policy-site\.test\.mjs/);
});
