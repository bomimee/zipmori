# 소모품 데이터 계약 (S12)

기준: `supabase/migrations/20261211000800_consumables.sql`. 화면 CNS-001~003과 TC-008~010이 대상이다. 정책은 [DECISIONS.md](DECISIONS.md)의 P-02·D-04·D-07·D-08·D-09와 S12 개발 기준을 따른다. **2026-12-15 실제 Supabase 서버에 적용했고 카탈로그 점검을 통과했다. 실제 JWT·별도 세션 서비스 검증은 남아 있다.** 물건(`public.items`)과 할 일의 가구 날짜 함수(`zipmori_private.household_today`)를 쓰므로 S07~S11 마이그레이션 뒤에 적용한다.

## 데이터

| 객체 | 내용 |
| --- | --- |
| `public.consumables` | 같은 가구의 살아 있는 물건 1개에 속한 소모품. 이름(1~100자), 최근 교체일, 주기(1~999, `DAY`·`WEEK`·`MONTH`), 다음 교체일(최근 교체일 이후), 담당자(선택, 활성 구성원), 알림 시점 `reminders`(며칠 전 0~30, 최대 5개, 정렬·중복 제거, 기본 `{0,3}`), 규격(100자), 구매 링크(http/https, 2000자), 메모(1000자), 현재 교체 회차 `round`, 예약 버전 `schedule_version`, 행 버전 `version`, 논리 삭제 |
| `public.consumable_replacements` | 교체 이력. 회차마다 1행(`(consumable_id, round)` 유일): 실제 교체일, 그때 예정이던 날짜, 새 다음 교체일, 당시 주기, 교체한 사람 |
| `zipmori_private.reminders` | S16이 보낼 알림 예약(아웃박스). 대상·예약 버전·예정일·며칠 전·알림 시각·`PENDING`/`PROCESSED`/`CANCELLED`. 구성원은 읽을 수 없다 |

- 다음 교체일 계산(CNS002_EVT_Calculate): 실제 교체일 + 주기. 월 주기는 달력 기준이며 없는 날짜는 그달 말일이다(1/31+1개월=2/28, 윤년 2/29). 매번 실제 교체일에서 다시 센다(D-09). 앱 `nextReplaceDate`도 같은 규칙이다. 다음 교체일을 직접 정하면 그 날짜를 저장한다.
- 상태(가구 날짜, D-04·D-07): 다음 교체일이 오늘보다 앞이면 `OVERDUE`, 오늘~7일 뒤면 `DUE_SOON`, 그 뒤면 `NORMAL`. 저장하지 않고 조회 때 계산하며 `days_left`(음수=지남)를 함께 준다.
- 알림 예약(D-07): 다음 교체일의 N일 전 09:00(가구 시간대). 지나간 시각은 만들지 않는다. 다음 교체일이나 알림 시점이 바뀌면(등록·교체·수정) 예약 버전을 올리고 같은 트랜잭션에서 이전 버전의 대기 예약을 `CANCELLED`로 바꾼 뒤 새 예약을 넣는다. 삭제는 대기 예약을 모두 취소한다. 받는 사람은 보낼 때 정한다(P-04): 담당자가 활성 구성원이면 그 사람, 아니면 등록한 사람(활성일 때). 둘 다 없으면 받는 사람이 없고(전체 발송 금지) 조회의 `reminder_to`가 NULL이라 화면이 `담당 재지정 필요`를 표시한다. 같은 규칙을 `zipmori_private.consumable_reminder_to`가 목록·상세·worker에 함께 적용한다.

## 명령과 조회

| RPC | 보안 | 동작 |
| --- | --- | --- |
| `create_consumable(request, household, item, name, last_replaced_on, cycle_value, cycle_unit, next_replace_on, assignee, reminders int[], model_number, purchase_url, description)` | DEFINER | CNS002_BTN_Save. 다음 교체일 NULL이면 계산. 응답 `{consumable_id, version, round, next_replace_on, reminders_scheduled}` |
| `update_consumable(request, household, consumable, expected_version, …같은 필드)` | DEFINER | CNS-002 EDIT. 버전 확인(`PT409 CONSUMABLE_CHANGED`). 다음 교체일·알림 시점이 바뀔 때만 다시 예약(`rescheduled`) |
| `replace_consumable(request, household, consumable, expected_round, replaced_on)` | DEFINER | CNS001_BTN_Complete·CNS003_BTN_Replace. 화면이 본 회차를 확인하고, 이미 완료된 회차면 `PT409 ALREADY_REPLACED`, 그 밖의 불일치는 `CONSUMABLE_CHANGED`. 이력 1행, 최근·다음 교체일, 회차+1, 새 알림 예약을 한 트랜잭션에 저장 |
| `delete_consumable(request, household, consumable, expected_version)` | DEFINER | CNS003_BTN_Delete. 논리 삭제, 이력 보존, 대기 예약 취소(`reminders_cancelled`) |
| `list_consumables(household, status, query, item, after_next_date, after_id, limit≤50)` | INVOKER | CNS-001. 상태 필터 `ALL`·`DUE_SOON`·`OVERDUE`·`NORMAL`, 이름·물건 이름·규격 검색, 물건 범위(ITM003_LinkedConsumables), 다음 교체일 오름차순 커서. `reminder_to`(P-04 받는 사람), `total_count`와 `due_count`(범위 안의 임박+지남, 상태·검색과 무관) |
| `get_consumable(household, consumable)` | INVOKER | CNS-003. 물건 이름·장소 경로·상태·D-day·담당·`reminder_to`·알림 시점·규격·구매 링크·회차·버전 |
| `list_consumable_replacements(household, consumable, limit≤100)` | INVOKER | CNS003_History, 최신 회차부터 |
| `claim_due_reminders(now, limit≤500)` | DEFINER, service_role 전용 | S16 worker. 시각이 된 대기 예약을 `PROCESSED`로 바꾸고 받는 사람(P-04, 없으면 빈 배열이며 발송하지 않음)과 함께 돌려준다. `SKIP LOCKED`로 같은 예약을 두 번 주지 않는다. S13이 만료일 예약과 `sensitive` 열을 더해 다시 만들었다([DEADLINE_DB.md](DEADLINE_DB.md)). **S16이 같은 이름·인자로 다시 만들어 알림함 행·푸시 작업까지 만든다**(`outcome` 열, 하루 지난 예약은 `EXPIRED`; [NOTIFICATION_DB.md](NOTIFICATION_DB.md)) |
| `delete_item`(다시 만듦) | DEFINER | 살아 있는 소모품이 있는 물건은 `22023 ITEM_HAS_CONSUMABLES`로 거절한다(ITM-003 예외). 소모품을 먼저 삭제한다 |

입력 오류는 `22023`: 빈 이름·101자, 주기 0·1000, 없는 단위, 알림 31일·음수·NULL·6개, 길이 초과는 `VALIDATION_ERROR`, 웹 주소가 아니면 `INVALID_URL`, 다음 교체일이 최근 교체일과 같거나 앞서면 `NEXT_BEFORE_LAST`, 오늘 뒤의 최근·실제 교체일은 `FUTURE_DATE`, 최근 교체일보다 앞선 실제 교체일은 `BEFORE_LAST_REPLACEMENT`, 활성 구성원이 아닌 담당자는 `ASSIGNEE_NOT_MEMBER`. 다른 가구·삭제된 물건은 `PT404 ITEM_NOT_FOUND`. 구성원이 제거되면 트리거가 그 사람이 담당하던 소모품의 담당을 비운다(D-08, 이후 알림은 등록한 사람에게, 그도 없으면 재지정 필요).

앱(S12-A): `src/features/consumables/consumables.ts`(상태·주기·알림 선택지, 같은 날짜 규칙의 다음 교체일, 기본값·수정 사본, 입력 검증, D-day·주기·알림 문장, 오류 문구, 명령·조회 래퍼).

화면(S12-B): `ConsumableList`(CNS-001 `/consumables`, 교체 임박·지남 수, 상태 필터·검색, 임박·지남 행의 `오늘 교체 완료`), `ConsumableForm`·`ConsumableFormScreens`(CNS-002 `/consumables/new?item=`·`/consumables/edit?id=`, 물건 선택·그 자리 새 물건 등록, 자동 계산/직접 정하기, 담당·알림 시점·규격·재구매 링크·메모), `ConsumableDetail`(CNS-003 `/consumables/[id]`, 일정·보관 위치·규격·구매 링크·교체 이력, 실제 교체일 기록, 설정 변경, 관련 물건, 교체 할 일 만들기, 관리 삭제), `ItemConsumables`(ITM-003 연결 소모품). 물건 탭의 `소모품 교체 관리`(ITM001_BTN_Consumables), 물건 저장 후 `이 물건의 소모품 등록`(ITM002_BTN_AddConsumable), 물건 상세의 `이 물건의 소모품 등록`(ITM003_BTN_AddConsumable)이 진입점이다. 교체 확인은 화면이 본 회차로 보내고, 충돌이면 최신 일정을 다시 읽는다. 실제 알림 발송은 S16 전까지 준비 중으로 안내한다.

장보기 목록(S23-G): 교체 임박·지남인 소모품은 지금 회차의 부품을 샀다는 표시가 없는 동안 가족의 장보기 목록에 올라온다. 위의 상태 규칙을 그대로 쓰고, 소모품의 행과 명령은 바꾸지 않는다. 목록에서 '샀어요'를 눌러도 교체로 기록되지 않는다([장보기 목록 계약](SHOPPING_DB.md)).

## 검증과 서버 적용 전 조건

로컬: `scripts/consumable-db.test.mjs`(PGlite)와 `src/features/consumables/__tests__/`. 결과는 [상태 파일](../PROJECT_STATE.md)을 따른다. PGlite는 단일 세션이라 **별도 세션 두 개가 같은 회차를 동시에 완료하는 경쟁은 순차 실행과 유일 제약으로만 확인했다.** 알림 시각은 실제 시계(`now()`)와 비교하므로 테스트도 실제 날짜 기준으로 만든다.

서버 적용은 외부 반영이라 사용자 승인 후 진행한다. S11까지 적용·점검한 뒤 적용하고, 적용 후 [S12 점검 SQL](../supabase/verification/s12_consumable_check.sql)이 `s12_catalog_ok=true`를 반환해야 한다. 실제 JWT·PostgREST 경로, 서버 시계 기준 상태·알림 시각, S16 worker의 실제 발송은 별도 확인이 필요하다.
