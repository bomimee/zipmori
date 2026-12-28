# 만료일 데이터 계약 (S13)

기준: `supabase/migrations/20261211000900_deadlines.sql`. 화면 EXP-001~003과 TC-015·TC-016이 대상이다. 정책은 [DECISIONS.md](DECISIONS.md)의 P-02·P-05·D-04·D-07·D-08·D-09·D-10·D-11·D-12와 S13 개발 기준을 따른다. **2026-12-15 실제 Supabase 서버에 적용했고 카탈로그 점검을 통과했다. 실제 JWT·별도 세션 서비스 검증은 남아 있다.** 할 일(S09~S11)과 S12 알림 예약(`zipmori_private.reminders`)을 쓰므로 S12 마이그레이션 뒤에 적용한다.

## 데이터

| 객체 | 내용 |
| --- | --- |
| `public.deadlines` | 만료일. 카테고리 `INSURANCE`·`CAR`·`CONTRACT`·`DOCUMENT`·`OTHER`(S23-F부터 `BIRTHDAY`도, 아래 '가족 생일' 절), 기한 이름(1~100자), 만료일, 대상 구성원(선택, 표시용이며 권한을 주지 않음), 담당자(선택), 반복 주기(1~999 `MONTH`·`YEAR`, 둘 다 있거나 둘 다 없음), 알림 시점 `reminders`(며칠 전 0~30, 최대 5개, 기본 `{0,7,30}`), 메모(1000자), 공개 범위 `visibility`, 소유자 `owner_id`(등록한 사람), 현재 회차 `round`, 예약 버전, 행 버전, 논리 삭제 |
| `public.deadline_members` | `SELECTED`일 때 소유자 외에 볼 수 있는 활성 구성원(최대 20명) |
| `public.deadline_renewals` | 갱신 이력. 회차마다 1행(`(deadline_id, round)` 유일): 이전 만료일, 새 만료일(이전보다 뒤), 갱신한 사람 |
| `public.tasks.deadline_id` | 준비 할 일이 연결된 만료일(같은 가구). 만든 뒤 바꾸거나 풀 수 없다 |

- 공개 범위(P-05·D-11): `HOUSEHOLD`는 모든 활성 구성원이 읽고 내용을 고친다(P-02). `PRIVATE`는 소유자만, `SELECTED`는 소유자와 지정 활성 구성원이 읽는다. 민감 항목(`PRIVATE`·`SELECTED`)의 내용 수정·갱신·삭제와 모든 항목의 공개 범위 변경은 소유자만 한다(`42501 NOT_OWNER`). 관리자도 예외가 없다.
- 단일 규칙: `zipmori_private.deadline_readable(household, deadline, reader)`가 누가 읽는지 정한다(삭제 여부는 보지 않음). 호출자 기준 `deadline_visible`(살아 있음+읽기 가능)만 authenticated에 열려 행 정책·명령이 쓴다. 다른 사람의 접근 여부를 묻는 함수는 열지 않는다.
- 읽을 수 없는 만료일은 없는 것과 같다: 상세·이력·준비 할 일·수정·갱신·삭제·준비 할 일 만들기가 모두 `PT404 NOT_FOUND`이며 목록·표에서 빠진다.
- 준비 할 일(D-10·D-11): `zipmori_private.task_visible`이 연결 만료일의 읽기 규칙을 더해, 할 일 목록·상세·단계·이력·반복 규칙과 할 일 명령이 모두 같이 좁아진다. 만료일을 삭제해도 할 일은 남고 원래 읽던 사람에게만 보인다(자동 공개 없음). 담당자와 단계 담당자는 읽을 수 있는 사람만 된다(트리거, `22023 ASSIGNEE_NOT_ALLOWED`). 읽기 권한 안의 담당자는 시작·완료할 수 있지만 만료일 수정·공유 권한은 얻지 않는다. 준비 할 일은 반복할 수 없다(`22023 DEADLINE_TASK_NO_REPEAT`, 만료일은 갱신으로 반복).
- 공개 범위를 좁히면(소유자만 가능) 같은 트랜잭션에서 읽지 못하게 된 사람을 열린 준비 할 일 회차의 담당자와 미완료 단계 담당자에서 뺀다. 회차 버전을 올리고 `UNASSIGNED`(`reason: ACCESS_REVOKED`) 이력을 남기며, 완료한 회차는 기록으로 둔다.
- 상태(가구 날짜, D-04·D-07): 만료일이 오늘보다 앞이면 `EXPIRED`, 오늘~30일 뒤면 `DUE_SOON`, 그 뒤면 `NORMAL`. 저장하지 않고 조회 때 계산하며 `days_left`를 함께 준다. 지난 날짜도 등록할 수 있다(TC-015).
- 알림 예약(D-07): 만료일 N일 전 09:00(가구 시간대). 지나간 시각은 만들지 않는다(TC-015). 만료일·알림 시점 변경과 갱신은 예약 버전을 올려 이전 대기 예약을 취소하고 새로 넣으며, 삭제는 모두 취소한다. 받는 사람은 보낼 때 정한다: 담당자가 읽을 수 있는 활성 구성원이면 그 사람, 아니면 소유자(활성일 때), 둘 다 아니면 아무도 없다(전체 발송 금지). 같은 규칙(`deadline_reminder_to`)을 목록·상세의 `reminder_to`와 worker가 함께 쓴다.
- 구성원 제거(D-08): 트리거가 그 사람이 담당하던 만료일의 담당을 비우고 지정 구성원에서 뺀다(행 버전 1회 증가). 소유자가 나가면 민감 항목은 자동 공개되지 않는다(D-11): `PRIVATE`는 아무도 못 보고, `SELECTED`는 지정 구성원이 읽기만 한다. 보존·삭제는 D-08 운영 정책(S18)에서 정한다.

## 명령과 조회

| RPC | 보안 | 동작 |
| --- | --- | --- |
| `create_deadline(request, household, category, title, expires_on, target, assignee, repeat_value, repeat_unit, reminders int[], description, visibility, members uuid[])` | DEFINER | EXP002_BTN_Save. 등록한 사람이 소유자. `members`는 `SELECTED`일 때만(소유자는 빠짐). 응답 `{deadline_id, version, round, status, reminders_scheduled}` |
| `update_deadline(request, household, deadline, expected_version, …같은 필드)` | DEFINER | EXP-002 EDIT. 버전 확인(`PT409 DEADLINE_CHANGED`), 편집 권한, 공개 범위·지정 구성원 변경은 소유자만. 날짜·알림 시점이 바뀔 때만 다시 예약(`rescheduled`), 범위를 좁히면 `tasks_unassigned` |
| `renew_deadline(request, household, deadline, expected_round, expires_on)` | DEFINER | EXP003_BTN_Renew(TC-016, D-09). 새 날짜를 직접 받고 지금 만료일보다 뒤여야 한다(`22023 NOT_AFTER_CURRENT`). 본 회차가 이미 갱신됐으면 `PT409 ALREADY_RENEWED`, 그 밖은 `DEADLINE_CHANGED`. 이력·새 만료일·회차+1·새 예약을 한 트랜잭션에 저장 |
| `delete_deadline(request, household, deadline, expected_version)` | DEFINER | EXP002/003_BTN_Delete. 논리 삭제, 이력·준비 할 일 보존, 대기 예약 취소 |
| `create_deadline_task(request, household, deadline, title, description, priority, due_date, due_time, assignees uuid[], notify)` | DEFINER | EXP003_BTN_CreateTask. 읽을 수 있는 구성원이 만든다. 내부에서 `create_task`(파생 요청 ID)로 만들고 연결한 뒤 모든 담당자가 읽을 수 있는지 확인한다. 응답은 `create_task` 응답+`deadline_id` |
| `list_deadlines(household, category, status, target, query, sort DUE·NAME, after_key, after_id, limit≤50)` | DEFINER | EXP-001. 호출자가 읽을 수 있는 것만. 카테고리·상태·대상 구성원 필터, 이름·메모 검색, 기한순(만료일)·이름순(대소문자 무시) 커서 `sort_key`. `can_edit`, `reminder_to`, `total_count`, `due_count`(읽을 수 있는 임박+만료, 필터 무관) |
| `get_deadline(household, deadline)` | DEFINER | EXP-003. `members`(지정 구성원), `can_edit`·`can_share`, `reminder_to`, `allowed_assignees`(지금 읽을 수 있는 활성 구성원, 가입 순) |
| `list_deadline_renewals(household, deadline, limit≤100)` | DEFINER | EXP003_History, 최신 회차부터 |
| `list_deadline_tasks(household, deadline)` | DEFINER | EXP003_LinkedTasks. 열린 회차 먼저, 기한순 |
| `claim_due_reminders(now, limit≤500)`(다시 만듦) | DEFINER, service_role 전용 | S16 worker. 소모품과 만료일 예약을 함께 준다. 새 열 `sensitive`: 민감 만료일은 `subject_name`이 NULL이라 일반 안내 문구로 보낸다(D-12). 받는 사람은 읽을 수 있는 사람만. **S16이 같은 이름·인자로 다시 만들었다**([NOTIFICATION_DB.md](NOTIFICATION_DB.md)) |

입력 오류는 `22023`: 없는 카테고리·빈 이름·101자·만료일 없음, 반복 값·단위 한쪽만·0·1000·`DAY`, 알림 31일·음수·NULL·6개, 메모 1001자, 없는 공개 범위, `SELECTED`인데 지정 구성원 없음(소유자만 고른 경우 포함), 다른 범위인데 지정 구성원 있음은 `VALIDATION_ERROR`. 활성 구성원이 아닌 대상·담당·지정 구성원은 각각 `TARGET_NOT_MEMBER`·`ASSIGNEE_NOT_MEMBER`·`SELECTED_NOT_MEMBER`, 읽을 수 없는 담당자는 `ASSIGNEE_NOT_ALLOWED`.

앱(S13-A): `src/features/deadlines/deadlines.ts`(카테고리·상태·정렬·공개 범위·반복·알림 선택지, 공개 범위 안내 문구, 기본값·수정 사본, 담당 가능 구성원, 입력 검증, 갱신 제안·검증, D-day·행 문장·알림 받는 사람, 오류 문구, 명령·조회 래퍼). D-day와 알림 시점 문장은 `src/shared/dates.ts`·`src/shared/reminders.ts`로 옮겨 소모품과 함께 쓴다.

화면(S13-B): `DeadlineList`(EXP-001 `/deadlines`, 임박·만료 수, 카테고리·상태·대상 가족 필터, 기한순·이름순, 이름·메모 검색), `DeadlineForm`·`DeadlineFormScreens`(EXP-002 `/deadlines/new`·`/deadlines/edit?id=`, 지난 날짜 안내, 반복, 알림 시점, `공개 범위와 담당` 카드의 공개 범위·함께 볼 가족·볼 수 있는 사람만 고르는 갱신 담당자, 범위를 좁힐 때 담당 해제·준비 할 일 안내, 수정 중 삭제), `DeadlineDetail`(EXP-003 `/deadlines/[id]`, 일정·대상·담당·알림 받는 사람·공개 범위, 반복 주기 제안을 눌러 채우는 갱신 완료, 준비할 일, 갱신 이력, 수정·삭제). 할 일 등록은 `/tasks/new?deadline=`로 TSK-002 `DeadlineId`를 받아 `create_deadline_task`로 저장한다. 저장이 `ASSIGNEE_NOT_ALLOWED`로 거절되면 입력을 유지한 채 만료일을 다시 읽어 담당 후보를 고친다. 일정 탭(`ScheduleScreen`)이 `만료일 관리`와 `소모품 교체 관리`로 이어진다(달력은 S14).

## 가족 생일 (S23-F)

기준: `supabase/migrations/20261224000100_family_birthday.sql`(36번). 가족 생일은 카테고리가 `BIRTHDAY`인 만료일이다. 누가 읽는지는 위의 공개 범위 규칙 그대로이고(`deadline_readable`은 바꾸지 않았다), 이 마이그레이션은 아래 여섯 가지를 더하거나 다시 만든다. 2026-12-28에 서버에 적용했다([배포 절차](RELEASE.md) 2절 기록).

| 바뀐 것 | 내용 |
| --- | --- |
| 카테고리 | 표 제약 `deadlines_category_check`, 명령 검사 `check_deadline_fields`, 목록 필터 `list_deadlines(category)`가 `BIRTHDAY`를 받는다. 그 밖의 값은 전과 같이 `22023 VALIDATION_ERROR`(표는 `23514`) |
| 알림 받는 사람 | `zipmori_private.birthday_reminder_to(household, deadline)`: 그 생일을 읽는 활성 구성원 모두에서 대상 구성원(당사자)을 뺀 목록(ID 순, 없으면 빈 배열). `reminder_recipients`가 생일이면 이 목록을, 다른 만료일이면 전과 같이 한 사람(담당자, 아니면 소유자)을 준다. worker는 보내기 직전에 다시 묻는다: 그 사이 읽지 못하게 된 사람의 푸시는 `NO_ACCESS`, 당사자가 된 사람의 푸시는 `RECIPIENT_CHANGED`로 취소된다 |
| 푸시의 이름 | `notification_subject`가 생일이면 공개 범위와 상관없이 제목을 주지 않는다(`sensitive=true`). worker(`composePush`)는 이름 없는 만료일을 `일정 알림`·`확인할 일정이 있어요.`로 보낸다(전에는 `만료 알림`·`확인할 만료 일정이 있어요.`). 준비 할 일은 전과 같다: 공개 범위가 `HOUSEHOLD`가 아닌 생일의 준비 할 일만 이름을 숨긴다 |
| 저절로 넘김 | `zipmori_private.roll_birthdays(now, limit)`: 반복 주기가 있는 생일 가운데 가구 날짜로 날짜가 지난 것을, 오래 지난 것부터 `limit`개까지, 저장된 날짜에 주기를 한 번씩 더해 오늘이거나 그 뒤인 첫 날로 옮긴다. `expires_on`·`schedule_version`·`version`·`updated_at`만 바꾸고 알림을 새 날짜로 다시 잡는다(이전 대기 예약은 취소). 갱신 이력·하트·`round`·`updated_by`는 그대로다. 삭제된 것, 주기가 없는 생일, 다른 카테고리, 닫힌 가족 공간의 것은 건드리지 않는다. 옮긴 개수를 돌려준다. `claim_due_reminders`가 입력을 검사한 뒤 예약을 집기 전에 부른다(같은 `now`·`limit`). 넘기다 오류가 나면 그 실행에서 넘긴 것은 모두 되돌리고 경고(`roll_birthdays: …`)만 남긴 채 예약 처리를 계속한다. 생일은 다음 실행에서 다시 넘긴다 |
| 알림함 | `list_notifications`의 결과에 마지막 열 `category`가 붙는다: `DEADLINE` 알림이면 그 만료일의 카테고리, 아니면 NULL. 행 정책을 거쳐 읽으므로 제목을 읽을 수 있을 때만 값이 있다. 결과 형이 바뀌어 함수를 지우고 다시 만들었고 실행 권한(`authenticated`)을 다시 줬다 |
| 임박 수 | `list_deadlines`의 `due_count`와 `get_home_summary`의 `expiry_count`가 생일을 세지 않는다. 목록 행과 `total_count`에는 그대로 들어간다 |

- 새 함수 둘(`birthday_reminder_to`, `roll_birthdays`)은 `zipmori_private`의 DEFINER 함수이고 어떤 역할에도 실행 권한이 없다. worker는 `claim_due_reminders`로만 생일을 넘긴다.
- 색인 `deadlines_birthdays_to_roll (expires_on) where category = 'BIRTHDAY' and deleted_at is null and repeat_value is not null`: 넘길 생일을 찾는 데 쓴다.
- 앱이 지키는 규칙(서버는 만료일 규칙만 안다): 구성원의 생일은 대상=그 구성원, `SELECTED`+당사자와 등록자를 뺀 활성 구성원 전원(없으면 `PRIVATE`), 담당자 없음, 주기 1 `YEAR`(해마다 같은 날) 또는 없음(직접 정함), 알림 기본 `{0,7}`. 가족 공간에 없는 사람의 생일은 대상 없음+`HOUSEHOLD`. 자기 생일은 등록 화면에서 고를 수 없다. 서버는 대상이 소유자이거나 읽을 수 있는 사람인 생일도 받는다: 그때 그 사람은 읽지만 알림은 받지 않는다.
- 2월 29일: 날짜는 저장된 날짜에서 센다(`날짜 + n × 주기`). 2월 29일 생일은 윤년이 아닌 해에 28일로 저장되고, 그 뒤로는 28일에서 센다.
- 구성원 제거·탈퇴: 당사자가 가족 공간을 나가도 대상은 남는다(S13 규칙). 계정이 지워지면 `release_member_references`가 대상을 비우고 행 버전을 올린다. 그 뒤로는 당사자가 없는 생일이라 읽는 사람 모두에게 알린다. 소유자가 나가면 위 D-11 그대로다(`PRIVATE`는 아무도 못 보고, `SELECTED`는 지정 구성원이 읽기만 한다).

앱: `src/features/deadlines/birthdays.ts`(다가오는 날짜, 볼 사람 정하기, 저장 값, 입력 검증, 상세 문장, 새로 온 가족, 오류 문구), `BirthdayForm.tsx`(등록·수정), `DeadlineFormScreens`(카테고리에 따라 폼을 고름), `DeadlineList`(생일 필터, 그 목록에서 '곧 생일'·'지난 생일'·'생일 검색'으로 불리는 상태 칩과 검색 칸, '가족 생일 등록'), `DeadlineDetail`(생일 문장, 준비 아이디어, 다음 생일 날짜 정하기). 경로는 `/deadlines?category=BIRTHDAY`, `/deadlines/new?category=BIRTHDAY`(달력에서는 `&expires=날짜`), `/deadlines/[id]?category=BIRTHDAY`, `/tasks/new?deadline=ID&title=이름`이다. 36번이 없는 서버에서는 생일 필터가 '서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.'를, 생일 저장이 '저장하지 못했어요. … 서버에 가족 생일 기능이 아직 준비되지 않은 거예요.'를 보이고, 나머지 만료일 화면과 알림함(`category` 열이 없으면 만료로 적음)은 전과 같다.

검증: `scripts/birthday-db.test.mjs`(PGlite)와 `src/features/deadlines/__tests__/`의 `birthdays.test.ts`·`BirthdayScreens.test.tsx`, 점검 SQL [`s23f_family_birthday_check.sql`](../supabase/verification/s23f_family_birthday_check.sql)(`s23f_catalog_ok=true`). 결과는 [상태 파일](../PROJECT_STATE.md)을 따른다. 두 worker가 동시에 넘기는 경쟁(`for update skip locked`)은 단일 세션이라 확인하지 못했다. 서버 적용 순서는 `notification-worker` 재배포 → 34 → 35 → 36이다. worker의 새 일반 문구는 36과 순서가 상관없다(36 전에는 이름을 숨긴 만료일에만 쓰인다).

## 검증과 서버 적용 전 조건

로컬: `scripts/deadline-db.test.mjs`(PGlite)와 `src/features/deadlines/__tests__/`. 결과는 [상태 파일](../PROJECT_STATE.md)을 따른다. PGlite는 단일 세션이라 **별도 세션 두 개가 같은 회차를 동시에 갱신하는 경쟁은 순차 실행과 유일 제약으로만 확인했다.** 알림 시각은 실제 시계(`now()`)와 비교하므로 테스트도 실제 날짜 기준으로 만든다.

서버 적용은 외부 반영이라 사용자 승인 후 진행한다. S12까지 적용·점검한 뒤 적용하고, 적용 후 [S13 점검 SQL](../supabase/verification/s13_deadline_check.sql)이 `s13_catalog_ok=true`를 반환해야 한다. 실제 JWT·PostgREST 경로에서 다른 구성원에게 민감 항목이 보이지 않는지, 서버 시계 기준 상태·알림 시각, S16 worker의 일반 안내 문구 발송은 별도 확인이 필요하다.
