# 앱 안 공지 계약 (S18-N)

기준: [33번 마이그레이션](../supabase/migrations/20261221000300_app_notices.sql). 결정은 [결정 기록](DECISIONS.md) S18-N 절에 있다.

약관이나 처리방침을 회원에게 불리하게 바꿀 때, 운영자는 등록한 이메일로 알리고 이메일이 없는 회원(네이버 로그인)에게는 앱 안 공지로 알린다(약관 3조 ③, 처리방침 13절, 사용자 확정 2026-12-21). 앱 안 공지는 이메일과 상관없이 로그인한 모든 계정에 보인다. 가족 공간과 상관없고, 공지에는 개인정보가 없다.

## 데이터

| 이름 | 내용 |
| --- | --- |
| `zipmori_private.app_notices` | 제목(1~80자, 줄바꿈 없음), 본문(1~4,000자, 빈 줄로 문단을 나눔), 링크(`https://`만, 없어도 됨), 시작 시각(기본 지금), 끝 시각(없으면 계속, 시작보다 뒤). 행 보안을 켜고 어떤 역할도 직접 읽거나 쓰지 못한다. 운영자가 SQL Editor(`postgres`)로만 넣는다 |
| `zipmori_private.app_notice_reads` | 누가 어느 공지를 언제 확인했는지. 계정이 지워지면(Auth 사용자 삭제) 함께 지워지고, 공지를 지워도 함께 지워진다. 직접 접근은 막혀 있다 |

## 명령

| 명령 | 내용 |
| --- | --- |
| `get_my_app_notices()` | 시작했고 끝나지 않았으며 내가 아직 확인하지 않은 공지를 오래된 순으로: `[{id, title, body, link_url, starts_at}]`. 로그인하지 않았으면 `42501` |
| `read_app_notice(notice_id)` | 내가 확인했다고 남긴다. 다시 불러도 처음 시각 그대로 `{notice_id, read_at}`. 없거나 아직 시작하지 않은 공지는 `PT404`, 빈 값은 `22023`. 이미 끝난 공지는 확인할 수 있다(끝나기 전에 보였으므로) |

두 명령 모두 로그인한 계정만 부른다(`authenticated`, DEFINER, `search_path=''`). `anon`·`service_role`은 부르지 못한다.

## 앱

`src/features/notices/`의 `NoticeGate`가 가입 동의 뒤 앱을 덮는다. 나이 확인·보호자 동의 대기·탈퇴 정리 화면이 있으면 그 화면이 위에 온다.

- 앱을 열 때와 앱이 다시 앞으로 올 때 공지를 읽는다. 확인하지 않은 공지가 있으면 오래된 것부터 하나씩 보인다: 제목, 게시일('2026년 12월 21일 공지', 서울 날짜), 본문 문단, 링크가 있으면 '자세히 보기'(앱 안 브라우저), '확인했어요'. 여러 개면 '확인하지 않은 공지가 N개 있어요.'를 함께 보인다.
- '자세히 보기'를 열어 둔 동안에도 '확인했어요'를 누를 수 있다. 링크를 열지 못하면 그렇다고 알린다.
- '확인했어요'가 실패하면 공지를 그대로 두고 오류를 알린다. 다시 누를 수 있다. 그사이 운영자가 공지를 지웠으면(`PT404 NOT_FOUND`) 알리지 않고 다음 공지로 넘어간다.
- 확인한 공지는 확인 전에 시작한 읽기의 답에 들어 있어도 다시 보이지 않는다. 늦게 온 이전 읽기의 답은 버린다.
- 서버에 33번이 없거나(`PGRST202`) 읽기가 실패하면 아무것도 덮지 않는다. 이미 보이던 공지는 그대로 둔다.
- 계정마다 따로다. 같은 기기에서 다른 계정으로 로그인하면 그 계정의 공지를 다시 읽는다.
- 비밀번호 재설정 화면(`/reset-password`)은 덮지 않는다(재설정을 먼저 마치게).

## 운영자: 공지 올리기

SQL Editor에서 한 문장으로 넣는다. 사용자 정보는 쓰지 않는다. 올리기 전에 문구를 사용자와 확인한다.

```sql
insert into zipmori_private.app_notices (title, body, link_url, starts_at, ends_at)
values (
  '이용약관이 바뀌어요',
  E'2027년 2월 1일부터 바뀐 이용약관을 적용해요.\n\n바뀌는 내용: …',
  'https://bomimee.github.io/zipmori/terms/',
  now(),                      -- 시작(미리 정해 둘 수 있음)
  now() + interval '60 days'  -- 끝(없으면 null)
);
```

- 확인한 수: `select n.title, count(r.user_id) from zipmori_private.app_notices n left join zipmori_private.app_notice_reads r on r.notice_id = n.id group by n.id, n.title;`
- 잘못 올린 공지는 끝 시각을 지금으로 바꿔 내린다(`update … set ends_at = now() where id = …`). 지우면 확인 기록도 함께 지워진다.
- 시행 30일 전 같은 기한이 있으면 시작 시각을 그 전으로 둔다. 확인 기록은 '회원이 공지를 열어 확인했다'는 근거가 된다.

## 검증

- DB: `scripts/app-notices-db.test.mjs`(PGlite). 점검 SQL: [S18-N 점검](../supabase/verification/s18n_app_notices_check.sql)(`s18n_catalog_ok`).
- 앱: `src/features/notices/__tests__/`(`NoticeGate.test.tsx`, `notices.test.ts`).
- 33번은 2026-12-22 서버에 적용했다(점검 29/29, [적용 기록](RELEASE.md#적용-기록-2026-12-22-33번)). 로컬 앱의 사용자 세션에서 공지 읽기 요청이 200이었다. 실제 공지를 올려 덮고 사라지는 모습과 실기기는 미검증이다. 첫 공지는 문구를 사용자와 확인한 뒤 올린다.
