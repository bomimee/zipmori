# 통합 검색·가족 활동 조회 계약 (S15)

기준: `supabase/migrations/20261211001100_search.sql`(S15-A)과 `20261211001200_activity.sql`(S15-B). 화면 COM-003·FAM-003과 TC-018이 대상이다. 정책은 [DECISIONS.md](DECISIONS.md)의 P-05·D-08·D-10·D-11과 S15 개발 기준을 따른다. **2026-12-15 실제 Supabase 서버에 적용했고 카탈로그 점검을 통과했다. 실제 JWT·별도 세션 서비스 검증은 남아 있다.** 물건(S07)·장소(S06)·할 일(S09~S11)·소모품(S12)·만료일(S13) 테이블과 함수를 읽으므로 S14 마이그레이션 뒤에 적용한다.

## 원칙

- 검색은 `SECURITY INVOKER`다. 물건·장소·할 일·만료일의 행 정책이 호출자가 찾고, 제목·미리보기를 보고, 건수에 넣을 수 있는 것을 정한다. 다른 가구 행, 읽을 수 없는 `PRIVATE`·`SELECTED` 만료일과 그 준비 할 일은 결과에도 건수에도 없다(TC-018·P-05·D-10). 관리자도 예외가 없다.
- 가족 활동은 삭제된 원본의 기록도 남겨야 해서(행 정책은 삭제된 행을 숨긴다) `SECURITY DEFINER`로 읽고 규칙을 직접 적용한다. 만료일 갱신과 준비 할 일의 기록은 S13의 `deadline_readable`(삭제 후에도 범위를 넓히지 않음, D-10·D-11)을 따른다. 그 밖의 기록은 가구 구성원 모두가 본다.
- 이력에는 ID와 종류만 저장하고 이름·메모를 복사하지 않는다. 제목은 조회할 때 원본에서 읽으므로 바뀐 이름이 그대로 보인다.
- 검색은 가구 ID로 범위를 좁힌 대소문자 무시 부분 일치(`strpos(lower(…))`)다. `%`·`_`도 글자 그대로 찾는다. 가족 규모 데이터라 `pg_trgm` 확장과 새 검색 인덱스는 두지 않는다. 기존 (household_id, id) 인덱스가 스캔을 가구 안으로 제한한다.

## 테이블

| 테이블 | 내용 | 권한 |
| --- | --- | --- |
| `search_history` | COM003_RecentKeywords. (가구, 사용자, 검색어, 검색 시각). 검색어는 1~100자, 같은 가구·사용자 안에서 대소문자 무시 유일. 구성원 FK | RLS. 본인 행만 읽기(가구 구성원일 때). 쓰기 권한 없음(DEFINER 함수만 기록·삭제) |
| `item_events` | 물건 이력: `CREATED`·`UPDATED`·`MOVED`(이전·새 위치)·`VERIFIED`·`DELETED`, 행위자, 시각. ID는 넣은 순서(identity) | RLS, 직접 권한 없음. `list_family_activity`로만 읽는다 |

- `record_item_event` 트리거(물건 insert·update 뒤): 등록→`CREATED`, `deleted_at` 설정→`DELETED`, 위치 변경→`MOVED`, 위치 그대로 확인 시각만 바뀜→`VERIFIED`, 이름·카테고리·수량·메모·브랜드·모델·구입일·태그 변경→`UPDATED`(이동과 함께면 둘 다). 모든 물건 명령과 상자 일괄 등록이 같은 경로로 기록된다. 행위자는 호출자, 없으면 수정자·등록자.
- 백필: 이 마이그레이션 전에 있던 물건은 등록 시각으로 `CREATED`, 삭제된 물건은 삭제 시각으로 `DELETED`를 남긴다.
- `forget_removed_member_searches` 트리거: 구성원이 제거되면 그 가구의 최근 검색어를 지운다(D-08).
- 인덱스: `search_history` (가구, 사용자, 시각 desc), `item_events`·`task_events`·`consumable_replacements`·`deadline_renewals` (가구, 시각 desc).

## 조회

| RPC | 보안 | 동작 |
| --- | --- | --- |
| `search_household(household, keyword, category 기본 ALL, limit 1~50 기본 5)` | INVOKER | COM003_EVT_Search·BTN_Filter. 유형(`ITEM`·`LOCATION`·`TASK`·`DEADLINE`)마다 `limit`개와 그 유형의 전체 건수 `kind_count`. 유형 순서는 물건→장소→할 일→만료일, 유형 안에서는 검색어로 시작하는 제목 먼저, 제목(대소문자 무시), ID. 검색어를 호출자의 최근 검색어로 기록 |
| `list_recent_searches(household)` | INVOKER | 내 최근 검색어 10개, 최신순 |
| `clear_recent_searches(household)` | DEFINER | COM003_BTN_DeleteHistory. 이 가구의 내 검색어만 지우고 지운 수를 반환 |
| `list_family_activity(household, type 기본 ALL, member, from, to, before_at, before_key, limit 1~50 기본 20)` | DEFINER | FAM003_ActivityList·TotalCount·LoadMore. `kind`(`TASK`·`ITEM`·`CONSUMABLE`·`DEADLINE`), `action`, 행위자, 시각, 원본 ID, 제목, 물건 이름(교체), `detail`, `source_deleted`, `cursor_key`, 조건 전체 건수 `total_count` |

- 검색 대상: 물건(이름·브랜드·모델·메모·태그, 위치 경로·카테고리), 장소(이름·메모, 부모 경로·종류), 할 일(제목·메모, 가장 이른 열린 회차 없으면 마지막 회차의 기한·상태·기한 지남), 만료일(제목·메모, 카테고리·만료일·상태·만료됨·공개 범위). 검색어는 앞뒤 공백을 지운 1~100자.
- 최근 검색어: 같은 검색어(대소문자 무시)는 마지막 표기로 맨 위에 오고, 가구·사용자마다 최신 10개만 남는다. 거절된 검색은 남지 않는다. 구성원이 아닌 가구에는 남지 않는다.
- 활동 종류: 할 일 이력(등록·수정·시작·완료·완료 취소·삭제·담당 해제·단계·반복), 물건 이력, 소모품 교체(`REPLACED`, 교체일·다음 교체일), 만료일 갱신(`RENEWED`, 이전·새 만료일). 원본 ID는 할 일 회차·물건·소모품·만료일이다.
- 기간은 가구 시간대의 날짜이며 양 끝을 포함한다(`from` 00:00 ≤ 시각 < `to`+1일 00:00). 멤버 필터는 행위자 기준이다. 제거된 구성원의 지난 기록은 남는다.
- 페이지: 시각 desc, `cursor_key` desc. 다음 쪽은 마지막 행의 `occurred_at`·`cursor_key`를 그대로 넘긴다. 같은 시각의 기록도 빠지거나 겹치지 않는다.
- 입력 오류는 `22023 VALIDATION_ERROR`: 가구 없음, 빈 검색어·101자 이상, 모르는 유형·NULL, 한도 밖, 날짜 없음, `to < from`, 커서 반쪽. 구성원이 아니면 `42501 FORBIDDEN`. 익명에는 실행 권한이 없다.

## 앱

- `src/features/search/{search.ts,SearchView.tsx}`·`app/search.tsx`(COM-003): 홈의 `검색`(HOM001_BTN_Search)으로 연다. 검색어·검색 범위(전체·물건·장소·할 일·만료일), 검색 전에는 최근 검색어(다시 검색, 확인 후 기록 지우기), 결과는 유형별 카드(`물건 N개`)와 행 문장(위치·종류·기한·상태·공개 범위), 전체 보기에서 5개를 넘으면 `… 모두 보기`로 그 유형만 50개까지. 결과를 누르면 원본 상세(`/items`·`/locations`·`/tasks`·`/deadlines`)가 다시 권한을 확인한다.
- `src/features/activity/{activity.ts,ActivityView.tsx}`·`app/activity.tsx`(FAM-003): 가족 탭 관리 화면의 `가족 활동 보기`로 연다. 유형·구성원·기간(기본 최근 30일) 필터, `조건 적용`·`초기화`, 기간과 전체 건수, 행 문장(누가·무엇을·바뀐 내용·언제·삭제된 항목), 20개씩 `더 보기`. 삭제된 원본의 기록은 열 수 없다. 화면에 돌아오면 다시 읽는다.

## 검증과 서버 적용 전 조건

로컬: `scripts/search-db.test.mjs`·`scripts/activity-db.test.mjs`(PGlite)와 `src/features/search/__tests__/`·`src/features/activity/__tests__/`. 결과는 [상태 파일](../PROJECT_STATE.md)을 따른다. PGlite는 단일 세션이라 실제 JWT·PostgREST 경로의 행 정책은 별도 확인이 필요하다.

서버 적용은 외부 반영이라 사용자 승인 후 진행한다. S14까지 적용·점검한 뒤 `20261211001100`→`20261211001200` 순서로 적용하고, 적용 후 [S15 점검 SQL](../supabase/verification/s15_search_activity_check.sql)이 `s15_catalog_ok=true`를 반환해야 한다. 활동 마이그레이션은 기존 물건 수만큼 백필 행을 넣는다. 다른 구성원 계정에서 민감 만료일이 검색·활동에 나오지 않는지와 서버 시계 기준 기간 경계는 실제 서버에서 확인해야 한다.
