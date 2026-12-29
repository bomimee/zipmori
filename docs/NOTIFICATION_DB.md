# 서버 알림 예약·발송 계약 (S16)

기준: `supabase/migrations/20261211001300_notifications.sql`(S16-A)과 `supabase/functions/notification-worker/`(S16-B). 화면은 없다(알림함 COM-004·알림 설정 SET-002·기기 토큰 등록은 S17). 정책은 [DECISIONS.md](DECISIONS.md)의 T-04·P-04·D-06·D-07·D-08·D-12와 S16 개발 기준을 따른다. **2026-12-15 실제 Supabase 서버에 적용했고 카탈로그 점검을 통과했다. Edge Function도 배포했고, 같은 날 함수 비밀·Vault·1분 예약을 걸었다(예약 실행 성공, [배포 절차](RELEASE.md) 3절). Expo 실제 발송은 확인하지 않았다(기기 토큰 0).** S12 소모품·S13 만료일의 예약 아웃박스와 S09~S11 할 일을 읽으므로 S15 마이그레이션 뒤에 적용한다.

## 흐름

1. **예약**: 명령이 저장과 같은 트랜잭션에서 `zipmori_private.reminders`에 알림 시각을 넣는다. 소모품(S12)·만료일(S13)은 기존 그대로이고, S16부터 할 일 회차도 트리거로 예약된다. 원본이 바뀌면 이전 대기 예약은 취소되고 새 예약이 다음 버전으로 들어간다. 지난 시각은 예약하지 않는다(D-06).
2. **처리**(`claim_due_reminders`): worker가 시각이 된 예약을 한 번만 가져가(`FOR UPDATE SKIP LOCKED`) 같은 트랜잭션에서 받는 사람마다 알림함 행 1개와 푸시 작업 1개를 만든다. 받는 사람은 이때 정하므로 제거된 구성원·좁혀진 공개 범위·꺼진 유형은 바로 빠진다.
3. **발송**(`claim_push_jobs`→Expo→`finish_push_job`): 보낼 때가 된 작업을 한 worker에게 임대(lease)하고, 보내기 직전에 다시 확인한다. 결과(Expo 티켓)를 남기고 실패는 재시도한다.
4. **영수증**(`claim_push_receipts`→Expo→`record_push_receipts`): 약 15분 뒤 Expo 영수증을 읽고 등록 해제된 기기 토큰을 끈다.
5. **관측**: 실행마다 `notification_runs`에 시작·종료·건수·오류를 남기고 `notification_queue_status`로 적체를 본다.

## 테이블

| 테이블 | 내용 | 권한 |
| --- | --- | --- |
| `zipmori_private.reminders`(변경) | 원본 종류에 `TASK` 추가, 상태에 `EXPIRED`(가구 날짜로 하루가 지나 버림) 추가. **원본·알림 시점(일 전)마다 대기 예약은 1개**(부분 유일 인덱스 `reminders_one_pending`) | 직접 권한 없음 |
| `public.notification_settings` | SET-002. 사용자당 1행: 푸시(기본 켬), 할 일·교체·만료 알림(켬), 가족 활동(끔), 방해금지(끔, 22:00~08:00, 자정 넘김 허용, 분 단위, 시작≠종료). **행이 없으면 이 기본값** | RLS. 본인 행만 읽기. 쓰기 권한 없음(S17 저장 함수) |
| `zipmori_private.push_tokens` | Expo 푸시 토큰, 사용자, 플랫폼(ios·android·web), 꺼진 시각·이유 | 직접 권한 없음(service_role 포함). S17이 등록 함수를 둔다 |
| `public.notifications` | COM-004 행: 가구, 받는 사람, 종류(`TASK`·`CONSUMABLE`·`DEADLINE`·`FAMILY`), 원본 ID(할 일 회차·소모품·만료일, 가족 활동은 없음), 예약 또는 활동 ID, 기한·며칠 전, 만든 시각, 읽은 시각. **(예약, 받는 사람)·(활동, 받는 사람) 유일**. 제목은 복사하지 않는다 | RLS. 받는 사람 본인이 **지금도 그 원본을 읽을 수 있을 때만** 읽기(`notification_visible`). 쓰기 권한 없음 |
| `zipmori_private.push_jobs` | 알림함 행마다 1개: `PENDING`(보낼 시각 대기)·`SENDING`(임대 중)·`SENT`·`FAILED`·`SKIPPED`·`CANCELLED`, 보낼 시각, 만료 시각(만든 뒤 하루), 시도 0~5, 임대 ID·기한, 이유, Expo 티켓·영수증 | 직접 권한 없음 |
| `zipmori_private.notification_runs` | 실행 로그: 시작·종료 시각, 건수 JSON, 오류(500자). 30일 지나면 지운다 | 직접 권한 없음 |

트리거:

- `reschedule_task_reminder`(할 일 회차 insert, 기한·시각·상태·삭제·규칙 변경 뒤): 회차의 알림 시각을 다시 계산한다. 같으면 그대로, 다르면 대기 예약을 취소하고 새 버전으로 넣는다(지난 시각이면 넣지 않음).
- `reschedule_task_series_reminders`(할 일 `notify`·삭제 변경 뒤): 살아 있는 모든 회차에 같은 계산을 한다.
- `cancel_removed_member_pushes`(구성원 제거 뒤): 그 가구에서 그 사람의 대기·임대 중 푸시를 바로 `CANCELLED`(`NO_ACCESS`)로 바꾼다(D-08).
- 백필: 마이그레이션할 때 기한이 있는 열린 회차를 모두 예약한다. 혹시 남아 있는 같은 원본·시점의 중복 대기 예약은 최신 버전만 남기고 먼저 취소한다.

## 알림 시각과 받는 사람

- 할 일: `notify_before`일 전(반복 규칙의 TSK005_NotifyBefore, 단일 할 일은 0)의 **기한 시각, 시각이 없으면 오전 9시**(가구 시간대). 기한 없음·완료·삭제·알림 끔(TSK002_Notify)이면 예약하지 않는다. 시작(진행 중)·제목 수정은 예약을 바꾸지 않는다. 받는 사람은 **그 할 일을 읽을 수 있는 담당자**, 담당자가 모두 빠졌으면 등록한 사람(읽을 수 있을 때), 아니면 없음(전체 발송 안 함).
- 소모품(S12 그대로): 다음 교체일 N일 전 오전 9시, 담당자→등록자(P-04).
- 만료일(S13 그대로): 만료일 N일 전 오전 9시, 읽을 수 있는 담당자→소유자.
- 가족 활동(아웃박스): 구성원 참여(`MEMBER_JOINED`)·관리자 변경(`ADMIN_TRANSFERRED`)을 **행위자를 뺀 활성 구성원 중 가족 활동 알림을 켠 사람**에게 알린다(기본 끔). 가구 생성은 표시만 한다. 하루 넘게 지난 활동은 버린다.
- 유형을 끄면 그 유형의 알림함 행과 푸시가 모두 없다. 푸시만 끄면 알림함 행은 생기고 푸시 작업은 `SKIPPED`(`PUSH_OFF`)다.

## 처리·발송 규칙

| RPC (모두 DEFINER, service_role 전용) | 동작 |
| --- | --- |
| `claim_due_reminders(now, limit 1~500)` | **S12·S13의 같은 이름 함수를 대신한다.** 시각이 된 대기 예약을 시각·ID 순으로 잠그고(다른 worker가 잡은 행은 건너뜀) 각각 `PROCESSED`(알림함 행·푸시 작업 생성)·`CANCELLED`(원본이 바뀜: 삭제, 완료, 일정 버전·시각 불일치, 가구 종료)·`EXPIRED`(알림 시각의 가구 날짜가 이미 지남)로 끝낸다. 반환: 예약 ID, 원본, 제목(민감하면 null)·`sensitive`, 기한, 며칠 전, 시각, `outcome`, 알림을 받은 사람 |
| `process_activity_outbox(now, limit 1~500)` | 처리되지 않은 활동 아웃박스 행을 한 번씩 가져가 가족 활동 알림을 만든다. 반환: 활동 ID, 가구, 종류, `PROCESSED`·`IGNORED`·`EXPIRED`, 받은 사람 |
| `fill_all_task_occurrences(limit 1~500)` | D-06 보충을 worker가 대신 한다. 반복 회차가 오늘+90일까지 채워지지 않은 가구만 앱 조회와 같은 함수로 채운다. 반환: 가구 수, 생성 수 |
| `claim_push_jobs(now, limit 1~500, lease 30~900초 기본 120)` | 보낼 시각이 된 `PENDING`과 임대가 끝난 `SENDING`(멈춘 worker)을 잠그고 다시 확인한다. 순서: 5번 시도한 작업의 임대 만료→`FAILED`(`LEASE_EXPIRED`), 하루 지남→`SKIPPED`(`STALE`), 구성원 아님·원본을 못 읽음→`CANCELLED`(`NO_ACCESS`), 원본이 바뀜→`CANCELLED`(`SOURCE_CHANGED`), 지금 받는 사람이 아님(담당 변경)→`CANCELLED`(`RECIPIENT_CHANGED`), 유형 끔→`SKIPPED`(`TYPE_OFF`), 푸시 끔→`SKIPPED`(`PUSH_OFF`), 방해금지 중→끝나는 시각으로 미룸, 켜진 기기 없음→`SKIPPED`(`NO_DEVICE`). 통과하면 새 임대 ID로 `SENDING`, 시도+1. 반환: 작업·임대·시도, 알림, 종류, 원본, 제목(민감하면 null)·`sensitive`, 기한·며칠 전·할 일 시각, 활동 종류·행위자 이름, 토큰 목록 |
| `finish_push_job(job, lease, SENT·RETRY·FAILED, tickets, error, invalid_tokens, now)` | 임대를 가진 worker만 끝낸다(아니면 `accepted=false`, 바꾸지 않음). `SENT`는 티켓을 남기고, `RETRY`는 1·5·15·60분 뒤 다시(5번째 시도 뒤에는 `FAILED`), `FAILED`는 끝. Expo가 등록 해제라고 한 토큰은 **받는 사람 본인 것만** 끈다 |
| `claim_push_receipts(now, limit)` | 보낸 지 15분~1일이고 영수증을 아직 읽지 않은 `SENT` 작업과 티켓 |
| `record_push_receipts(job, receipts, invalid_tokens, now)` | 영수증을 한 번만 남기고(두 번째는 `accepted=false`) 본인 토큰만 끈다. 보내지 않은 작업은 `PT404` |
| `start_notification_run(now)`·`finish_notification_run(run, stats, error, now)` | 실행 로그 열기·닫기(한 번만). 30일 지난 로그는 새 실행 때 지운다 |
| `notification_queue_status(now)` | 밀린 예약 수와 가장 오래된 시각, 처리 안 된 활동 수, 보낼·대기·임대 중·임대 만료 푸시 수, 최근 하루 실패 수, 마지막 실행 시작·종료·오류 |

- 방해금지(D-07)는 **알림의 가구 시간대**로 계산한다. 시작 ≤ 시각 < 종료(자정을 넘으면 시작 이후 또는 종료 이전)이면 종료 시각으로 미룬다. 알림함 행은 바로 생긴다.
- 중복 방지: 같은 예약·활동은 받는 사람마다 알림함 행 1개(유일 제약, 다시 처리해도 추가 없음), 알림함 행마다 푸시 작업 1개, 원본·시점마다 대기 예약 1개, 임대는 한 worker만. **푸시는 임대 중 worker가 멈춘 경우에만 한 번 더 갈 수 있다**(Expo가 받은 뒤 `finish_push_job` 전에 멈춤; 알림함 행은 그대로 1개).
- 민감 원본(D-12): 공개 범위가 `HOUSEHOLD`가 아닌 만료일과 그 준비 할 일은 제목 없이 넘기고, worker는 일반 문구를 쓴다. 가족 생일(S23-F)은 공개 범위와 상관없이 제목 없이 넘긴다.
- 입력 오류는 `22023 VALIDATION_ERROR`, 없는 작업은 `PT404 NOT_FOUND`. 앱(authenticated)·익명에는 실행 권한이 없다.

## Worker (Edge Function `notification-worker`)

- `worker.mts`(가져오기 없는 순수 모듈): 실행 로그 열기 → 반복 회차 보충 → 예약 처리(100개씩 최대 10번) → 가족 활동 → 푸시 임대·발송(Expo 요청당 100개, 작업 단위로 묶음)·결과 기록 → 영수증 → 주간 가족 소식(S23-J-B, 가구의 일요일 저녁. 100가구씩 최대 10번) → 냉장고 소비기한(S24-B-B, 가구의 매일 오전 9시. 100가구씩 최대 10번) → 로그 닫기. 단계가 실패하면 오류를 로그에 남기고 던진다. 로그에는 건수만 있고 토큰·제목·사람은 없다.
- 결과 판정: 기기 하나라도 받으면 `SENT`, 모두 거절되면 `FAILED`(속도 제한 `MessageRateExceeded`만 `RETRY`), 요청 자체 실패·티켓 수 불일치는 `RETRY`. `DeviceNotRegistered` 토큰은 끈다. 영수증이 아직 없거나 Expo 영수증 조회가 실패하면 다음 실행에서 다시 읽는다.
- 문구(`composePush`): 할 일 `오늘 할 일: 제목`·`오늘 07:30까지 할 일: 제목`·`3일 뒤 할 일: 제목`, 교체 `제목 교체일이 3일 남았어요.`·`오늘 제목 교체일이에요.`, 만료 `제목 만료일이 30일 남았어요.`·`오늘 제목 만료일이에요.`, 가족 `이름님이 가족에 참여했어요.`·`가족 관리자가 바뀌었어요.`. 민감 원본은 `확인할 일정이 있어요.`(제목 `일정 알림`. S23-F에서 `만료 알림`·`확인할 만료 일정이 있어요.`를 바꿨다: 이름을 숨긴 것이 생일일 수 있다)·`확인할 할 일이 있어요.`(제목·날짜 없음). 데이터에는 알림·가구 ID, 종류, 원본 ID만 넣는다(S17의 원본 이동용).
- `index.ts`(Deno): `POST`와 `x-worker-secret` 헤더가 함수 비밀 `NOTIFICATION_WORKER_SECRET`과 같을 때만 실행한다(`config.toml`의 `verify_jwt=false`). `SUPABASE_URL`·`SUPABASE_SERVICE_ROLE_KEY`는 Edge 런타임이 준다. Expo 보안 푸시를 켜면 `EXPO_ACCESS_TOKEN`을 함수 비밀로 둔다.

## 운영 명령 (비밀값 없이; 모두 사용자 승인 뒤 실행)

```bash
# 1) 마이그레이션 적용 뒤 점검 SQL: supabase/verification/s16_notification_check.sql → s16_catalog_ok = true
# 2) 함수 비밀 (값은 대화·문서·로그에 남기지 않는다)
supabase secrets set NOTIFICATION_WORKER_SECRET=<임의의 긴 값> --project-ref <project-ref>
supabase secrets set EXPO_ACCESS_TOKEN=<Expo 액세스 토큰> --project-ref <project-ref>   # Expo 보안 푸시를 쓸 때만
# 3) 배포
supabase functions deploy notification-worker --project-ref <project-ref>
```

```sql
-- 4) 1분마다 실행(pg_cron + pg_net). 비밀은 Vault에 두고 SQL에 쓰지 않는다.
--    확장을 켜는 명령은 RELEASE.md 3절 예약 실행 기록에 있다. 운영 프로젝트는 2026-12-15에 이 명령으로 걸었다.
--    select vault.create_secret('<NOTIFICATION_WORKER_SECRET과 같은 값>', 'notification_worker_secret');
select cron.schedule('notification-worker', '* * * * *', $$
  select net.http_post(
    url := 'https://<project-ref>.supabase.co/functions/v1/notification-worker',
    headers := jsonb_build_object('content-type', 'application/json',
      'x-worker-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'notification_worker_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000);
$$);
-- 5) 관측
select public.notification_queue_status();          -- service_role 또는 SQL Editor
select started_at, finished_at, stats, error from zipmori_private.notification_runs order by started_at desc limit 20;
-- 멈춤: select cron.unschedule('notification-worker');
```

- 장애 복구: worker가 멈추면 다음 실행이 임대가 끝난 작업을 다시 가져간다(최대 5번). 예약 처리는 트랜잭션이라 중간에 멈추면 아무것도 남지 않고 다음 실행이 다시 처리한다. 오래 멈췄다 돌아오면 날짜가 지난 예약은 `EXPIRED`, 하루 지난 푸시는 `STALE`로 버린다(D-06, 지난 알림 몰아 보내지 않음).
- 같은 시각에 두 worker가 돌아도 잠금 건너뛰기와 유일 제약으로 알림함은 중복되지 않는다. 실제 동시 세션은 PGlite로 재현할 수 없어 서버에서 확인해야 한다.

## 사용자 명령 (S17-A, `20261211001400_notification_inbox.sql`)

읽기는 행 정책을 따르는 INVOKER, 쓰기는 호출자 본인 행만 바꾸는 DEFINER다. 모두 authenticated만 실행한다(anon·PUBLIC·service_role 없음).

| RPC | 동작 |
| --- | --- |
| `list_notifications(household, kind ALL·TASK·CONSUMABLE·DEADLINE·FAMILY, unread_only, before_at, before_id, limit 1~50)` | INVOKER. COM004_NotificationList·Filter·ReadStatus. 그 가구에서 내 행만, `shown_at`·ID 최신순, 커서는 마지막 행의 두 값(둘 다 또는 둘 다 없음). 반환: ID, 종류, 원본 ID, 기한, 일 전, 보인 시각, 읽은 시각, 미룬 적 있음, **지금 제목**, **원본 상태**(`OPEN`·`DONE` 완료/교체/갱신됨·`SKIPPED` 넘어간 집안일(S24-F, 46번)·`DELETED` 삭제/읽을 수 없음, 가족 활동은 없음), 할 일 시각, 활동 종류·행위자 ID(이름은 앱이 구성원 목록에서 찾음). 입력 오류 `22023`, 비구성원 `42501` |
| `count_unread_notifications(household)` | INVOKER. COM004_UnreadCount: 그 가구에서 지금 보이는 내 안 읽은 행 수 |
| `mark_notifications_read(household, ids[] 1~100 또는 null)` | COM004_EVT_Open(한 행)·BTN_ReadAll(null=그 가구의 안 읽은 행 전부). 지금 보이는 내 행만, 이미 읽은 행은 시각 유지. 바꾼 행 수를 돌려준다. 원본은 바꾸지 않는다(읽음과 완료는 별도 사건) |
| `snooze_notification(notification, until 기본 하루 뒤, 30일 이내)` | COM004_BTN_Snooze(D-12). 내 행만 `snoozed_until`까지 알림함에서 빠졌다가 안 읽음으로 돌아온다(`shown_at`이 그 시각). 그 행의 푸시 작업을 그 시각으로 다시 대기시키고(시도 0, 이전 티켓·영수증은 지움) 보낼 때 S16의 재확인을 모두 거친다. 원본 기한과 다른 받는 사람은 그대로. 가족 활동 `22023 NOT_SNOOZABLE`, 완료·삭제된 원본 `PT409 SOURCE_CHANGED`, 남의 행·미룬 중·읽을 수 없음 `PT404` |
| `get_notification_settings()` | SET-002. 내 설정, 저장 전이면 기본값과 버전 0 |
| `save_notification_settings(expected_version, push, task, consumable, deadline, family, quiet, quiet_start, quiet_end)` | 토글·방해금지 저장·기본값을 모두 전체 값 저장으로 처리한다. 읽은 버전과 다르면 `PT409 SETTINGS_CHANGED`(다른 기기에서 먼저 저장), 시작=종료·초 단위 `22023 QUIET_WINDOW`, 빈 값 `22023` |
| `register_push_token(token, ios·android)` | 이 기기의 Expo 토큰(`ExponentPushToken[…]`·`ExpoPushToken[…]`, 512자 이하). 다른 계정으로 로그인한 기기면 토큰을 지금 계정으로 옮기고(이전 계정은 이 기기로 받지 않음), 꺼진 토큰은 다시 켠다 |
| `unregister_push_token(token)` | 이 기기에서 로그아웃: 내 토큰만 `SIGNED_OUT`으로 끈다. 남의 토큰은 건드리지 않고 `false` |

테이블 변경: `notifications`에 `snoozed_until`과 생성 열 `shown_at = coalesce(snoozed_until, created_at)`, 인덱스 `notifications_shown(recipient_id, household_id, shown_at desc, id desc)`. 읽기 정책은 받는 사람 본인·**미룬 시각이 지남**·지금 원본을 읽을 수 있음. 점검 SQL은 [S17 점검](../supabase/verification/s17_notification_inbox_check.sql).

**읽기 정책의 호출자 계산(S17-D, `20261216000100_notification_policy_initplan.sql`)**: `read_own_notification_settings`와 `read_own_notifications`가 `auth.uid()`를 그대로 불러, 서버 Performance Advisor가 'Auth RLS Initialization Plan' 경고 2개를 냈다(2026-12-15). 행마다 다시 계산될 수 있다는 뜻이다. 두 정책을 `alter policy`로 `(select auth.uid())`로 감싸 문장마다 한 번(init plan) 계산한다. 다른 정책은 처음부터 이 형식이었다.
- 읽는 행은 그대로다: 같은 표·SELECT·`authenticated`·조건(받는 사람 본인, 미룬 시각이 지남, 지금 원본을 읽을 수 있음).
- 로컬 검사 `scripts/notification-policy-db.test.mjs`: 적용 전후로 네 사람이 읽는 알림·설정 행이 같은지, 실행 계획에 `InitPlan`이 생기는지, public·storage의 모든 정책에 감싸지 않은 `auth.*()`·`current_setting()` 호출이 없는지 본다.
- 점검 SQL은 [S17-D 점검](../supabase/verification/s17d_notification_policy_check.sql)이다. 두 정책의 조건 전체와 역할을 비교하고, public·storage 정책의 감싸지 않은 호출을 정책 이름과 함께 센다.
- **서버 적용(2026-12-16)**: 사용자 승인 뒤 [배포 절차](RELEASE.md) 2절 24번으로 적용했다. 점검 20개는 모두 true이고, 다시 실행한 Performance Advisor의 경고는 0이다.

**고마워요(S23-D, `20261223000100_task_thanks.sql`)**: 알림 종류 `THANKS`와 `notifications.thanks_id`가 더해졌다. 예약 없이 `send_task_thanks`가 같은 트랜잭션에서 받는 사람의 알림함 행과 푸시 작업을 만든다. 유형 스위치가 없어 늘 알림함에 쌓이고, 푸시는 푸시 스위치·방해금지·보내기 전 재확인을 그대로 따른다. `list_notifications`는 종류 `THANKS`를 받고 보낸 사람을 `actor_id`로 돌려주며, `snooze_notification`은 `NOT_SNOOZABLE`로 거절한다. worker 문구는 `고마워요` / `이름님이 고마워요를 보냈어요: 제목`(민감하면 제목 없음)이다. 이전 종류의 동작은 그대로다. 자세한 내용과 적용 순서(worker 먼저)는 [고마워요 계약](THANKS_DB.md)에 있다.

**가족 생일(S23-F, `20261224000100_family_birthday.sql`)**: `claim_due_reminders`가 예약을 집기 전에 날짜가 지난 생일을 다음 해로 넘긴다(`roll_birthdays`). `reminder_recipients`는 생일이면 읽는 사람 모두에서 당사자를 뺀 목록을 준다. `notification_subject`는 생일의 제목을 주지 않는다. `list_notifications`에 `category` 열이 붙어 알림함이 '생일 12월 30일 (수)'·'지난 생일'·'삭제된 생일'로 적는다. 유형 스위치는 만료와 같은 `deadline_enabled`이고 화면 이름은 '만료·생일 알림'이다. 자세한 것은 [만료일 계약](DEADLINE_DB.md)의 '가족 생일' 절에 있다.

**주간 가족 소식(S23-J-B, `20261224000600_family_news_alerts.sql`)**: 알림 종류 `NEWS`가 더해졌다. 원본(할 일·예약·가족 활동·고마워요)과 `days_before`가 없고 `due_on`이 그 주의 월요일이며, 가구·받는 사람·주마다 하나다(`notifications_one_news_a_week`). worker의 마지막 단계 `queue_family_news`가 가구의 시간대로 일요일 19:00가 지나면 그 주에 함께 한 일이 있는 가구의 받을 사람마다 알림함 행과 푸시 작업을 같은 트랜잭션에서 만들고, 빈 주였든 아니든 그 주를 다시 보지 않게 표시한다(`zipmori_private.family_news_weeks`). 유형 스위치는 SET-002의 `news_enabled`(기본 켜짐)다. `get_notification_settings`는 이 칸을 맨 끝에 더해 10칸을 주고, 저장은 10개 값 판(`p_news_enabled`)이 더해졌으며 9개 값 판은 스위치를 그대로 두고 남는다. 읽기는 가족 모두(`notification_readable`), `list_notifications`는 `NEWS`로 거르며 제목·상태·보낸 사람이 없고, `snooze_notification`은 `NOT_SNOOZABLE`로 거절한다. worker 문구는 `주간 가족 소식` / `한 주 동안 가족이 함께 한 일을 모아 봤어요.`(이름 없음)이고, 41번이 없는 DB에서는 이 단계를 건너뛰고 `news.unavailable`을 남긴다. 이전 종류의 동작은 그대로다. 자세한 것은 [주간 가족 소식 계약](NEWS_DB.md)의 '일요일 저녁 알림' 절에 있다.

**냉장고 소비기한(S24-B-B, `20261228000300_fridge_alerts.sql`)**: 알림 종류 `FRIDGE`가 더해졌다. 원본·예약·활동·고마워요가 없고 `due_on`이 소비기한, `days_before`가 0 또는 3이며, 가구·받는 사람·날짜·며칠 전마다 하나다(`notifications_one_fridge_notice`). worker의 마지막 단계 `queue_fridge_alerts`가 가구의 시계로 오전 9시가 지나면 하루에 한 번 냉장고를 보고 받을 사람마다 알림함 행과 푸시 작업을 만든다. 본 날은 `zipmori_private.fridge_days`에 가구마다 한 줄로 남는다. 유형 스위치는 만료와 같은 `deadline_enabled`이고 화면 이름은 '만료·생일·소비기한 알림'이다. `list_notifications`의 제목은 그 날짜의 음식이 지금 무엇인지이고, 없으면 제목이 null, 상태가 `DONE`이다. `claim_push_jobs`는 그 날짜의 것이 없어졌으면 `SOURCE_CHANGED`, 알림의 날이 지났으면 `STALE`로 보내지 않는다. 미룰 수 없다. S24-J-A부터 푸시 문구는 '냉장고 알림' / '오늘까지 먹는 게 좋아요: 우유'이고 알림함의 둘째 줄은 '냉장고 · 오늘까지'다(권장 날짜도 함께 알리므로 소비기한이라고 하지 않는다). 자세한 것은 [냉장고 계약](FRIDGE_DB.md)의 '소비기한 알림' 절에 있다.

## 앱 연결 (S17-B·C)

- COM-004(`/notifications`)은 위 명령만 쓴다. 바로 완료는 원본의 기존 명령(`change_task_status`, 소모품은 지금 회차·다음 교체일을 다시 읽어 `replace_consumable`)을 부르고 성공하면 읽음 처리한다. 홈의 알림 버튼은 안 읽은 수를 보여 준다. SET-002(`/notifications/settings`)는 설정 전체를 읽은 버전과 함께 저장한다.
- 기기 토큰: 허용된 기기는 로그인할 때·OS 토큰이 바뀔 때 `register_push_token`을 부르고, 토큰을 기기 보안 저장소에 둔다(로그에 남기지 않음). 로그아웃은 `unregister_push_token`을 먼저 부른 뒤 세션을 지운다. 웹은 푸시가 없다.
- 푸시 데이터(S16 worker): `notificationId`, `householdId`, `kind`, 원본이 있으면 `subjectId`만 보낸다. 앱은 형식을 확인한 뒤 가구 소속을 새 목록으로 확인하고 원본 상세를 연다. 제목은 데이터에 없다.

## 검증과 서버 적용 전 조건

로컬: `scripts/notification-db.test.mjs`(PGlite, worker 모듈은 가짜 Expo·가짜 클라이언트로 실제 함수 호출)와 S12·S13 테스트(`claim_due_reminders` 새 동작). 결과는 [상태 파일](../PROJECT_STATE.md)을 따른다.

서버 적용은 외부 반영이라 사용자 승인 후 진행한다. S15까지 적용·점검한 뒤 `20261211001300`을 적용하고 [S16 점검 SQL](../supabase/verification/s16_notification_check.sql)이 `s16_catalog_ok=true`를 반환해야 한다(S12·S13 점검 SQL도 계속 true). 함수 배포·비밀·Cron은 2026-12-15에 했다. Expo 실제 발송·기기 토큰(S17)·서버 시계 기준 날짜 경계·실제 동시 worker는 아직 확인하지 않았다.
