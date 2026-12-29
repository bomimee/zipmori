# 할 일 데이터 계약 (S09~S11, S23-H·K)

기준: `supabase/migrations/20261211000500_tasks.sql`(S09), `20261211000600_task_steps.sql`(S10 세부 단계), `20261211000700_task_repeat.sql`(S11 반복), `20261224000300_task_rotation.sql`(S23-H 돌아가며 맡기), `20261224000700_task_pictures.sql`(S23-K 그림). 화면 TSK-001~005와 TC-011~013이 대상이다. 정책은 [DECISIONS.md](DECISIONS.md)의 P-02·P-03·P-07·P-08·D-04·D-05·D-06·D-10·D-11과 S09~S11 개발 기준을 따른다. **2026-12-15 실제 Supabase 서버에 적용했고 카탈로그 점검을 통과했다. 실제 JWT·별도 세션 서비스 검증은 남아 있다.** 물건 연결이 `public.items`를 참조하므로 S07 물건 마이그레이션 뒤에, S10·S11은 S09 뒤에 순서대로 적용한다.

## 구조

원본(`tasks`)과 회차(`task_occurrences`)를 나눈다(P-07). 단일 할 일은 원본 1개·회차 1개다. 반복(S11)은 원본에 규칙을 더하고 회차를 늘리며 이 계약은 바꾸지 않는다. 화면과 명령은 **회차 id**로 할 일을 가리킨다.

| 테이블 | 내용 |
| --- | --- |
| `public.tasks` | 원본: `title`(1~100자), `description`(≤1000), `priority`(`LOW`·`NORMAL`·`HIGH`), `notify`(S16에서 사용), `item_id`(같은 가구 물건, 복합 FK), `picture`(S23-K 그림 이름, 아래 [그림](#그림-s23-k) 절), 작성·수정자, `deleted_at` |
| `public.task_occurrences` | 회차: `due_date`(가구 날짜), `due_time`(가구 현지 시각, 날짜 없이 불가), `status`(`READY`·`IN_PROGRESS`·`DONE`·`SKIPPED`), 시작·완료·넘어간 시각과 사람, `version`, `deleted_at`. `DONE`과 `completed_at`, `SKIPPED`와 `skipped_at`은 항상 함께 있다(S24-F, 아래 [넘어감과 지난 기록](#넘어감과-지난-기록-s24-f) 절) |
| `public.task_assignees` | 회차별 담당자. `(household_id, user_id)` 복합 FK로 같은 가구 구성원만 들어간다 |
| `public.task_events` | 상태 이력(TSK003_History): `CREATED`·`UPDATED`·`STARTED`·`COMPLETED`·`REOPENED`·`DELETED`·`UNASSIGNED`와 `detail`. S10이 단계 이력 6종을 더한다 |
| `public.task_steps` | S10 세부 단계. 아래 [세부 단계](#세부-단계-s10) 절 |
| `public.task_rules` | S11 반복 규칙 버전. 아래 [반복](#반복-s11) 절. 회차에는 `rule_id`·`scheduled_date`(규칙이 정한 날짜)가 붙는다 |

- RLS는 조회만 허용하며 직접 INSERT/UPDATE/DELETE 권한은 없다. 쓰기는 RPC만 사용한다. 삭제는 논리 삭제다(P-08).
- **공개 범위 한 곳**: 원본·회차 정책과 모든 쓰기의 회차 잠금(`lock_task_occurrence`)은 `zipmori_private.task_visible(household, task)`만 거친다. 담당자·이력 정책은 보이는 회차를 통해 따라온다. 지금은 활성 구성원 전체가 본다(P-02). S13 민감 원본(D-10·D-11)은 이 함수만 좁히면 읽기·명령에 함께 적용된다. 테스트가 이 함수를 바꿔 숨긴 할 일의 조회·이력·상태 변경·수정·삭제가 모두 `PT404`인지 확인한다.
- **기한 지남(OVERDUE)은 저장하지 않는다.** `task_overdue`가 가구 시간대(D-04, 기본 Asia/Seoul)로 계산한다. 완료도 넘어감도 아니고, 기한 날짜가 오늘 전이거나 오늘이면서 시각이 지난 경우다. 상태와 별도 표시로만 쓴다.

## RPC

| RPC | 보안 | 동작 |
| --- | --- | --- |
| `create_task(request, household, title, description, priority, due_date, due_time, assignees uuid[], item, notify)` | DEFINER | 담당자 중복 제거·정렬 후 원본·회차·담당자·`CREATED` 이력 저장. `{household_id, task_id, occurrence_id, version:1}` |
| `update_task(request, household, occurrence, expected_version, …같은 필드)` | DEFINER | 버전 확인 후 전체 값 교체. `UPDATED` 이력에 바뀐 필드와 추가·제외 담당자 기록 |
| `change_task_status(request, household, occurrence, START\|COMPLETE\|REOPEN\|SKIP)` | DEFINER | 버전이 아니라 현재 상태로 판단한다. 다른 곳의 수정이 완료를 막지 않고 버전은 올린다. 완료 취소는 시작 기록이 있으면 진행 중, 없으면 예정으로 돌린다. S10부터 삭제되지 않은 미완료 단계가 하나라도 있으면 완료를 `PT409 STEPS_REMAINING`으로 거절한다(P-03) |
| `delete_task(request, household, occurrence, expected_version)` | DEFINER | 회차와 원본을 함께 논리 삭제하고 `DELETED` 이력을 남긴다. S11부터 반복 회차는 그 회차만 지우고 반복은 계속된다 |
| `list_tasks(household, view, period, status, assignee, query, after_due_date, after_due_time, after_id, limit)` | INVOKER | 아래 목록 규칙 |
| `get_task(household, occurrence)` | INVOKER | 상세 필드, 연결 물건 이름, 담당자, 기한 지남, 시작·완료 기록, 단계 수·완료 단계 수(S10), 반복 규칙 `repeat`(S11) |
| `list_task_events(household, occurrence, limit≤50)` | INVOKER | 최신 이력부터 |
| `list_item_tasks(household, item, limit 1~50, 기본 20)` | INVOKER | S19-D(QA-02, ITM003_LinkedTasks). 아래 물건 연관 할 일 규칙 |

목록 규칙(TSK-001):

- `view`: `MY`(내가 담당), `SHARED`(담당자 2명 이상), `ALL`. `assignee`로 특정 담당자를 더 거른다.
- `period`: `TODAY`(오늘 기한)·`WEEK`(오늘~6일 뒤)는 **기한 지난 미완료를 항상 포함**한다. `ALL`은 기한 없는 할 일도 포함한다.
- `status`: `ALL`·`READY`·`IN_PROGRESS`·`DONE`·`OVERDUE`(기한 지남만).
- 검색은 제목·설명 부분 일치(대소문자 무시)다.
- 정렬은 `(기한 날짜, 시각, id)`이며 날짜 없음은 `infinity`, 시각 없음은 `24:00`으로 본다. 그래서 같은 날 시각 있는 일이 앞에 오고 기한 없는 일은 끝에 온다. 커서도 같은 키를 쓴다. 행마다 필터 기준 `total_count`와 S10의 `step_count`·`done_step_count`, S11의 `repeating`(활성 반복 규칙 있음)을 준다.
- S24-I(47번): 반복 회차는 오늘 뒤의 예정(READY) 것을 집안일마다 다음 1건만 준다. 자세한 규칙은 '반복하는 집안일 한 줄' 절에 있다. 47번 전의 서버는 S11의 규칙이다: `전체 기간`에서 오늘~6일 뒤의 예정 회차를 모두 주고, 그 기간에 없으면 다음 예정 회차 1건을 준다.

물건 연관 할 일 규칙(ITM-003, S19-D):

- 그 물건에 연결된 할 일마다 한 줄이다. 대표 회차는 가장 가까운 미완료 회차(기한 지난 회차가 먼저, 날짜 없음은 끝)이고, 모든 회차가 완료면 마지막으로 완료한 회차다. 반복 할 일도 한 줄이며 다음 회차로 넘어간다.
- 정렬: 미완료 먼저 `(기한 날짜, 시각)`(없음은 `infinity`·`24:00`), 그다음 완료를 최근 완료 순으로. 행마다 상태·기한·기한 지남·담당자·`repeating`·`completed_at`과 전체 할 일 수 `total_count`를 준다.
- 가구 구성원이 아니면 `42501 FORBIDDEN`, 이 가구의 살아 있는 물건이 아니면(삭제·다른 가구) `PT404 NOT_FOUND`, 인자가 비거나 limit이 범위 밖이면 `22023 VALIDATION_ERROR`.
- INVOKER라 S09 정책(삭제된 할 일·회차 숨김)과 S12 `task_visible`(볼 수 없는 만료일의 준비 할 일 숨김, 관리자 포함)이 그대로 적용되고 `total_count`에도 세지 않는다. `tasks (household_id, item_id)` 부분 인덱스(`tasks_by_item`)를 쓴다. 반복 회차 보충은 하지 않으므로(STABLE) 앱이 먼저 `fill_task_occurrences`를 부른다.

쓰기는 S06~S08과 같이 가구 행 잠금 → 권한 → 영수증 재시도 → 회차 잠금 → 버전·상태 → 담당자·물건 확인 순서다. 같은 요청 UUID는 같은 영수증을 돌려주고, 다른 입력이면 `PT409 CONFLICT`다. 오류: `22023 VALIDATION_ERROR`·`ASSIGNEE_REQUIRED`·`ASSIGNEE_NOT_MEMBER`, `PT404 NOT_FOUND`·`ITEM_NOT_FOUND`, `PT409 TASK_CHANGED`·`ALREADY_STARTED`·`ALREADY_DONE`·`NOT_DONE`, `42501`, `28000`.

구성원 제거: `household_memberships.removed_at`이 채워지면 트리거가 그 사람을 **완료되지 않은** 회차의 담당자에서 한 번에 빼고, 회차 버전을 올리며 `UNASSIGNED` 이력(`reason: MEMBER_REMOVED`)을 남긴다. 완료 회차의 담당 기록은 이력으로 남긴다. 담당자가 0명이 된 할 일은 목록에 남고, 수정하려면 담당자를 다시 골라야 한다.

고마워요(S23-D): 끝낸 할 일에 다른 가족이 보내는 고마워요는 할 일과 별개의 기록이다([고마워요 계약](THANKS_DB.md)). 회차의 버전·상태·이력은 바뀌지 않고, 완료 취소도 고마워요를 지우지 않는다. 회차를 지우면 그 고마워요는 보이지 않는다.

## 앱

- API·검증: `src/features/tasks/tasks.ts`. 가구 날짜 계산은 `src/shared/dates.ts`(`householdToday`·`addDays`·`isCalendarDate`·`isClockTime`)를 물건과 함께 쓴다.
- 입력 기본값(개발 채택): 기한 날짜는 오늘, 담당자는 작성자 본인이다. 시각은 비워 둘 수 있다.
- 기한 표시: `오늘 09:30`·`내일`·`어제`·`12월 24일 (목)`, 다른 해는 연도를 붙인다. 기한 지남은 `예정 · 기한 지남`처럼 상태 옆에 붙인다.
- 화면(S09-B, 목록은 S24-F에서 아래 '넘어감과 지난 기록' 절로 바뀌었다): TSK-001 `TaskList`(할 일 탭): 목록 구분(내/공동/전체), 필터(기간·상태·담당자), 검색, 할 일 수, 더 보기, 행마다 기한·상태(기한 지남)·담당 요약·높은 우선순위와 완료되지 않은 할 일의 `바로 완료`. TSK-002 `TaskForm`: 이름, 담당자 여러 명 선택(활성 구성원, 나 먼저), 기한·시간, 우선순위, 관련 물건(ITM-001 선택 모드), 설명, 알림. 저장 실패 후 같은 입력은 같은 요청 UUID로 다시 보낸다. 서버가 탈퇴한 담당자를 거절하면 구성원 목록을 다시 읽고 그 사람을 `(가족 공간에서 나감)`으로 보여 줘 뺄 수 있게 한다. 수정 충돌은 최신 내용 다시 불러오기를 요구한다. TSK-003 `TaskDetail`: 상태·기한·우선순위·담당·시작/완료 기록, 상태에 맞는 시작·완료·완료 취소, 담당 변경(담당자만 바꾼 수정), 수정, 관련 물건 열기, 이력, 삭제 확인. 다른 곳에서 먼저 완료·삭제된 경우 안내 후 다시 읽는다.
- 구성원 표시는 프로필이 생길 때까지 `나` 또는 `구성원` + 계정 id 앞 8자다(`src/features/household/members.ts`, 물건 상세의 마지막 확인자와 공통). 이력 시각은 가구 시간대로 표시한다.
- 경로: 할 일 탭(`/tasks`), `/tasks/[id]`(회차 id), `/tasks/new?item=`, `/tasks/edit?id=`. 물건 상세(ITM-003)의 `연관 할 일` 카드(`ItemTasks.tsx`, S19-D)가 그 물건의 할 일을 `상태 · 기한 · 담당 · 반복`으로 보여 주고 행을 누르면 TSK-003을 연다. 20개보다 많으면 나머지 수를 알리고 할 일 탭에서 찾게 한다. 카드의 `이 물건 관련 할 일 추가`가 물건을 미리 연결해 등록을 연다. 읽기 전에 `fill_task_occurrences`를 부르고(실패해도 목록은 보임), 상세를 다시 읽을 때(화면 복귀·위치 변경 등) 함께 다시 읽는다. 연결한 물건이 삭제되면 상세는 삭제됐다고 표시하고(물건 RLS가 삭제된 이름을 숨긴다), 수정·담당 변경 저장 시 연결이 풀린다.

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

## 반복 (S11)

TSK-005와 TC-013의 계약이다(S11-A 데이터·명령, S11-B 화면). 반복은 원본(`tasks`)에 붙는 **규칙 버전**(`task_rules`)으로 저장하고, 규칙이 실제 회차를 만든다(P-07). 날짜 계산은 서버 함수 `zipmori_private.rule_dates` 하나뿐이며 미리보기와 생성이 같이 쓴다. 그래서 미리보기와 실제 회차 날짜가 다를 수 없다.

규칙 버전: `frequency`(`DAILY`·`WEEKLY`·`MONTHLY`), `interval_count`(1~365), `weekdays`(ISO 1=월~7=일, 주 반복만, 1개 이상), `day_of_month`(1~31, 월 반복만), `starts_on`(시작일이자 간격의 기준), `end_date`(포함, NULL=종료 없음), `cutoff`(뒤 버전·중지로 끝난 첫 날짜), `assignees`·`due_time`(S11은 고정 배정(FIXED)뿐이었고, S23-H가 돌아가며 맡기를 더했다: 아래 '돌아가며 맡기' 절), 단계 템플릿 `steps`, `notify_before`(0~30일, S16에서 사용), `generated_through`(생성을 마친 날짜). 할 일마다 활성 버전(`cutoff` 없음)은 하나다.

- 날짜 규칙: 매일은 시작일부터 n일마다. 매주는 월~일 주 단위로, 시작일이 속한 주부터 n주마다 고른 요일. 매월은 시작 달부터 n개월마다 고른 날짜이며 그 날짜가 없는 달은 말일, 다음 달은 다시 원래 날짜다(D-05: 1/31→2/28·2/29→3/31). 시작일 전·종료일 뒤는 만들지 않는다.
- 회차 슬롯: 회차는 `(rule_id, scheduled_date)`가 유일하다(삭제된 회차 포함). 같은 날짜를 두 번 만들 수 없고, 지운 회차는 같은 버전이 다시 만들지 않는다. 생성은 규칙 행을 잠그고 `on conflict do nothing`으로 넣어 여러 요청이 겹쳐도 한 번만 생긴다.
- 생성 범위(D-06): 처음 저장하면 오늘(가구 날짜)부터 90일 뒤까지 만든다. 시작일이 지난 날짜여도 오늘 이전은 소급하지 않는다. 이후 `fill_task_occurrences(household, through)`가 오늘+90일(요청 시 최대 1년)까지 빠진 날짜를 채운다. 오래 채우지 못한 구간도 같은 방법으로 빠짐없이 채운다. 생성 회차는 규칙의 담당자 중 **활성 구성원**과 단계 템플릿(미완료)을 받고, 생성 자체는 이력을 남기지 않는다.

| RPC | 보안 | 동작 |
| --- | --- | --- |
| `set_task_repeat(request, household, occurrence, expected_version, frequency, interval, weekdays int[], day_of_month, end_date, notify_before)` | DEFINER | 회차 버전 확인 후, **이 회차부터** 규칙을 적용한다. 시작일=이 회차의 예정일(없으면 기한 날짜, 없으면 `DUE_DATE_REQUIRED`). 이 회차의 활성 담당자·시각·단계가 규칙 값이 된다(담당 0명이면 `ASSIGNEE_REQUIRED`). 기존 버전은 그 날짜에서 끝나고, 그 날짜 이후 **손대지 않은** 회차(예정 상태이고 자동 담당 해제 외 이력이 없음)는 지운 뒤 새 규칙으로 다시 만든다. 완료·진행 중·수정·단계가 있는 회차와 이 회차는 남아 새 버전에 붙는다. `frequency`가 NULL이면 **이 회차 다음부터** 반복을 멈추고(다른 값도 모두 NULL이어야 함) 이후의 손대지 않은 회차를 지운다(반복 중이 아니면 `PT409 NOT_REPEATING`). 이 회차의 버전을 올리고 `REPEAT_SET`·`REPEAT_STOPPED` 이력을 남긴다. 응답 `{rule_id, version, generated, removed}` |
| `preview_task_repeat(household, frequency, interval, weekdays, day_of_month, starts_on, end_date, count≤10)` | INVOKER | TSK005_BTN_Preview. 시작일부터 규칙 날짜 `count`개(기본 5). 저장과 같은 입력 검사 |
| `fill_task_occurrences(household, through)` | DEFINER | 활성 구성원만. 가구의 모든 규칙 버전을 `max(오늘+90, through)`까지 채우고 수만 돌려준다. `through`는 오늘+365일까지 |

입력 오류는 `22023`: 간격 0·366, 없는 요일·월 일자, 빈도에 맞지 않는 필드는 `VALIDATION_ERROR`, 주 반복의 빈 요일은 `WEEKDAYS_REQUIRED`, 시작일보다 이른 종료일은 `END_BEFORE_START`. `get_task.repeat`는 활성 규칙(중지됐으면 이 회차의 규칙)을 `{rule_id, frequency, interval, weekdays, day_of_month, starts_on, end_date, notify_before, active, scheduled_date}`로 준다(S23-H부터 `rotation`도). 구성원이 제거되면 새 트리거가 규칙의 담당자에서도 그 사람을 뺀다(기존 트리거가 미완료 회차·단계 담당을 해제한다).

이 회차만 바꾸기는 기존 `update_task`다. 기한·시각·담당은 그 회차에만 적용되고, 이름·설명·우선순위·관련 물건·알림은 원본(반복 전체)에 속해 다른 회차 표시에도 반영된다. 이 회차를 지우면 그 회차만 사라지고 반복은 계속된다.

앱(S11-A): `src/features/tasks/repeat.ts`(규칙 타입, 회차 날짜 기준 기본값, 입력 검증, 규칙 문장 `매주 월·수`·`매월 31일 (없는 날은 그달 말일)`, 저장·중지·미리보기·보충 래퍼). `tasks.ts`는 목록 행의 `반복` 표시, 반복 이력 문구, 반복 오류 문구를 더한다.

화면(S11-B): TSK-005는 `/tasks/repeat?id=<회차 id>`(`TaskRepeat.tsx`)다. 시작일은 이 회차의 예정일(없으면 기한 날짜)이고, 기한 날짜가 없으면 저장 대신 기한을 먼저 정하라고 안내한다. `반복 사용`·유형(고른 유형의 필드만 표시)·간격·요일·일자(29~31일은 말일 보정 안내)·종료 조건·미리 알림을 입력한다. 담당 방식은 S11에서 고정(이 회차의 담당·시각·단계)뿐이라 읽기 전용이었고, S23-H부터 '매번 같은 담당자'와 '돌아가며 한 명씩' 중에서 고른다. `예정일 보기`는 서버 미리보기 5회를 보여 주며 입력을 바꾸면 지운다. 이 회차가 규칙 날짜가 아니면 이 회차는 그대로 두고 다음 날짜부터 따른다고, 지난 날짜가 섞이면 오늘부터 만든다고 알린다. 저장은 상세의 회차 버전으로 보내고 충돌하면 최신 내용으로 폼을 다시 연다. 활성 규칙에서 `반복 안 함`으로 저장하면 중지다. TSK-003은 `반복: 2주마다 월·목`·`반복: 중지됨`·`반복: 안 함`과 `반복 설정` 버튼을 보여 주고, 반복 회차 삭제는 그 회차만 지운다고 묻는다. TSK-002 등록에는 `반복`(한 번만·매일·매주·매월)이 있다(S24-C). 반복이면 규칙에 맞는 첫 날을 기한으로 `create_task`를 부르고 이어서 그 회차에 `set_task_repeat`를 부른 뒤 상세로 간다. 반복만 실패하면 집안일은 남기고 반복만 다시 보낸다. 반복 회차 수정 화면은 이 회차만 바뀌는 필드와 전체에 반영되는 필드를 안내한다. 목록은 첫 쪽을 읽기 전에 `fill_task_occurrences`를 부르고, 실패해도 있는 회차로 목록을 보여 준다.

## 돌아가며 맡기 (S23-H)

TSK005_AssignmentMode의 두 번째 방식이다. 38번 마이그레이션 `20261224000300_task_rotation.sql`이 `task_rules`에 `assign_mode`(`FIXED` 기본·`ROTATE`)와 `next_turn`(0 이상)을 더한다. `FIXED`는 S11 그대로 회차마다 규칙의 담당자 모두에게 준다. `ROTATE`는 `assignees`를 **순서**로 읽어 만든 회차마다 한 명에게 주고, `next_turn`은 다음에 만들 회차가 갈 자리(0부터)다. 있던 규칙은 모두 `FIXED`·0이 되어 전과 같이 움직인다. 아래 규칙은 제안값(임시 가정)이다.

- **순서**: 지금 가족 구성원 2명 이상, 한 사람은 한 번만이다. 화면에서 누른 순서 그대로 저장한다. 순서가 있으면 이 회차에 담당자가 없어도 저장된다(고정은 전처럼 `ASSIGNEE_REQUIRED`).
- **이 회차는 그대로**: 반복을 저장하는 회차의 담당은 바꾸지 않는다. 다음에 만드는 회차는 이 회차를 맡은 사람 가운데 순서에 든 사람이 **한 명이면 그 다음 사람**부터, 없거나 여럿이면 순서의 첫 사람부터 받는다. 순서 밖의 사람이 함께 맡고 있어도 순서에 든 한 명이 기준이다.
- **차례는 만든 회차만 쓴다**: 오늘보다 지난 날짜(D-06: 소급하지 않음), 이미 있는 회차(다시 저장할 때 남긴 회차 포함), 지운 회차의 날짜는 차례를 쓰지 않는다. 90일 너머의 회차는 나중에 채울 때 이어서 준다.
- **구성원이 나가면**: S11의 트리거가 그 사람을 규칙의 담당자에서 빼면서 `next_turn`이 다음 차례였던 사람을 그대로 가리키게 고친다(나간 사람의 차례였으면 그 다음 사람). 이미 만들어 둔 그 사람의 회차는 S09 규칙대로 담당이 비어 남고 다시 나누지 않는다. 한 명만 남으면 그 사람이 매번 맡고, 아무도 안 남으면 담당 없는 회차를 만든다. 나갔다가 돌아온 사람은 순서에 다시 넣지 않는다.
- **이력**: `REPEAT_SET`의 detail에 `rotation`(몇 명인지)만 남긴다. 누구인지는 남기지 않는다. 고정으로 저장한 이력에는 이 키가 없다.
- **다시 저장·중지**: 다시 저장하면 새 규칙 버전이 그 회차를 맡은 사람 다음부터 다시 돈다. 순서 없이 저장하면 고정으로 돌아간다. 중지된 규칙의 `get_task.repeat.rotation`은 그 규칙의 순서를 그대로 준다.

| 함수 | 보안 | S23-H에서 바뀐 점 |
| --- | --- | --- |
| `set_task_repeat(…S11의 10개…, rotation uuid[])` | DEFINER, authenticated만(anon·service_role·PUBLIC 불가) | 새 명령. S11 명령의 본문에 순서 검사·저장을 더했다. `rotation`이 NULL이면 고정이다. 2명 미만·같은 사람 두 번·NULL이 든 순서, 중지와 함께 보낸 순서는 `22023 VALIDATION_ERROR`, 지금 구성원이 아닌 사람이 든 순서는 `22023 ASSIGNEE_NOT_MEMBER`다. 요청 해시에 순서를 넣되 순서가 없으면 S11과 같은 해시라, 38번 전에 기록된 요청도 그대로 재생된다 |
| `set_task_repeat(…S11의 10개…)` | DEFINER | 위 명령을 순서 없이 부르는 껍데기다(S11 점검 SQL이 이 이름을 DEFINER로 본다). 38번이 없는 서버의 앱, 오래된 앱, '매번 같은 담당자'로 저장하는 새 앱이 부른다 |
| `zipmori_private.fill_task_rule(rule, through)` | INVOKER, 실행 불가 | 돌아가는 규칙이면 만든 회차마다 한 명. 규칙의 담당자 중 **지금 구성원**만 순서대로 세고, 끝나면 `next_turn`을 적는다 |
| `zipmori_private.unassign_removed_rule_member()` | DEFINER 트리거 | 순서에서 빼면서 `next_turn`을 맞춘다 |
| `get_task(household, occurrence)` | INVOKER | `repeat.rotation`: 돌아가는 규칙이면 순서(uuid 배열, 모두 나갔으면 빈 배열), 고정이면 `null` |

알림은 손대지 않았다. 회차의 알림은 보낼 때 그 회차의 담당자를 읽으므로(S16 `task_reminder_to`), 돌아가는 회차의 알림은 그 차례인 한 사람에게만 간다.

앱: `repeat.ts`가 폼 값 `assign`·`rotation`, '2명 이상' 검사, `turnsFrom`(서버와 같은 규칙으로 다음 차례부터 읽은 순서), `describeTurns`(`돌아가며 나 → 하준 → 아빠`)를 더한다. 순서(`p_rotation`)는 돌아가는 규칙을 저장할 때만 보낸다. 그래서 38번이 없는 서버에서도 '매번 같은 담당자' 저장과 중지는 전처럼 되고, 돌아가며 저장만 '서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.'로 끝난다. TSK-005(`TaskRepeat.tsx`)는 가족이 2명 이상일 때 `담당 방식`을 묻고, '돌아가며 한 명씩'을 고르면 가족 목록(나 먼저)에서 누른 순서대로 순서를 만든다. 처음 고를 때는 이 회차를 맡은 가족이 들어가 있다. 2명 이상이면 `이 회차 담당은 그대로예요(나). 다음 회차부터 하준 → 아빠 → 나 순서로 한 명씩 맡아요.`를 보여 준다. 순서에 가족 공간에서 나간 사람이 있으면 그 사람을 `(가족 공간에서 나감)`으로 표시하고 빼 달라고 안내한다(서버는 그런 순서를 거절하고, 거절되면 가족 목록을 다시 읽는다). TSK-003은 `반복: 매주 월 · 돌아가며 나 → 하준`을, 이력은 `반복 설정 (매주 월 · 3명이 돌아가며)`를 보여 준다. 생활 묶음(S23-C)이 만드는 반복은 고정이다.

알고 남긴 것: 지운 회차의 차례는 다시 주지 않는다. 다시 저장할 때 남긴(손댄) 뒤쪽 회차는 담당이 그대로라, 새로 만든 회차와 이어서 보면 같은 사람이 두 번 맡을 수 있다. 중지했다가 다시 켜면 순서는 처음부터 골라야 한다. 순서를 바꾸려면 뺐다가 다시 고른다(끌어 옮기기 없음). 예정일 미리보기는 날짜만 보이고 누구 차례인지는 보이지 않는다. 38번을 적용한 뒤 오래된 앱으로 돌아가는 규칙을 다시 저장하면 고정으로 바뀐다(10개 인자 명령은 순서를 모른다). 기한 준비 할 일(생일 몰래 준비 포함)은 반복할 수 없어 돌아가지 않는다(`DEADLINE_TASK_NO_REPEAT`).

## 그림 (S23-K)

TSK002_Picture다. 글을 아직 읽지 못하는 아이도 할 일을 그림으로 알아보게 한다. 42번 마이그레이션 `20261224000700_task_pictures.sql`이 `tasks`에 `picture`(text, NULL 허용, 기본값 없음)를 더한다. 값은 없음(NULL)이거나 아래 25개 이름 중 하나다(검사 제약 `tasks_picture_check`). 원본에 붙으므로 반복 할 일의 모든 회차가 같은 그림을 보인다. 있던 할 일은 모두 없음이다. 아래 규칙은 제안값(임시 가정)이다.

- **이름**: 서버는 이름만 저장하고 그림(이모지)과 낱말은 앱이 정한다. `BROOM` 🧹 청소, `SPONGE` 🧽 닦기, `TOILET` 🚽 화장실, `DISHES` 🍽️ 설거지, `COOK` 🍳 요리, `LAUNDRY` 🧺 빨래, `CLOTHES` 👕 옷, `BED` 🛏️ 이불, `TRASH` 🗑️ 쓰레기, `RECYCLE` ♻️ 분리수거, `PLANT` 🪴 화분, `PET` 🐶 반려동물, `SHOPPING` 🛒 장보기, `MONEY` 💰 돈, `BATH` 🛁 씻기, `TOOTH` 🪥 양치, `MEDICINE` 💊 약, `STUDY` 📚 공부, `BOOK` 📖 책, `TOY` 🧸 장난감, `SHOES` 👟 신발, `EXERCISE` ⚽ 운동, `CAR` 🚗 차, `REPAIR` 🔧 고치기, `STAR` ⭐ 기타.
- **검사**: 대소문자나 앞뒤 공백이 다른 이름, 빈 문자열, 목록 밖 이름은 명령이 `22023 VALIDATION_ERROR`로 거절한다. 테이블도 같은 규칙을 둔다(`23514`).
- **명령**: 그림 인자를 하나 더한 `create_task`·`update_task`를 새로 두고, 있던 명령은 그것을 부르는 껍데기로 바꾼다(S23-H와 같은 방식). 있던 만들기는 그림 없이 만들고, 있던 수정은 **그림을 그대로 둔다**. 그래서 오래된 앱이나 42번이 없는 서버를 아는 앱이 수정해도 그림이 지워지지 않는다.
- **요청 해시**: 그림이 없으면(만들기의 NULL, 있던 수정) 전과 같은 해시라 42번 전에 기록된 요청도 그대로 재생된다. 새 수정은 그림 없음(NULL)도 해시에 넣는다. 그래서 있던 수정으로 보낸 요청을 같은 UUID의 새 수정으로 다시 보내면 `PT409 CONFLICT`다. 같은 UUID에 다른 그림도 `CONFLICT`다.
- **이력**: 그림이 바뀌면 `UPDATED`의 `fields`에 `picture`를 넣는다(`title` 다음). 무엇에서 무엇으로 바뀌었는지는 남기지 않는다.
- **읽기**: `list_tasks`·`get_task`·`list_home_tasks`는 전과 같은 열 뒤에 `picture`를 준다. 반환 열이 바뀌어 세 함수를 지우고 같은 본문으로 다시 만들었고, 권한도 다시 준다(authenticated만). INVOKER라 볼 수 없는 할 일(남이 못 보는 만료일의 준비 할 일)은 그림도 보이지 않는다.
- **그림을 주지 않는 곳**: 만료일 준비 할 일(`create_deadline_task`는 있던 10개 인자 만들기를 불러 그림이 없다), 물건 연관 할 일(`list_item_tasks`), 달력, 검색, 고마워요 카드, 알림. 이 함수들은 바꾸지 않았다.

| 함수 | 보안 | S23-K에서 바뀐 점 |
| --- | --- | --- |
| `create_task(…S09의 10개…, picture text)` | DEFINER, authenticated만(anon·service_role·PUBLIC 불가) | 새 명령. 그림을 검사해 저장한다. 그림이 NULL이면 S09와 같은 해시 |
| `create_task(…S09의 10개…)` | DEFINER | 위 명령을 그림 없이 부르는 껍데기(S09 점검 SQL이 이 이름을 DEFINER로 본다) |
| `update_task(…S09의 12개…, picture text)` | DEFINER, authenticated만 | 새 명령. 그림을 그 값으로 바꾼다(NULL은 없앰) |
| `update_task(…S09의 12개…)` | DEFINER | 그림을 그대로 두는 껍데기 |
| `zipmori_private.save_task_edit(…12개…, picture, keep_picture)` | INVOKER, 실행 불가 | 두 수정이 함께 쓰는 본문(S09 수정 본문과 그림) |
| `zipmori_private.check_task_picture(picture)` | INVOKER·IMMUTABLE, 실행 불가 | 이름 검사(NULL 통과) |
| `list_tasks`·`get_task`·`list_home_tasks` | INVOKER·STABLE, authenticated만 | 마지막 열 `picture` |

앱: `pictures.ts`가 25개 이름과 그림·낱말(`taskPictureChoices`)을 둔다. 앱이 모르는 이름(더 새 서버의 이름)은 그림 없이 보인다. TSK-002(`TaskForm`)는 이름 아래 `그림 (선택)`에 지금 고른 그림과 `그림 고르기`를 보이고, 누르면 '없음'과 25개 타일(그림 위에 낱말)을 라디오로 연다(`PictureChoiceGroup`). 고른 뒤에도 타일은 열려 있다(화면 읽기의 초점을 빼앗지 않으려고). `그림 닫기`로 접는다. 그림은 고른 때만 보낸다(`p_picture`). 그래서 42번이 없는 서버에서도 그림 없는 만들기는 전처럼 되고, 그림을 고른 만들기만 "그림은 서버를 업데이트한 뒤에 붙일 수 있어요. 그림을 '없음'으로 두고 저장해 주세요."로 끝난다. 수정은 읽어 온 할 일에 `picture`가 있을 때(42번이 있는 서버)만 그림을 보이고 보낸다. 없으면 그림 칸을 숨기고 있던 수정을 부른다. 만료일 준비 할 일의 폼은 그림을 묻지 않는다. 생활 묶음(S23-C)은 일마다 그림을 제안하고(청소기 🧹, 화장실 🚽, 이불 🛏️, 냉장고 🧽, 분리수거 ♻️, 음식물 쓰레기 🗑️, 빨래 🧺, 화분 🪴, 관리비·가계부 💰), 42번이 없는 서버(`PGRST202`)면 같은 요청 UUID로 그림 없이 다시 만든다. 그림은 홈의 내 할 일·공동 작업, 할 일 탭 목록 행(담당 얼굴 앞), TSK-003 제목 옆에 보인다. 행에서는 눈으로만 보는 장식이고(행 이름은 그대로), 상세에서는 화면 읽기가 `그림: 설거지`로 읽는다. 이력은 `수정 (이름·그림)`처럼 보인다.

알고 남긴 것: 그림은 원본에 하나라 회차마다 다르게 할 수 없다. 사진이나 직접 그린 그림은 없다. 그림만 바꾼 수정도 회차 버전을 올린다(S09 수정과 같다). 달력·검색·물건 연관 할 일·알림에는 그림이 없다. 42번을 적용하기 전에는 그림을 고른 할 일이 저장되지 않는다(안내한 뒤 '없음'으로 저장).

## 넘어감과 지난 기록 (S24-F)

46번 마이그레이션이다. 전에는 회차가 열려 있거나 끝난 것 둘뿐이라, 아무도 하지 않은 회차가 계속 열려 있었다. `SKIPPED`는 하지 않았고 이제 할 것도 아니라는 뜻이다. 저절로 `DONE`이 되는 회차는 없다.

- **칸**: `skipped_at`, `skipped_by`(누가 넘겼는지. 저절로 넘어간 것은 비어 있다. 계정이 지워지면 외래 키가 비운다). `SKIPPED`이면 `skipped_at`이 있고, 아니면 둘 다 비어 있다.
- **저절로 넘어가기**: `fill_task_occurrences`가 회차를 채운 뒤 `pass_over_turns`를 부른다. 반복 회차이고, 아무도 시작하지 않았고(`READY`), 날짜가 지났고, 같은 집안일의 더 늦은 회차가 오늘까지 와 있으면(`next_turn_came`) 넘긴다. 다른 명령이 잡고 있는 회차는 건너뛴다(`skip locked`). 버전을 올리고 이력은 적지 않는다. 반복이 아닌 회차와 시작한 회차는 넘기지 않는다. 예약 실행이 아니라 누군가 목록·지난 기록을 열 때 일어난다. 그 전까지 `get_home_summary`는 곧 넘어갈 회차를 '지난 일'로 세지 않는다.

| 명령 | 되는 상태 | 되지 않을 때 |
| --- | --- | --- |
| `SKIP` | `READY`·`IN_PROGRESS` → `SKIPPED`, 누른 사람과 `SKIPPED` 이력 | `ALREADY_DONE`·`ALREADY_SKIPPED` |
| `COMPLETE`('사실 했어요') | `SKIPPED` → `DONE`. 지금 누른 사람이 지금 끝낸 것으로 적는다 | 단계가 남으면 `STEPS_REMAINING` |
| `REOPEN`('다시 할 것으로') | `SKIPPED` → 시작 기록이 있으면 `IN_PROGRESS`, 없으면 `READY` | 다음 차례가 이미 왔으면 `PT409 NEXT_TURN_CAME`(바로 다시 넘어간다) |
| `START` | 되지 않는다 | `ALREADY_SKIPPED` |

- 넘어간 회차의 단계는 그대로 두고 완료·추가할 수 있다. 남은 단계를 끝내면 '사실 했어요'를 누를 수 있다. 단계를 끝내도 회차의 상태는 바뀌지 않는다.
- **'아직 할 일'을 고르던 곳**: `status <> 'DONE'`을 쓰던 함수를 `READY`·`IN_PROGRESS`로 고쳤다. `task_overdue`, `task_reminder_slot`(알림을 만들지 않는다), `unassign_removed_member`(넘어간 회차의 담당은 기록으로 남는다), `get_home_summary`, `list_home_tasks`, `list_item_tasks`(열린 회차, 한 회차, 넘어간 회차 순으로 대표를 고른다), `search_household`, `list_deadline_tasks`, `notification_source_state`(새 값 `SKIPPED`). `list_tasks`는 바꾸지 않았다. `ALL`에는 넘어간 회차도 들어 있고, 앱은 `READY`와 `IN_PROGRESS`를 따로 읽는다.

`list_task_history(household, kind ALL·DONE·SKIPPED, before_day, before_at, before_id, limit 1~50 기본 50)`: INVOKER·STABLE, authenticated만. 볼 수 없는 만료일의 준비 할 일은 행 정책이 감춘다. 반환은 회차·집안일 ID, 제목, 그림, 상태, `day`, `ended_at`, `ended_by`(저절로 넘어갔으면 빈 값), `next_due_date`(넘어간 것만, 다음 열린 회차의 날짜)다. `day`는 한 일이면 끝낸 날, 넘어간 일이면 기한 날짜(앞날의 것을 미리 넘겼으면 넘긴 날)이고 가구 시간대로 센다. 정렬은 `(day, ended_at, id)` 내림차순이고 커서도 같은 세 값이다(셋 다 또는 셋 다 없음). 입력 오류 `22023`, 비구성원 `42501`.

앱: `TasksScreen`이 `할 것`과 `지난 기록`(`/tasks?view=history`)을 나눈다. `useOpenTasks`는 `READY`를 쪽마다 읽고 첫 쪽에서 `IN_PROGRESS`를 모두 읽어 합치므로 46번이 없는 서버에서도 그대로 돈다. `groupOpenTasks`가 지난 일·오늘·앞으로·기한 없음·반복하는 집안일(S24-I)로 묶는다. 46번이 없는 서버에서 `이번엔 넘어가기`는 `22023`, 지난 기록은 `PGRST202`를 받고, 둘 다 '서버 업데이트 뒤에 쓸 수 있어요'라고 알린다.

## 반복하는 집안일 한 줄 (S24-I)

47번 마이그레이션이다. `list_tasks`를 지우고 다시 만든다. 인자는 그대로이고 반환의 마지막에 `rhythm`이 하나 늘었다. 표와 다른 함수는 바꾸지 않는다.

- **줄이는 회차**: 활성 반복 규칙이 있고, 아무도 시작하지 않았고(`READY`), 날짜가 가구의 오늘보다 뒤인 회차다. 집안일마다 날짜·시각·id 순으로 첫 번째 하나만 준다. 오늘과 지난 회차, 시작한 회차, 끝난 회차, 반복을 멈춘 집안일의 남은 회차는 모두 준다.
- **거른 뒤에 줄인다**: 보기(`MY`·`SHARED`·`ALL`), 담당, 기간, 상태, 검색을 먼저 적용하고 남은 것에서 첫 번째를 고른다. 돌아가며 맡는 집안일을 `MY`로 보면 내 차례 가운데 첫 번째다.
- **`total_count`와 쪽 넘김**: 줄인 뒤의 목록으로 센다. 커서는 전과 같다.
- **`rhythm`**: `{ frequency, interval, weekdays, day_of_month, end_date }`. 반복하지 않으면 null이다. 상세의 `repeat`와 달리 누가 하는지와 알림은 넣지 않는다.

앱: `groupOpenTasks`가 오늘 뒤의 반복 회차를 '반복하는 집안일'로 모으고, 47번이 없는 서버가 준 7일치도 앱에서 한 줄로 줄인다. 그때는 `rhythm`이 없어 주기 대신 '반복'이라고 적는다. 줄을 누르면 그 회차의 상세가 열린다.

## 검증과 서버 적용 전 조건

로컬: `scripts/{task-db,step-db,repeat-db,item-task-db}.test.mjs`(PGlite)와 `src/features/tasks/__tests__/`. 결과는 [상태 파일](../PROJECT_STATE.md)을 따른다. PGlite는 단일 세션이라 **별도 세션의 동시 완료 경쟁은 검증하지 않았다.** 두 번째 완료 거절(`ALREADY_DONE`)과 오래된 버전 수정 거절은 순차 실행으로 확인했다.

서버 적용은 외부 반영이라 사용자 승인 후 진행한다. S07 물건 마이그레이션 다음에 적용하고 실제 객체·이력을 먼저 대조한다. 적용 후 [점검 SQL](../supabase/verification/s09_task_check.sql)이 `s09_catalog_ok=true`를 반환해야 한다. 기준은 함수 14/14(DEFINER 여부·`search_path`·authenticated 실행·anon/PUBLIC 불가), 테이블 4/4(RLS·SELECT 전용·정책 1개), 복합 FK·검사 제약 7개, 구성원 제거 트리거, 이력 1건·로컬 MD5 `015c58ba5d7dc9dce6114b05a5c28328`·30926바이트 일치다. 실제 JWT·PostgREST 경로, 서버 시계 기준 기한 지남, 두 계정 격리는 별도 확인이 필요하다.

S10은 S09 적용·점검 뒤에 적용한다. 적용 후 [S10 점검 SQL](../supabase/verification/s10_step_check.sql)이 `s10_catalog_ok=true`를 반환해야 한다. 기준은 함수 16/16(단계 RPC 6개, 다시 만든 `list_tasks`·`get_task`·`change_task_status`, 비공개 보조 함수 6개와 트리거 함수의 DEFINER 여부·`search_path`·실행 권한), 바뀐 동작 표지(`list_tasks`의 `step_count` 반환, `change_task_status`의 `STEPS_REMAINING`, 트리거의 단계 담당 해제, 이력 종류 검사 제약의 `STEPS_REORDERED`), `task_steps`의 RLS·SELECT 전용·정책·제약, 이력 1건·로컬 MD5 `993895cb3dd37a489473572e378333ab`·31740바이트 일치다. 별도 세션에서 두 사람이 같은 단계를 동시에 완료하거나 순서를 바꾸는 경쟁은 PGlite로 검증하지 않았다.

S11은 S10 적용·점검 뒤에 적용한다. 적용 후 [S11 점검 SQL](../supabase/verification/s11_repeat_check.sql)이 `s11_catalog_ok=true`를 반환해야 한다. 기준은 함수 12/12(반복 RPC 3개, 다시 만든 `delete_task`·`list_tasks`·`get_task`, 미리보기가 쓰는 계산 함수 2개의 authenticated 실행, 생성·자르기 보조 함수와 트리거 함수의 실행 불가), 바뀐 동작 표지(`list_tasks`의 `repeating`, `get_task`의 `repeat`, `delete_task`의 회차 단위 삭제, 이력 종류의 `REPEAT_STOPPED`, 규칙 담당 해제 트리거, 회차의 규칙 FK·슬롯 유일·슬롯 짝 제약), `task_rules`의 RLS·SELECT 전용·정책·제약 4개·활성 버전 유일 인덱스, 이력 1건·로컬 MD5 `4d568159971fd8bd18e222bf3274cfe8`·32491바이트 일치다. 실제 서버 시계(가구 날짜)와 별도 세션의 동시 보충은 PGlite로 검증하지 않았다. 슬롯 유일 제약은 직접 중복 삽입이 거절되는지로 확인했다. S16 worker는 같은 `zipmori_private.fill_household_rules`를 호출해야 한다.

S19-D는 S07~S18 적용·점검 뒤에 적용한다(새 함수·인덱스만, 기존 객체는 바꾸지 않는다). 적용 후 [S19 점검 SQL](../supabase/verification/s19_item_task_check.sql)이 `s19_catalog_ok=true`를 반환해야 한다. 기준은 `list_item_tasks`가 INVOKER·STABLE·`search_path=''`·authenticated만 실행(anon·service_role·PUBLIC 불가)·반환 열과 한 줄 선택 표지, 이 함수가 기대는 `tasks`·`task_occurrences`의 RLS와 `deleted_at IS NULL`·`task_visible` 정책, `tasks_by_item` 부분 인덱스, 이력 1건·로컬 MD5 `d3df3bcfcdf1d4c0c4cb4985b92e6f1f`·3325바이트(LF) 일치다. 로컬 PGlite에서 점검 SQL이 true이고, anon·service_role·PUBLIC 실행 허용, DEFINER, `search_path` 해제, 인덱스 삭제, RLS 해제, 이력 불일치·없음에서 각각 false가 되는 것을 확인했다. 실제 JWT·PostgREST 경로와 서버 시계 기준 기한 지남은 별도 확인이 필요하다.

S23-H(38번)는 37번 적용·점검 뒤에 적용한다. S11의 `fill_task_rule`·`unassign_removed_rule_member`·`get_task`를 다시 만들고, `set_task_repeat`에 인자 하나를 더한 명령을 둔다(있던 10개 인자 명령은 그것을 부르는 껍데기가 된다). 있던 규칙은 `FIXED`가 되어 전과 같이 움직인다. 적용 후 [S23-H 점검 SQL](../supabase/verification/s23h_task_rotation_check.sql)이 `s23h_catalog_ok=true`를 반환해야 하고, S11 점검도 그대로 true여야 한다. 기준은 `task_rules`의 두 열(형·NOT NULL·기본값·authenticated SELECT만)과 검사 제약 2개, 함수 5/5(새 명령은 DEFINER·`search_path=''`·authenticated만 실행하고 anon·service_role·PUBLIC은 불가, 껍데기 명령의 본문 전체, 채우기·트리거 함수·`get_task`의 보안 설정과 실행 권한), 바뀐 동작 표지(채우기의 차례 계산과 `next_turn` 적기, 트리거의 자리 맞추기와 `household_memberships`의 `AFTER UPDATE OF removed_at` 트리거, 명령의 순서 검사·`ASSIGNEE_NOT_MEMBER`·첫 차례 계산·이력의 `rotation`, `get_task`의 `rotation`), 이력 1건·로컬 MD5 `74f3b4c095bc9452342658acce3cd366`·17074바이트(LF) 일치다. 로컬 PGlite에서 점검 SQL이 true이고, 카탈로그를 182가지로 망가뜨리면 각각 false가 되는 것을 확인했다(anon·service_role·PUBLIC 실행 허용 포함). 로컬 테스트는 `scripts/rotation-db.test.mjs` 12개다. 테스트 DB에는 Supabase의 기본 권한(새 함수를 anon·service_role에게 주는 것)이 없어서, 권한 테스트는 38번을 적용하기 전에 그 기본 권한을 먼저 깔아 두고 마이그레이션이 회수하는지 본다. 서버에서는 이 점검 SQL도 본다. 2026-12-28 서버 적용 뒤 로그인 없는 호출로 API가 인자 10개와 11개 호출을 각각 찾는 것까지 봤다(둘 다 권한 없음으로 거절). 로그인한 계정의 실제 저장, 서버 시계 기준 가구 날짜, 별도 세션의 동시 채우기는 확인하지 못했다.

S23-K(42번)는 41번 적용·점검 뒤에 적용하고 함수 재배포는 필요 없다. `tasks`에 `picture` 열과 검사 제약을 더하고, `create_task`·`update_task`에 인자 하나를 더한 명령을 두며(있던 명령은 껍데기가 된다), `list_tasks`·`get_task`·`list_home_tasks`를 지우고 다시 만든다. 적용 후 [S23-K 점검 SQL](../supabase/verification/s23k_task_pictures_check.sql)이 `s23k_catalog_ok=true`를 반환해야 하고, S09·S10·S11·S14·S19·S23-H 점검도 그대로 true여야 한다. 기준은 `picture` 열(text·NULL 허용·기본값 없음)과 검사 제약 정의, 함수 7개(새 두 명령은 DEFINER·`search_path=''`·authenticated만, 다시 만든 세 읽기는 INVOKER·STABLE·authenticated만, 보조 함수 둘은 실행 불가이고 anon·service_role·PUBLIC은 모두 불가)의 인자·반환, 껍데기 두 명령의 DEFINER·VOLATILE·`search_path`, 본문 표지 26개, 이력 1건·로컬 MD5 `7fddb33465125634356a18a4f9e7a7c6`·23344바이트(LF) 일치다. 로컬 PGlite에서 점검 SQL이 true이고 카탈로그를 115가지로 망가뜨리면 각각 false가 되는 것을 확인했다. 로컬 테스트는 `scripts/task-picture-db.test.mjs` 10개다(두 명령이 함께 쓰는 수정이 항목마다 쓰고 이력에 남기는 것, 다시 만든 세 읽기의 단계 수 포함. 권한 테스트는 S23-H처럼 Supabase 기본 권한을 먼저 깐다). 2026-12-28 서버 적용 뒤 로그인 없는 호출로 API가 인자 수가 다른 두 벌을 각각 찾는 것까지 봤다(모두 권한 없음으로 거절). 로그인한 계정의 실제 저장과 별도 세션의 동시 수정은 확인하지 못했다.

S24-F(46번)는 45번 적용·점검 뒤에 적용하고 함수 재배포는 필요 없다. 있던 회차의 상태는 바꾸지 않는다. 적용한 뒤 누군가 목록을 처음 열 때, 다음 차례가 온 반복 회차가 한꺼번에 '넘어감'이 된다. 적용 후 [S24-F 점검 SQL](../supabase/verification/s24f_task_skips_check.sql)이 `s24f_catalog_ok=true`를 반환해야 하고, 앞의 점검도 그대로 true여야 한다. 이력은 로컬 MD5 `e62bb2edb94c3fa1051affec5ca6e36a`·28917바이트(LF)와 같아야 한다. 로컬 PGlite에서 점검 SQL이 true이고 카탈로그를 101가지로 망가뜨리면 각각 false가 되는 것을 확인했다. 로컬 테스트는 `scripts/skip-db.test.mjs` 7개다. 별도 세션 둘이 동시에 채우는 것, 채우는 중에 다른 사람이 완료하는 것(`skip locked`)은 PGlite로 검증하지 않았다.

S24-I(47번)는 46번 적용·점검 뒤에 적용하고 함수 재배포는 필요 없다. `list_tasks`를 지우고 다시 만드는 동안(한 트랜잭션) 목록 조회가 잠깐 기다린다. 적용 후 [S24-I 점검 SQL](../supabase/verification/s24i_repeat_lines_check.sql)이 `s24i_catalog_ok=true`를 반환해야 하고, 앞의 점검도 그대로 true여야 한다. S23-K 점검은 `list_tasks`의 반환 열을 통째로 보므로 47번의 새 열(`rhythm`)이 끝에 있어도 맞게 보도록 고쳤다. 고친 점검은 47번 적용 앞과 뒤에서 모두 true이고, 두 상태에서 카탈로그를 118가지로 망가뜨리면 각각 false가 된다. 이력은 로컬 MD5 `d73dfa668d13b1e69c9bbeb051b46926`·5462바이트(LF)와 같아야 한다. 로컬 PGlite에서 점검 SQL이 true이고 카탈로그를 23가지로 망가뜨리면 각각 false가 되는 것을 확인했다. 로컬 테스트는 `scripts/repeat-db.test.mjs`의 S24-I 2개와 고친 1개, `scripts/task-picture-db.test.mjs`의 반환 모양이다.

### 생활 묶음에서 끄기 (S24-E·H, 앱만)

새 명령은 없다. 스위치를 끄면(S24-H) `src/features/starter/starter.ts`의 `cancelChore`가 `list_tasks`로 그 집안일의 남은 회차(`READY`·`IN_PROGRESS`)를 읽는다. 반복 중이면 먼저 `get_task`로 규칙을 읽어 화면에 넘기고(다시 켤 때 주기를 채운다. 읽지 못해도 멈추지 않는다), 가장 이른 회차에서 `set_task_repeat`을 규칙 없이 보내 반복을 멈춘다. 손대지 않은 뒤 회차는 그때 함께 지워진다. 그다음 남은 회차를 `delete_task`로 하나씩 지우고 다시 읽기를 빈 목록이 될 때까지 한다. 반복 중인 동안 목록은 오늘 뒤의 회차를 하나만 주므로(S24-I) 나머지는 반복을 멈춘 뒤에 나타난다. 완료한 회차, 넘어간 회차(S24-F)와 이력은 남는다. 두 명령 사이에서 실패하면 다시 누를 때 처음부터 다시 읽어 남은 것만 보낸다.
