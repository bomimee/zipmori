# 탈퇴 계약 (S18-D·S18-E·S18-L-C·S18-O)

기준: `supabase/migrations/20261214000200_account_deletion.sql`, `20261215000100_account_deletion_log.sql`(S18-E 탈퇴 처리 기록), Edge Function `account-purge`, 화면 SET003_BTN_Withdraw. 정책은 [DECISIONS.md](DECISIONS.md)의 D-08(2026-12-14 사용자 확정, 백업은 2026-12-15)을 따른다. **2026-12-15 실제 Supabase 서버에 적용했고 카탈로그 점검을 통과했다. `account-purge`도 배포했고, 같은 날 비밀·Vault·매일 03:30 KST 예약을 걸었다(시험 호출 200, 대상 0). 실제 탈퇴 흐름 검증은 남아 있다.**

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

   한 계정이 실패해도 다음 계정은 계속한다. 실패한 계정은 다음 실행에서 다시 한다. 계정을 다 처리한 뒤 `prune_account_deletion_log`로 35일이 지난 탈퇴 처리 기록을 지운다(S18-E). 이 단계가 실패해도 삭제는 그대로이고, 실패 목록에 남는다.

## 미동의 만 14세 미만 계정 정리 (S18-L-C)

[32번 마이그레이션](../supabase/migrations/20261221000200_unconsented_child_cleanup.sql)(2026-12-21 서버에 31번과 함께 적용, 점검 28/28). 결정은 [DECISIONS.md](DECISIONS.md) S18-L 절에 있다.

- **대상**: 만 14세 미만이라고 답했고(S18-L), 답한 때부터 7일이 지나도록 보호자의 동의가 닿지 않은 계정. 답하지 않은 계정과 만 14세 이상은 대상이 아니다.
- **넘기기**: `due_account_deletions`가 목록을 만들기 전에 `zipmori_private.schedule_unconsented_deletions()`를 부른다. 대기 행이 없으면 대기 행을 쓴다(요청 시각은 기한, 정리 시각은 지금). 그래서 탈퇴 처리 기록에는 `REQUESTED`로 남는다. 30일을 기다리던 탈퇴이면 정리 시각을 지금으로 당긴다(요청 시각은 그대로). 계정마다 탈퇴 단계 잠금(`lock_account_deletion`)과 프로필 행 잠금을 잡고 다시 확인한다. 아이 초대 참여도 프로필 행을 잠그므로, 먼저 닿은 동의는 계정을 남긴다.
- **지우기**: 같은 실행의 1~4단계가 탈퇴와 똑같이 지운다. 아직 구성원인 가족 공간에서는 나간다(31번 전부터 구성원인 아이). 관리자였으면 먼저 들어온 구성원에게 넘긴다. 복구 기간은 없다(`get_account_deletion`의 `restorable=false`, 복구는 `PT409 DELETION_IN_PROGRESS`).
- **함수·예약**: 바뀌지 않는다. 배포된 `account-purge`와 03:30 KST 예약을 그대로 쓴다. 한 번에 20계정을 넘으면 남은 계정은 다음 실행에서 지운다.
- **백업 복원**: 넘긴 계정도 탈퇴 처리 기록에 남으므로 재적용 규칙(아래)이 같다. 복원으로 대기 행이 사라져도, 동의가 없으면 다음 실행에서 다시 넘긴다.

## 지우는 것과 남기는 것

| 대상 | 처리 |
| --- | --- |
| 이 계정이 마지막으로 나간(닫힌) 가족 공간 | `household_id`가 있는 모든 표(외래 키가 없는 예약·이벤트 포함)의 행과 공간 자체, 물건·장소 사진, 대표 사진 파일 |
| '나만 보기' 만료일 | 만료일, 준비 할 일(회차·담당·단계·이력), 예약 알림, 알림함 행 |
| 프로필·프로필 사진 | `profiles` 행(Auth 삭제 때 함께), `profile-photos/<사용자>/` 폴더의 모든 파일 |
| 알림함·알림 설정·푸시 기기·최근 검색어·명령 영수증 | 지운다 |
| 함께 쓴 물건·할 일·완료 기록·넘어간 기록(S24-F)·활동·사진 | 남긴다. 만든 사람·한 사람·넘긴 사람 열은 비워져 '탈퇴한 구성원'으로 보인다 |
| 가족 하트·스티커(S21-C), 방에 놓은 스티커(S21-D) | 하트·스티커 기록에는 사람 열이 없다. 방 스티커는 남기고 놓은 사람·옮긴 사람 열을 Auth 삭제 때 비운다(외래 키 `on delete set null`) |
| 고마워요(S23-D, [계약](THANKS_DB.md)) | 이 계정이 보낸 것과 받은 것을 Auth 삭제 때 지운다(외래 키 `on delete cascade`). 그 고마워요의 알림함 행과 푸시 예약도 함께 지워진다. 탈퇴를 요청한 뒤 지워지기 전까지는 가족 공간을 나간 사람이라, 보낸 고마워요가 상세의 목록에서 빠진다 |
| 가족 생일(S23-F, [계약](DEADLINE_DB.md)의 '가족 생일' 절) | 생일은 만료일이라 위 만료일 규칙을 그대로 따른다. 탈퇴하는 사람이 **당사자**이면: 다른 가족이 등록한 그 생일은 가족의 기록이라 남고, '누구의 생일' 칸(대상 구성원)을 비운다. 생일 이름(예: '엄마 생일')은 등록한 사람이 적은 글이라 그대로다. 탈퇴하는 사람이 **등록한 사람**이면: 혼자 보던 생일('나만 보기')은 준비 할 일·예약 알림과 함께 지우고, 다른 가족이 함께 보던 생일('선택한 가족만')은 그 가족에게 계속 보이고 알리지만 아무도 고치거나 지울 수 없다 |
| 가족 소원(S23-E, [계약](WISH_DB.md)) | 소원과 이룬 소원은 가족 공간의 것이라 남긴다. 적은 사람 열을 Auth 삭제 때 비운다(외래 키 `on delete set null`). 탈퇴를 요청한 뒤에는 가족 공간을 나간 사람이라 적은 사람 이름이 이미 보이지 않는다. 닫힌 가족 공간의 소원은 공간과 함께 지운다 |
| 장보기 목록(S23-G, [계약](SHOPPING_DB.md)) | 살 것과 산 것의 줄은 가족 공간의 것이라 남긴다. 적은 사람·산 사람 열을 Auth 삭제 때 비운다(외래 키 `on delete set null`). 탈퇴를 요청한 뒤에는 가족 공간을 나간 사람이라 줄에 이름이 이미 보이지 않는다. 닫힌 가족 공간의 줄은 공간과 함께 지운다 |
| 냉장고(S24-B, [계약](FRIDGE_DB.md)) | 가족 공간의 것이라 남긴다. 누가 넣었는지는 처음부터 적지 않으므로 지울 이름이 없다. 닫힌 가족 공간의 것은 공간과 함께 지운다. 소비기한 알림(S24-B-B)의 알림함 행과 푸시 작업은 위 알림함 규칙대로 지운다. 가구마다 마지막으로 본 날(`fridge_days`)은 사람을 가리키지 않아 남기고, 가족 공간과 함께 지운다 |
| 물건을 쓰는 중이라는 표시(S23-I, [계약](ITEM_DB.md)의 '내가 쓰는 중' 절) | 가족 공간을 나갈 때 그 사람의 표시를 지운다(구성원 제거 트리거). 탈퇴 요청은 나가기를 거치므로 요청하자마자 사라지고, 30일 안에 돌아와도 되살리지 않는다. 다른 가족이 이 계정의 표시를 지우거나 넘겨받은 요청의 영수증에는 이 계정의 ID가 남지 않는다(응답에는 요청한 사람의 ID만 들어간다). 닫힌 가족 공간의 표시는 공간과 함께 지운다 |
| 주간 가족 소식 알림(S23-J-B, [계약](NEWS_DB.md)의 '일요일 저녁 알림' 절) | 소식의 알림함 행·푸시 작업과 '주간 가족 소식' 스위치는 위 알림함·알림 설정 규칙대로 지운다. 탈퇴 요청은 가족 공간을 나가는 것이라 기다리던 소식 푸시는 취소되고 행은 더 읽지 못한다. 가구마다 본 주의 표시(`family_news_weeks`: 가구, 주, 소식이 있었는지, 본 시각)는 사람을 가리키지 않아 남기고, 가족 공간이 지워질 때 함께 지운다 |
| 할 일 이력 상세의 사용자 ID(`task_events.detail`), 반복 규칙의 담당·단계 담당 | ID를 지운다(이력 행은 남는다) |
| 다른 사람의 명령 영수증에 적힌 ID(S18-O, 43번): 내보낸 구성원(`remove_household_member`), 관리자를 넘겨받은 사람(`transfer_household_admin`), 고마워요를 받은 사람(`send_task_thanks`) | 그 칸만 비운다. 영수증은 남아 같은 요청을 다시 보내도 같은 답(이름 칸은 빈 값)을 준다. 43번은 2026-12-28에 서버에 적용했다 |
| 끝난 회차의 담당 기록(`task_assignees`), 다른 사람 만료일의 선택 공개 | 이 계정 행만 지운다(사용자 열이 필수라 비울 수 없다) |
| 만료일의 대상 구성원·담당, 단계·소모품 담당 | 비우고 `version`을 올린다(예전 화면의 수정이 이름을 되돌리지 못한다) |
| 공유 가족 공간의 사진 파일 | 남긴다. `storage.objects`의 `owner`·`owner_id`를 비운다(예전 Storage는 이 열의 외래 키가 Auth 삭제를 막는다) |

PGlite 검사는 정리와 Auth 삭제 뒤 모든 표의 모든 행을 문자열로 훑어, 이 계정의 ID가 어디에도 남지 않는지 확인한다. S18-O부터는 다른 사람의 영수증 세 가지도 만들어 놓고 본다. 예외는 S18-E 탈퇴 처리 기록 하나다(ID·단계·시각만, 35일 뒤 정리).

## 명령

| RPC | 누가 | 동작 |
| --- | --- | --- |
| `request_account_deletion(request_id)` | authenticated | 위 1번. `{requested_at, purge_after}` |
| `get_account_deletion()` | authenticated | 내 대기 행: `requested_at`, `purge_after`, `restorable`. 없으면 빈 결과 |
| `cancel_account_deletion(request_id)` | authenticated | 위 3번. `{cancelled, restored[], skipped[]}`. 대기 중이 아니면 `cancelled=false` |
| `due_account_deletions(max_rows)` | service_role | 30일이 지난 계정(정리 중 멈춘 계정 포함), 오래된 순, 1~100 |
| `purge_account_data(user_id)` | service_role | 위 4-1. 대기 중이 아니면 `PT404 NOT_PENDING`, 30일 전이면 `22023 NOT_DUE` |
| `finish_account_deletion(user_id)` | service_role | Auth 사용자가 남아 있으면 `PT409 USER_NOT_DELETED` |
| `prune_account_deletion_log()` | service_role | 35일이 지난 탈퇴 처리 기록을 지우고 지운 개수를 돌려준다(S18-E) |
| `zipmori_private.reapply_account_deletion_log(exported)` | postgres(SQL Editor) | 백업 복원 뒤 재적용(아래 절). 다른 역할은 실행할 수 없다 |

- 모두 `SECURITY DEFINER`·`search_path=''`다. 사람용 명령은 anon·PUBLIC·service_role이 실행할 수 없고, 정리용 명령은 사람이 실행할 수 없다. 내부 함수는 아무도 직접 실행할 수 없다.
- 같은 계정의 요청·복구·정리는 advisory lock으로 하나씩 실행한다.
- 대기 표 `zipmori_private.account_deletions`·`account_deletion_households`와 기록 표 `account_deletion_log`는 RLS를 켜고 모든 역할의 권한을 회수했다.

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
-- 4) 하루 1회(pg_cron + pg_net, 03:30 KST). 비밀은 Vault에 두고 SQL에 쓰지 않는다.
--    확장을 켜는 명령은 RELEASE.md 3절 예약 실행 기록에 있다. 운영 프로젝트는 2026-12-15에 이 명령으로 걸었다.
--    select vault.create_secret('<ACCOUNT_PURGE_SECRET과 같은 값>', 'account_purge_secret');
select cron.schedule('account-purge', '30 18 * * *', $$
  select net.http_post(
    url := 'https://<project-ref>.supabase.co/functions/v1/account-purge',
    headers := jsonb_build_object('content-type', 'application/json',
      'x-purge-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'account_purge_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000);
$$);
-- 5) 관측: 함수 응답 {accounts, purged, files, failures[], complete}. failures에는 실패한 단계만 있다(ID·파일 이름 없음).
--    대기 수: select count(*) from zipmori_private.account_deletions;  (SQL Editor)
-- 멈춤: select cron.unschedule('account-purge');
```

- 응답은 실패가 있으면 500이다. `complete=false`이면 남은 계정은 다음 실행에서 처리한다.

## 탈퇴 처리 기록과 백업 복원 (S18-E)

백업을 복원하면 Auth를 포함한 DB 전체가 백업 시점으로 돌아간다. 그 뒤의 탈퇴 요청·복구·삭제가 사라져, 지운 계정이 다시 로그인되거나 복구한 계정이 예전 날짜에 지워질 수 있다. 이를 막으려고 탈퇴 단계마다 기록을 남기고, 복원 뒤 그 기록을 다시 적용한다(D-08, 2026-12-15 사용자 확정).

- **기록** `zipmori_private.account_deletion_log`: 계정 ID, 단계(`REQUESTED`·`CANCELLED`·`PURGED`), 시각, 요청의 삭제 예정일만 담는다. 이름·이메일·가족 공간은 없다. 대기 행을 넣을 때(요청)와 지울 때(복구 또는 정리 끝) 트리거가 남긴다.
- **보관 35일**: Supabase가 복원할 수 있는 가장 오래된 백업(Enterprise 일일 백업 30일)보다 5일 길다. 플랜을 바꿔도 고칠 필요가 없다. 플랜 밖의 백업을 더 오래 두면 이 기간도 늘려야 한다(새 마이그레이션).

### 복원 절차 (운영, 건마다 승인)

1. **복원 전**: 지금 DB에서 기록을 내려받는다. 복원은 이 표까지 덮는다. 결과에는 계정 ID가 있으므로 저장소·대화·로그에 남기지 않고, 일회용 파일로 두었다가 끝나면 지운다.
   ```sql
   select coalesce(jsonb_agg(to_jsonb(l)), '[]'::jsonb) from zipmori_private.account_deletion_log l;
   ```
2. 백업을 복원한다([배포 절차](RELEASE.md) 6절. 지금 데이터를 남기려면 새 프로젝트에 먼저 복원한다).
3. 복원된 DB에서 정리 예약을 끈다: `select cron.unschedule('account-purge');`. 예약이 켜져 있으면 재적용은 `55000 ACCOUNT_PURGE_SCHEDULED`로 거절된다(복구한 계정을 먼저 지우지 않도록).
4. 재적용(SQL Editor, postgres): `select zipmori_private.reapply_account_deletion_log('<1번 결과>'::jsonb);`. 결과는 개수만 담는다: `{imported, purge_now, withdrawn, rescheduled, rejoined}`.
5. `account-purge`를 한 번 직접 실행해 `purge_now` 계정의 Auth 사용자를 지우고, 예약을 다시 건다('정리 함수 배포·예약'의 4) SQL). 결과 개수를 운영 기록에 적는다.

### 재적용 규칙

기록을 합친 뒤, 계정마다 **마지막 단계**를 일어난 순서대로 적용한다. 두 번 실행해도 더 바뀌지 않는다.

| 마지막 단계 | 복원된 DB | 처리 |
| --- | --- | --- |
| `PURGED` | Auth 사용자가 다시 있다 | 모든 가족 공간에서 나가고 푸시 기기를 지운다. 대기 행은 바로 정리 대상이 된다(`purge_now`). Auth 사용자가 없거나 정리가 중간까지 된 계정은 `account-purge`가 마저 한다 |
| `REQUESTED` | 대기 중이 아니다 | 기록된 날짜로 다시 대기하고, 모든 가족 공간에서 나가고, 푸시 기기를 지운다(`withdrawn`) |
| `REQUESTED` | 대기 중인데 날짜가 다르다(백업 뒤 복구했다가 다시 요청) | 기록된 날짜로 바꾸고 나간다(`rescheduled`) |
| `CANCELLED` | 대기 중이다 | 복구처럼 가족 공간에 돌아가고 대기를 푼다. 30일이 지났어도 푼다(`rejoined`) |

- 가족 공간에서 나갈 때 관리자이고 다른 구성원이 있으면, 먼저 들어온 구성원에게 관리자를 넘긴다(정리 때와 같은 규칙). 백업 뒤의 관리자 넘기기는 기록에 없기 때문이다.
- **한계**:
  - 복원 전에 기록을 받지 못하면(프로젝트 전체 손실 등) 백업 뒤의 탈퇴 단계는 다시 적용할 수 없다.
  - 백업 뒤 복구하며 건너뛴 공간과 다시 요청하며 나간 공간이 다르면, 대기 행의 공간 목록은 백업 때 것이 남을 수 있다.
  - 탈퇴와 무관한 백업 뒤 변경은 복원과 함께 사라진다.

## 검증 범위

- `scripts/account-deletion-db.test.mjs`(PGlite, test:db 4):
  - 재로그인·관리자 조건, 나가기 정리, 복구·건너뜀·기한.
  - 권한: Supabase 기본 함수 권한을 흉내 낸 뒤 회수했는지.
  - QA seed 가족에서 정리한 뒤 Auth 사용자를 지우고 흔적이 없는지(예전 Storage의 `owner` 외래 키를 둔 채).
- `scripts/account-deletion-log-db.test.mjs`(PGlite, test:db 2, S18-E): 요청·복구·정리 기록과 열(ID·단계·시각·예정일만), 35일 정리, 권한. 실제 PGlite 스냅숏으로 백업을 만들고 다시 열어, 예약이 켜져 있으면 거절하는지와 다섯 경우(백업 뒤 복구·요청·복구 후 재요청·삭제·변화 없음)의 재적용, 두 번째 실행, 다시 정리를 확인한다.
- `scripts/unconsented-cleanup-db.test.mjs`(PGlite, test:db 6, S18-L-C): 기한 표시, 7일 1분 전·후, 동의·만 14세 이상·답 없음 제외, 기록 `REQUESTED`→`PURGED`, 두 번 넘기지 않음, 복구 불가, 31번 전 구성원의 관리자 넘김과 혼자 쓰던 가족 공간 삭제, 탈퇴 대기 단축, 권한.
- `scripts/account-purge.test.mjs`(하네스 6): 가짜 클라이언트로 단계 순서, 재시도, 실패 격리, 파일 목록 검사, 실행마다 기록 정리와 그 실패 보고.
- 앱 테스트: `accountDeletion`·`DeleteAccountView`·`AccountRestoreGate`, `socialAuth`의 재로그인.
- **미검증**(서버 적용·점검은 2026-12-15 통과): 실제 JWT의 `amr`, 실제 30일 정리(함수 배포·비밀·예약은 2026-12-15, 대상 0), Storage 삭제, `auth.admin.deleteUser`, 실기기 공급자 재로그인, 실제 Supabase 백업 복원 뒤 재적용과 `cron.job` 확인.
  - 서버에 예전 Storage 외래 키가 있으면, 함수 소유자(`postgres`)가 `storage.objects`를 갱신할 수 있는지 점검 SQL의 `storage_owner_ok`로 먼저 확인한다.
  - 전역 로그아웃은 갱신 토큰만 끊는다. 다른 기기에서 열려 있던 앱은 접근 토큰이 끝날 때까지(Supabase 기본 1시간) 가족이 없는 화면을 본다. 멤버십은 요청 때 이미 끝났다.
