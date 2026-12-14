# 탈퇴 계약 (S18-D)

기준: `supabase/migrations/20261214000200_account_deletion.sql`, Edge Function `account-purge`, 화면 SET003_BTN_Withdraw. 정책은 [DECISIONS.md](DECISIONS.md)의 D-08(2026-12-14 사용자 확정)을 따른다. **로컬 구현·검증 기준이며 실제 Supabase 서버에는 아직 적용하지 않았다.**

## 정책 (D-08)

| 질문 | 결정 |
| --- | --- |
| 언제 지우나 | 요청 뒤 30일을 기다린다. 그 안에 다시 로그인하면 복구할 수 있다 |
| 함께 쓴 기록 | 남긴다. 이름만 지워져 '탈퇴한 구성원'으로 보인다 |
| '선택한 가족만' 만료일 | 선택한 가족에게 계속 보인다. 소유자가 없어져 아무도 고칠 수 없다 |
| '나만 보기' 만료일 | 지운다(준비 할 일·예약 알림 포함) |
| 혼자인 가족 공간 | 공간과 모든 데이터·사진을 지운다 |

## 흐름

1. **요청**(`request_account_deletion`):
   - 10분 안에 다시 로그인한 기록(JWT `amr`의 시각)이 없으면 `42501 REAUTH_REQUIRED`.
   - 다른 구성원이 있는 가족 공간의 관리자면 `22023 TRANSFER_ADMIN_FIRST`(detail: 가족 공간 이름, 줄마다 하나).
   - 통과하면 모든 가족 공간에서 바로 나간다. S18 나가기와 같은 정리(접근 종료, 열린 담당 해제, 대기 푸시 취소, 최근 검색어 삭제)를 하고 `MEMBER_LEFT` 활동을 남긴다. 혼자였던 가족 공간은 닫힌다.
   - 이 계정의 푸시 기기를 지운다. 30일 뒤 날짜를 돌려준다. 다시 요청하면 같은 날짜를 돌려준다(재로그인 검사 없이).
2. **대기**: 앱은 모든 기기에서 로그아웃한다. 로그인 화면에 "30일 안에 다시 로그인하면 복구" 안내가 보인다.
3. **복구**(`get_account_deletion`·`cancel_account_deletion`):
   - 로그인하면 복구 화면이 앱 전체를 덮는다.
   - 30일 안이면 복구할 수 있다. 나갔던 가족 공간에 같은 역할로 돌아가고, 요청 때 닫힌 공간은 다시 연다. 돌아오면 `MEMBER_JOINED` 활동을 남긴다.
   - 그사이 닫혔거나 정원(S05-F)이 찬 공간은 건너뛰고 개수를 알려 준다. 나갈 때 끝난 담당·선택 공개·최근 검색어는 돌아오지 않는다.
   - 30일이 지났으면 `PT409 DELETION_IN_PROGRESS`이고, 로그아웃만 할 수 있다.
4. **정리**(`account-purge`, 하루 1회): 30일이 지난 계정마다 아래 순서로 한다. 각 단계는 실패 뒤 다시 실행해도 안전하다.
   1. `purge_account_data`: 이 계정만의 데이터를 한 트랜잭션에서 지우고, 지울 파일 목록을 돌려준다(아래 표). 다시 부르면 같은 목록을 돌려준다.
   2. Storage에서 그 파일을 버킷별로 100개씩 지운다.
   3. `auth.admin.deleteUser`로 Auth 사용자를 지운다. 이미 없으면(404) 성공으로 본다.
   4. `finish_account_deletion`: Auth 사용자가 없어진 것을 확인하고 대기 행을 지운다.

   한 계정이 실패해도 다음 계정은 계속한다. 실패한 계정은 다음 실행에서 다시 한다.

## 지우는 것과 남기는 것

| 대상 | 처리 |
| --- | --- |
| 이 계정이 마지막으로 나간(닫힌) 가족 공간 | `household_id`가 있는 모든 표(외래 키가 없는 예약·이벤트 포함)의 행과 공간 자체, 물건·장소 사진, 대표 사진 파일 |
| '나만 보기' 만료일 | 만료일, 준비 할 일(회차·담당·단계·이력), 예약 알림, 알림함 행 |
| 프로필·프로필 사진 | `profiles` 행(Auth 삭제 때 함께), `profile-photos/<사용자>/` 폴더의 모든 파일 |
| 알림함·알림 설정·푸시 기기·최근 검색어·명령 영수증 | 지운다 |
| 함께 쓴 물건·할 일·완료 기록·활동·사진 | 남긴다. 만든 사람·한 사람 열은 비워져 '탈퇴한 구성원'으로 보인다 |
| 할 일 이력 상세의 사용자 ID(`task_events.detail`), 반복 규칙의 담당·단계 담당 | ID를 지운다(이력 행은 남는다) |
| 끝난 회차의 담당 기록(`task_assignees`), 다른 사람 만료일의 선택 공개 | 이 계정 행만 지운다(사용자 열이 필수라 비울 수 없다) |
| 만료일의 대상 구성원·담당, 단계·소모품 담당 | 비우고 `version`을 올린다(예전 화면의 수정이 이름을 되돌리지 못한다) |
| 공유 가족 공간의 사진 파일 | 남긴다. `storage.objects`의 `owner`·`owner_id`를 비운다(예전 Storage는 이 열의 외래 키가 Auth 삭제를 막는다) |

PGlite 검사는 정리와 Auth 삭제 뒤 모든 표의 모든 행을 문자열로 훑어, 이 계정의 ID가 어디에도 남지 않는지 확인한다.

## 명령

| RPC | 누가 | 동작 |
| --- | --- | --- |
| `request_account_deletion(request_id)` | authenticated | 위 1번. `{requested_at, purge_after}` |
| `get_account_deletion()` | authenticated | 내 대기 행: `requested_at`, `purge_after`, `restorable`. 없으면 빈 결과 |
| `cancel_account_deletion(request_id)` | authenticated | 위 3번. `{cancelled, restored[], skipped[]}`. 대기 중이 아니면 `cancelled=false` |
| `due_account_deletions(max_rows)` | service_role | 30일이 지난 계정(정리 중 멈춘 계정 포함), 오래된 순, 1~100 |
| `purge_account_data(user_id)` | service_role | 위 4-1. 대기 중이 아니면 `PT404 NOT_PENDING`, 30일 전이면 `22023 NOT_DUE` |
| `finish_account_deletion(user_id)` | service_role | Auth 사용자가 남아 있으면 `PT409 USER_NOT_DELETED` |

- 모두 `SECURITY DEFINER`·`search_path=''`다. 사람용 명령은 anon·PUBLIC·service_role이 실행할 수 없고, 정리용 명령은 사람이 실행할 수 없다. 내부 함수는 아무도 직접 실행할 수 없다.
- 같은 계정의 요청·복구·정리는 advisory lock으로 하나씩 실행한다.
- 대기 표 `zipmori_private.account_deletions`·`account_deletion_households`는 RLS를 켜고 모든 역할의 권한을 회수했다.

## 앱 연결

- `src/features/profile/accountDeletion.ts`: 명령, 비밀번호 재확인(같은 계정인지 확인), 오류 문구.
- `DeleteAccountView`(`/settings/delete-account`): 설명, 확인 체크, 탈퇴하기 버튼. `REAUTH_REQUIRED`면 본인 확인을 보이고, 통과하면 같은 요청 ID로 다시 보낸다.
  - 비밀번호가 있으면 비밀번호를 다시 입력한다.
  - 소셜 계정은 휴대폰에서 공급자로 다시 로그인한다(Google 계정 선택, 카카오 `prompt=login`, 네이버 `auth_type=reauthenticate`). 다른 계정으로 돌아오면 거절하고, 이 기기 세션은 그대로 둔다.
  - 웹의 소셜 전용 계정은 화면을 떠나야 하므로, 로그아웃 뒤 다시 로그인하라고 안내한다.
  - `TRANSFER_ADMIN_FIRST`면 가족 공간 이름과 "가족 설정에서 관리자 넘기기"를 보인다.
  - 요청이 통과하면 로그인 화면 안내를 남기고 `signOutEverywhere`(모든 기기)로 로그아웃한다.
- `AccountRestoreGate`(`app/_layout.tsx`): 로그인한 계정마다 한 번 `get_account_deletion`을 본다. 조회가 실패하면 아무것도 보이지 않는다. 대기 중인 계정은 가족 공간이 없어 보일 것이 없다.
- 이름이 없는 구성원(`memberLabel(null)`)은 '탈퇴한 구성원'으로 보인다.

## 정리 함수 배포·예약 (승인 필요)

```bash
# 1) 22번 마이그레이션 적용 뒤 점검 SQL: supabase/verification/s18d_account_deletion_check.sql → s18d_catalog_ok = true
#    storage_owner_fk_present가 true면 storage_owner_ok도 true여야 한다(정리 함수가 owner를 비울 수 있음).
# 2) 함수 비밀 (값은 대화·문서·로그에 남기지 않는다)
supabase secrets set ACCOUNT_PURGE_SECRET=<임의의 긴 값> --project-ref <project-ref>
# 3) 배포
supabase functions deploy account-purge --project-ref <project-ref>
```

```sql
-- 4) 하루 1회(pg_cron + pg_net). 비밀은 Vault에 두고 SQL에 쓰지 않는다.
--    select vault.create_secret('<ACCOUNT_PURGE_SECRET과 같은 값>', 'account_purge_secret');
select cron.schedule('account-purge', '30 18 * * *', $$
  select net.http_post(
    url := 'https://<project-ref>.supabase.co/functions/v1/account-purge',
    headers := jsonb_build_object('content-type', 'application/json',
      'x-purge-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'account_purge_secret')),
    body := '{}'::jsonb);
$$);
-- 5) 관측: 함수 응답 {accounts, purged, files, failures[], complete}. failures에는 실패한 단계만 있다(ID·파일 이름 없음).
--    대기 수: select count(*) from zipmori_private.account_deletions;  (SQL Editor)
-- 멈춤: select cron.unschedule('account-purge');
```

- 응답은 실패가 있으면 500이다. `complete=false`이면 남은 계정은 다음 실행에서 처리한다.

## 검증 범위

- `scripts/account-deletion-db.test.mjs`(PGlite, test:db 4):
  - 재로그인·관리자 조건, 나가기 정리, 복구·건너뜀·기한.
  - 권한: Supabase 기본 함수 권한을 흉내 낸 뒤 회수했는지.
  - QA seed 가족에서 정리한 뒤 Auth 사용자를 지우고 흔적이 없는지(예전 Storage의 `owner` 외래 키를 둔 채).
- `scripts/account-purge.test.mjs`(하네스 5): 가짜 클라이언트로 단계 순서, 재시도, 실패 격리, 파일 목록 검사.
- 앱 테스트: `accountDeletion`·`DeleteAccountView`·`AccountRestoreGate`, `socialAuth`의 재로그인.
- **미검증**: 실제 서버 적용, 실제 JWT의 `amr`, 함수 배포·예약, Storage 삭제, `auth.admin.deleteUser`, 실기기 공급자 재로그인.
  - 서버에 예전 Storage 외래 키가 있으면, 함수 소유자(`postgres`)가 `storage.objects`를 갱신할 수 있는지 점검 SQL의 `storage_owner_ok`로 먼저 확인한다.
  - 전역 로그아웃은 갱신 토큰만 끊는다. 다른 기기에서 열려 있던 앱은 접근 토큰이 끝날 때까지(Supabase 기본 1시간) 가족이 없는 화면을 본다. 멤버십은 요청 때 이미 끝났다.
