# 홈·통합 캘린더 조회 계약 (S14)

기준: `supabase/migrations/20261211001000_home_calendar.sql`. 화면 HOM-001·CAL-001과 TC-014가 대상이다. 정책은 [DECISIONS.md](DECISIONS.md)의 P-05·D-04·D-06·D-07·D-10·D-11과 S14 개발 기준을 따른다. **2026-12-15 실제 Supabase 서버에 적용했고 카탈로그 점검을 통과했다. 실제 JWT·별도 세션 서비스 검증은 남아 있다.** 할 일(S09~S11), 소모품(S12), 만료일(S13) 테이블과 함수를 읽으므로 S13 마이그레이션 뒤에 적용한다.

## 원칙

- 새 테이블은 없다. 저장하지 않고 기존 데이터를 읽기만 한다.
- 세 조회는 모두 `SECURITY INVOKER`다. 할 일·소모품·만료일의 행 정책이 호출자가 볼 수 있는 것을 정하므로, 읽을 수 없는 `PRIVATE`·`SELECTED` 만료일과 그 준비 할 일은 목록에도 건수에도 들어가지 않는다(P-05·D-10). 관리자도 예외가 없다.
- 상태 창(D-07)은 한 곳에서 계산한다. 만료일은 S13의 `zipmori_private.deadline_status`(이번에 authenticated 실행 허용), 소모품은 새 `zipmori_private.consumable_status(next_on, today)`(지났으면 `OVERDUE`, 7일 안이면 `DUE_SOON`, 그 밖은 `NORMAL`, immutable)다. 오늘은 가구 날짜(D-04)다.
- 반복 회차는 조회가 만들지 않는다. 앱이 읽기 전에 `fill_task_occurrences`(D-06)로 채우고, 조회는 있는 회차만 보여 준다.

## 조회

| RPC | 보안 | 동작 |
| --- | --- | --- |
| `get_home_summary(household)` | INVOKER | HOM001_TodayTaskCount·ReplaceCount·ExpiryCount. `today_task_count`(오늘 기한인 열린 회차), `overdue_task_count`(오늘 전 기한인 열린 회차), `replace_count`(교체 7일 안·지남), `expiry_count`(만료 30일 안·만료됨. S23-F부터 가족 생일은 세지 않는다) |
| `list_home_tasks(household, view MY·SHARED, limit 1~20 기본 5)` | INVOKER | HOM001_MyTasks(`MY`: 내가 담당)·FamilyTasks(`SHARED`: 담당 2명 이상). 할 일마다 1행(반복은 가장 이른 열린 회차), 기한순, 기한 없는 것은 끝. 담당자·단계 수·완료 단계 수·반복 여부·`overdue`와 이 보기의 전체 할 일 수 `total_count` |
| `list_calendar_events(household, from, to, types text[] 기본 전체, assignee uuid 기본 전체)` | INVOKER | CAL001_EventList·MonthSummary. `kind`(`TASK`·`CONSUMABLE`·`DEADLINE`), 원본 ID, 제목, 날짜·시간, 상태, `late`, 담당자, 물건 이름(교체), 카테고리·공개 범위(만료), 반복 여부 |

- 캘린더 범위: `from`~`to` 양 끝 포함, 최대 42일(한 달 격자). 할 일은 기한이 있는 회차(완료 포함), 소모품은 다음 교체일, 만료일은 현재 만료일 하나만 보인다. 지난 회차의 교체·갱신 이력은 각 상세 화면에서 본다.
- 정렬: 날짜, 시간(없으면 뒤), 유형(만료→교체→할 일), 제목(대소문자 무시), ID.
- `late`: 기한 지난 열린 할 일, 교체일이 지난 소모품, 만료된 만료일. 오늘인 것은 아직 지나지 않았다.
- 담당자 필터는 세 유형 모두에 적용한다(할 일 담당자, 소모품·만료일 담당자).
- 입력 오류는 `22023 VALIDATION_ERROR`: 가구 없음, 날짜 없음, `to < from`, 42일 초과, 빈 유형 목록·모르는 유형·NULL 유형, 모르는 보기, 한도 밖. 구성원이 아니면 `42501 FORBIDDEN`. 익명에는 실행 권한이 없다.

## 앱

- `src/features/home/home.ts`·`useHome.ts`: 집계·다가오는 일정 조회와 문장. `list_home_tasks`는 S24-A부터 앱이 부르지 않는다(서버 함수는 그대로). 다가오는 일정은 CNS-001과 EXP-001 첫 페이지(둘 다 가까운 순)를 합쳐 날짜·만료 먼저·이름순으로 5개를 보여 준다. 한쪽이 실패하면 다른 쪽을 보여 주고 실패한 쪽만 다시 불러온다.
- `HomeDashboard`(HOM-001 홈 탭): 오늘·기한 지난 할 일 수, 교체 예정·만료 임박 수, 할 일·물건·만료 추가, 일정(아래 CAL-001, S24-A), 장보기 목록 줄(S23-G: 살 것의 수와 앞의 두 이름. 읽지 못하면 보이지 않는다. [계약](SHOPPING_DB.md)), 다가오는 일정. 가구 이름과 내 모습은 제목 줄 오른쪽(`HomeProfile`)에 있다. 카드마다 따로 불러오고 실패하며 다시 시도한다. 탭을 다시 보거나 앱이 앞으로 오면 다시 읽는다.
- `src/features/calendar/calendar.ts`·`CalendarView`·`CalendarSchedule`(CAL-001, S24-A부터 홈 안): 월·주 보기(월요일 시작), 이전·오늘·다음, 날짜 칸에 종류별 색 점과 건수를 읽는 라벨(S24-D, 점 색은 `markColors.ts`·`useMarkColors.ts`가 이 기기에 계정별로 저장하고 S24-E부터 계정 설정의 '달력 점 색' `/settings/calendar-colors`에서 고름), 일정 유형(하나 이상)·담당자 필터, 선택한 날 목록, 원본 상세 이동(`/tasks/[id]`·`/consumables/[id]`·`/deadlines/[id]`), 선택한 날로 할 일·만료 등록(`/tasks/new?due=`·`/deadlines/new?expires=`, 날짜가 아니면 무시), 만료일 관리·소모품 교체 관리. 할 일이 포함되면 범위 끝(오늘부터 1년까지)까지 반복 회차를 먼저 채우고, 1년 뒤 범위에는 안내를 보인다. EXP-001에는 `달력으로 보기`를 더했다.

## 검증과 서버 적용 전 조건

로컬: `scripts/home-calendar-db.test.mjs`(PGlite)와 `src/features/home/__tests__/`·`src/features/calendar/__tests__/`. 결과는 [상태 파일](../PROJECT_STATE.md)을 따른다. PGlite는 단일 세션이라 실제 JWT·PostgREST 경로의 행 정책은 별도 확인이 필요하다.

서버 적용은 외부 반영이라 사용자 승인 후 진행한다. S13까지 적용·점검한 뒤 적용하고, 적용 후 [S14 점검 SQL](../supabase/verification/s14_home_calendar_check.sql)이 `s14_catalog_ok=true`를 반환해야 한다. S13 점검 SQL은 S14 적용 전후 모두 통과한다(`deadline_status`의 authenticated 실행 권한만 달라진다). 서버 시계 기준 오늘·임박 경계와 다른 구성원 계정에서 민감 만료일 건수가 0인지는 실제 서버에서 확인해야 한다.
