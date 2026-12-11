# 할 일 데이터 계약 (S09·S10)

기준: `supabase/migrations/20261211000500_tasks.sql`(S09)과 `20261211000600_task_steps.sql`(S10 세부 단계). 화면 TSK-001~004와 TC-011·TC-012가 대상이다. 정책은 [DECISIONS.md](DECISIONS.md)의 P-02·P-03·P-07·P-08·D-04·D-10·D-11과 S09·S10 개발 기준을 따른다. **로컬 구현·검증 기준이며 실제 Supabase 서버에는 아직 적용하지 않았다.** 물건 연결이 `public.items`를 참조하므로 S07 물건 마이그레이션 뒤에, S10은 S09 바로 뒤에 적용한다.

## 구조

원본(`tasks`)과 회차(`task_occurrences`)를 나눈다(P-07). 단일 할 일은 원본 1개·회차 1개다. 반복(S11)은 원본에 규칙을 더하고 회차를 늘리며 이 계약은 바꾸지 않는다. 화면과 명령은 **회차 id**로 할 일을 가리킨다.

| 테이블 | 내용 |
| --- | --- |
| `public.tasks` | 원본: `title`(1~100자), `description`(≤1000), `priority`(`LOW`·`NORMAL`·`HIGH`), `notify`(S16에서 사용), `item_id`(같은 가구 물건, 복합 FK), 작성·수정자, `deleted_at` |
| `public.task_occurrences` | 회차: `due_date`(가구 날짜), `due_time`(가구 현지 시각, 날짜 없이 불가), `status`(`READY`·`IN_PROGRESS`·`DONE`), 시작·완료 시각과 사람, `version`, `deleted_at`. `DONE`과 `completed_at`은 항상 함께 있다 |
| `public.task_assignees` | 회차별 담당자. `(household_id, user_id)` 복합 FK로 같은 가구 구성원만 들어간다 |
| `public.task_events` | 상태 이력(TSK003_History): `CREATED`·`UPDATED`·`STARTED`·`COMPLETED`·`REOPENED`·`DELETED`·`UNASSIGNED`와 `detail`. S10이 단계 이력 6종을 더한다 |
| `public.task_steps` | S10 세부 단계. 아래 [세부 단계](#세부-단계-s10) 절 |

- RLS는 조회만 허용하며 직접 INSERT/UPDATE/DELETE 권한은 없다. 쓰기는 RPC만 사용한다. 삭제는 논리 삭제다(P-08).
- **공개 범위 한 곳**: 원본·회차 정책과 모든 쓰기의 회차 잠금(`lock_task_occurrence`)은 `zipmori_private.task_visible(household, task)`만 거친다. 담당자·이력 정책은 보이는 회차를 통해 따라온다. 지금은 활성 구성원 전체가 본다(P-02). S13 민감 원본(D-10·D-11)은 이 함수만 좁히면 읽기·명령에 함께 적용된다. 테스트가 이 함수를 바꿔 숨긴 할 일의 조회·이력·상태 변경·수정·삭제가 모두 `PT404`인지 확인한다.
- **기한 지남(OVERDUE)은 저장하지 않는다.** `task_overdue`가 가구 시간대(D-04, 기본 Asia/Seoul)로 계산한다. 완료가 아니고, 기한 날짜가 오늘 전이거나 오늘이면서 시각이 지난 경우다. 상태와 별도 표시로만 쓴다.

## RPC

| RPC | 보안 | 동작 |
| --- | --- | --- |
| `create_task(request, household, title, description, priority, due_date, due_time, assignees uuid[], item, notify)` | DEFINER | 담당자 중복 제거·정렬 후 원본·회차·담당자·`CREATED` 이력 저장. `{household_id, task_id, occurrence_id, version:1}` |
| `update_task(request, household, occurrence, expected_version, …같은 필드)` | DEFINER | 버전 확인 후 전체 값 교체. `UPDATED` 이력에 바뀐 필드와 추가·제외 담당자 기록 |
| `change_task_status(request, household, occurrence, START\|COMPLETE\|REOPEN)` | DEFINER | 버전이 아니라 현재 상태로 판단한다. 다른 곳의 수정이 완료를 막지 않고 버전은 올린다. 완료 취소는 시작 기록이 있으면 진행 중, 없으면 예정으로 돌린다. S10부터 삭제되지 않은 미완료 단계가 하나라도 있으면 완료를 `PT409 STEPS_REMAINING`으로 거절한다(P-03) |
| `delete_task(request, household, occurrence, expected_version)` | DEFINER | 회차와 원본을 함께 논리 삭제하고 `DELETED` 이력을 남긴다 |
| `list_tasks(household, view, period, status, assignee, query, after_due_date, after_due_time, after_id, limit)` | INVOKER | 아래 목록 규칙 |
| `get_task(household, occurrence)` | INVOKER | 상세 필드, 연결 물건 이름, 담당자, 기한 지남, 시작·완료 기록, 단계 수·완료 단계 수(S10) |
| `list_task_events(household, occurrence, limit≤50)` | INVOKER | 최신 이력부터 |

목록 규칙(TSK-001):

- `view`: `MY`(내가 담당), `SHARED`(담당자 2명 이상), `ALL`. `assignee`로 특정 담당자를 더 거른다.
- `period`: `TODAY`(오늘 기한)·`WEEK`(오늘~6일 뒤)는 **기한 지난 미완료를 항상 포함**한다. `ALL`은 기한 없는 할 일도 포함한다.
- `status`: `ALL`·`READY`·`IN_PROGRESS`·`DONE`·`OVERDUE`(기한 지남만).
- 검색은 제목·설명 부분 일치(대소문자 무시)다.
- 정렬은 `(기한 날짜, 시각, id)`이며 날짜 없음은 `infinity`, 시각 없음은 `24:00`으로 본다. 그래서 같은 날 시각 있는 일이 앞에 오고 기한 없는 일은 끝에 온다. 커서도 같은 키를 쓴다. 행마다 필터 기준 `total_count`와 S10의 `step_count`·`done_step_count`를 준다.

쓰기는 S06~S08과 같이 가구 행 잠금 → 권한 → 영수증 재시도 → 회차 잠금 → 버전·상태 → 담당자·물건 확인 순서다. 같은 요청 UUID는 같은 영수증을 돌려주고, 다른 입력이면 `PT409 CONFLICT`다. 오류: `22023 VALIDATION_ERROR`·`ASSIGNEE_REQUIRED`·`ASSIGNEE_NOT_MEMBER`, `PT404 NOT_FOUND`·`ITEM_NOT_FOUND`, `PT409 TASK_CHANGED`·`ALREADY_STARTED`·`ALREADY_DONE`·`NOT_DONE`, `42501`, `28000`.

구성원 제거: `household_memberships.removed_at`이 채워지면 트리거가 그 사람을 **완료되지 않은** 회차의 담당자에서 한 번에 빼고, 회차 버전을 올리며 `UNASSIGNED` 이력(`reason: MEMBER_REMOVED`)을 남긴다. 완료 회차의 담당 기록은 이력으로 남긴다. 담당자가 0명이 된 할 일은 목록에 남고, 수정하려면 담당자를 다시 골라야 한다.

## 앱

- API·검증: `src/features/tasks/tasks.ts`. 가구 날짜 계산은 `src/shared/dates.ts`(`householdToday`·`addDays`·`isCalendarDate`·`isClockTime`)를 물건과 함께 쓴다.
- 입력 기본값(개발 채택): 기한 날짜는 오늘, 담당자는 작성자 본인이다. 시각은 비워 둘 수 있다.
- 기한 표시: `오늘 09:30`·`내일`·`어제`·`12월 24일 (목)`, 다른 해는 연도를 붙인다. 기한 지남은 `예정 · 기한 지남`처럼 상태 옆에 붙인다.
- 화면(S09-B): TSK-001 `TaskList`(할 일 탭): 목록 구분(내/공동/전체), 필터(기간·상태·담당자), 검색, 할 일 수, 더 보기, 행마다 기한·상태(기한 지남)·담당 요약·높은 우선순위와 완료되지 않은 할 일의 `바로 완료`. TSK-002 `TaskForm`: 이름, 담당자 여러 명 선택(활성 구성원, 나 먼저), 기한·시간, 우선순위, 관련 물건(ITM-001 선택 모드), 설명, 알림. 저장 실패 후 같은 입력은 같은 요청 UUID로 다시 보낸다. 서버가 탈퇴한 담당자를 거절하면 구성원 목록을 다시 읽고 그 사람을 `(가족 공간에서 나감)`으로 보여 줘 뺄 수 있게 한다. 수정 충돌은 최신 내용 다시 불러오기를 요구한다. TSK-003 `TaskDetail`: 상태·기한·우선순위·담당·시작/완료 기록, 상태에 맞는 시작·완료·완료 취소, 담당 변경(담당자만 바꾼 수정), 수정, 관련 물건 열기, 이력, 삭제 확인. 다른 곳에서 먼저 완료·삭제된 경우 안내 후 다시 읽는다.
- 구성원 표시는 프로필이 생길 때까지 `나` 또는 `구성원` + 계정 id 앞 8자다(`src/features/household/members.ts`, 물건 상세의 마지막 확인자와 공통). 이력 시각은 가구 시간대로 표시한다.
- 경로: 할 일 탭(`/tasks`), `/tasks/[id]`(회차 id), `/tasks/new?item=`, `/tasks/edit?id=`. 물건 상세(ITM-003)의 `이 물건 관련 할 일 추가`가 물건을 미리 연결해 등록을 연다. 연결한 물건이 삭제되면 상세는 삭제됐다고 표시하고(물건 RLS가 삭제된 이름을 숨긴다), 수정·담당 변경 저장 시 연결이 풀린다.

## 세부 단계 (S10)

TSK-004와 TC-012의 계약이다. 단계는 **회차**에 속한다(P-07: 완료 이력이 회차별이므로 S11 반복은 새 회차에 단계를 복사한다).

`public.task_steps`: `title`(1~100자), `description`(≤1000), `assignee_id`(NULL이면 상위 할 일의 담당자와 같음, 값이 있으면 같은 가구 구성원만, 복합 FK), `position`(삭제되지 않은 단계 안에서 1..n, 부분 유일 인덱스), 완료 시각·사람, `version`, 작성·수정자, `deleted_at`(논리 삭제). RLS는 조회만 허용하며 보이는 회차를 통해 공개 범위를 따른다. 회차당 삭제되지 않은 단계는 **최대 50개**다.

| RPC | 보안 | 동작 |
| --- | --- | --- |
| `add_task_step(request, household, occurrence, title, description, assignee)` | DEFINER | 맨 뒤에 추가. 51번째는 `22023 STEP_LIMIT` |
| `update_task_step(request, household, step, expected_version, title, description, assignee)` | DEFINER | 단계 버전 확인(`STEP_CHANGED`). 완료한 단계는 `STEP_DONE`(완료 취소 후 수정) |
| `change_task_step(request, household, step, COMPLETE\|REOPEN)` | DEFINER | 현재 상태로 판단(`STEP_ALREADY_DONE`·`STEP_NOT_DONE`). 예정(READY)인 상위 할 일은 첫 단계 완료 때 진행 중으로 바뀌고 `STARTED` 이력에 `step_id`가 남는다. 상위 완료는 하지 않는다. 응답에 `parent_status`와 진행률 |
| `delete_task_step(request, household, step, expected_version)` | DEFINER | 논리 삭제 후 남은 단계 순서를 1..n으로 다시 매긴다 |
| `reorder_task_steps(request, household, occurrence, step_ids uuid[])` | DEFINER | 삭제되지 않은 단계 **전체**의 새 순서. 집합이 다르면(다른 곳에서 추가·삭제) `PT409 STEPS_CHANGED`, 중복은 `22023` |
| `list_task_steps(household, occurrence)` | INVOKER | `id, title, description, assignee_id, step_position, completed_at, completed_by, version` 순서대로 |

- 모든 단계 명령은 회차 잠금(`lock_task_occurrence`, 공개 범위 함수 포함)을 거친다. 상위가 완료(`DONE`)면 추가·수정·완료·완료 취소·삭제·순서 변경을 `PT409 PARENT_DONE`으로 거절한다. 상위 완료를 취소한 뒤 바꾼다.
- 단계 변경은 회차 `version`을 올리지 않는다(열린 할 일 수정 화면을 낡게 만들지 않음). 단계마다 자기 `version`이 있다. 첫 단계 완료로 인한 자동 시작만 회차 버전을 올린다.
- 이력 `STEP_ADDED`·`STEP_UPDATED`(바뀐 필드)·`STEP_COMPLETED`·`STEP_REOPENED`·`STEP_DELETED`·`STEPS_REORDERED`는 `detail.step_id`와 제목을 남긴다.
- 구성원 제거 트리거는 미완료 단계의 담당도 비우고(NULL=상위 담당으로 돌아감) `step_id`가 있는 `UNASSIGNED` 이력을 남긴다. 완료 단계의 기록은 보존한다.
- 진행률: 단계 0개는 표시하지 않는다(N/A). 미완료 단계가 남으면 상위 완료 불가, 전 단계 완료 후에도 상위 완료는 사용자가 직접 누른다(P-03).

앱(S10): `tasks.ts`의 단계 래퍼·검증·`progressText`·`stepsRemaining`·`moveStep`, `useTaskSteps`, TSK-004 `TaskSteps`(`/tasks/steps?id=` 회차 id). 화면은 진행률, 단계별 완료·완료 취소·위로/아래로·수정(미완료만)·삭제(진행률 영향 확인), 추가(이름·담당(기본 상위 담당과 같음)·설명), 전 단계 완료 시 `할 일 완료` 확인 카드, 완료된 할 일의 잠금 안내를 보여 준다. 순서·단계 충돌과 다른 곳의 상위 완료는 안내 후 다시 읽는다. TSK-003은 진행률 줄, 남은 단계 안내와 완료 버튼 비활성, `세부 단계` 버튼을 더하고, TSK-001 목록은 단계가 있는 할 일에 `바로 완료`를 두지 않고 `단계 d/t`를 보여 준다.

## 검증과 서버 적용 전 조건

로컬: `scripts/{task-db,step-db}.test.mjs`(PGlite)와 `src/features/tasks/__tests__/`. 결과는 [상태 파일](../PROJECT_STATE.md)을 따른다. PGlite는 단일 세션이라 **별도 세션의 동시 완료 경쟁은 검증하지 않았다.** 두 번째 완료 거절(`ALREADY_DONE`)과 오래된 버전 수정 거절은 순차 실행으로 확인했다.

서버 적용은 외부 반영이라 사용자 승인 후 진행한다. S07 물건 마이그레이션 다음에 적용하고 실제 객체·이력을 먼저 대조한다. 적용 후 [점검 SQL](../supabase/verification/s09_task_check.sql)이 `s09_catalog_ok=true`를 반환해야 한다. 기준은 함수 14/14(DEFINER 여부·`search_path`·authenticated 실행·anon/PUBLIC 불가), 테이블 4/4(RLS·SELECT 전용·정책 1개), 복합 FK·검사 제약 7개, 구성원 제거 트리거, 이력 1건·로컬 MD5 `015c58ba5d7dc9dce6114b05a5c28328`·30926바이트 일치다. 실제 JWT·PostgREST 경로, 서버 시계 기준 기한 지남, 두 계정 격리는 별도 확인이 필요하다.

S10은 S09 적용·점검 뒤에 적용한다. 적용 후 [S10 점검 SQL](../supabase/verification/s10_step_check.sql)이 `s10_catalog_ok=true`를 반환해야 한다. 기준은 함수 16/16(단계 RPC 6개, 다시 만든 `list_tasks`·`get_task`·`change_task_status`, 비공개 보조 함수 6개와 트리거 함수의 DEFINER 여부·`search_path`·실행 권한), 바뀐 동작 표지(`list_tasks`의 `step_count` 반환, `change_task_status`의 `STEPS_REMAINING`, 트리거의 단계 담당 해제, 이력 종류 검사 제약의 `STEPS_REORDERED`), `task_steps`의 RLS·SELECT 전용·정책·제약, 이력 1건·로컬 MD5 `993895cb3dd37a489473572e378333ab`·31740바이트 일치다. 별도 세션에서 두 사람이 같은 단계를 동시에 완료하거나 순서를 바꾸는 경쟁은 PGlite로 검증하지 않았다.
