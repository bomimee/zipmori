# 물건 데이터 계약 (S07)

기준: `supabase/migrations/20261211000200_items.sql`. 화면 ITM-001~003과 LOC-003 물건 목록, 테스트 TC-003·004·007이 대상이다. 정책은 [DECISIONS.md](DECISIONS.md)의 P-01·P-06(임시 가정)과 S07 개발 기준을 따른다. **로컬 구현·검증 기준이며 실제 Supabase 서버에는 아직 적용하지 않았다.** 사진(S07-C)은 별도 마이그레이션으로 추가한다.

## 테이블

`public.items`: `id`, `household_id`, `location_id`, `name`(1~100자), `category`, `quantity`(0~999999, 기본 1), `description`(≤1000), `brand`·`model_name`(≤100), `purchase_date`, `tags`(text[], 최대 10개·각 30자), `last_verified_at`·`last_verified_by`, `created_by`, `updated_by`, `created_at`, `updated_at`, `version`, `deleted_at`.

- 카테고리(개발 기본값): `APPLIANCE` 가전, `KITCHEN` 주방, `CLOTHING` 의류·잡화, `LIVING` 생활용품, `TOOL` 공구, `HEALTH` 건강·위생, `DOCUMENT` 서류·문구, `HOBBY` 취미·레저, `OTHER` 기타(기본).
- `(household_id, location_id)` 복합 FK로 다른 가구 장소에는 둘 수 없다. 경로를 물건에 복사하지 않아 상자를 옮기면 내용물 경로가 따라 바뀐다(TC-007).
- RLS는 활성 구성원 조회만 허용한다. 직접 INSERT/UPDATE/DELETE 권한은 없고 쓰기는 RPC만 사용한다. 삭제는 논리 삭제(P-08)다.
- 태그는 앞뒤 공백 제거, 빈 값 제외, 대소문자 무시 중복은 처음 표기만 남긴다.

## RPC

| RPC | 보안 | 동작 |
| --- | --- | --- |
| `create_item(request, household, location, name, category, quantity, description, brand, model_name, purchase_date, tags)` | DEFINER | 이름+장소만으로 저장 가능. 저장한 사람을 마지막 확인자로 기록 |
| `update_item(request, household, item, expected_version, location, …같은 필드)` | DEFINER | 버전 확인. 장소가 바뀌면 수정자를 마지막 확인자로 기록 |
| `move_item(request, household, item, expected_version, location)` | DEFINER | ITM003 위치 이동. 버전 확인, 이동자를 마지막 확인자로 기록 |
| `verify_item_location(request, household, item, expected_location)` | DEFINER | 방금 읽은 장소와 같을 때만 확인자·시각 기록. 내용 버전은 올리지 않아 열려 있는 수정 화면을 막지 않는다 |
| `delete_item(request, household, item, expected_version)` | DEFINER | 논리 삭제 |
| `list_items(household, query, category, location, include_children, sort, after_updated_at, after_name, after_id, limit)` | INVOKER | 이름·브랜드·모델명·태그 부분 검색, 카테고리, 장소(기본 하위 포함) 필터. `UPDATED`(최근 수정순, `(updated_at desc, id desc)`) 또는 `NAME`(`(name, id)`) 커서. 행마다 `location_path`와 필터 기준 `total_count` |
| `get_item(household, item)` | INVOKER | 상세 필드·경로·마지막 확인 |

장소 RPC 변경: `delete_location`은 활성 물건이 있어도 `LOCATION_NOT_EMPTY`로 거절한다. `list_locations`·`get_location`은 결과 형식이 바뀌어 다시 만들었다. 이제 `item_count`(직접 보관)와 `total_item_count`(하위 포함)를 반환한다.

쓰기는 S06과 같이 가구 행 잠금 → 권한 → 영수증 재시도 → 버전 → 장소 확인 순서로 처리한다. 장소 삭제와 물건 저장이 같은 잠금을 쓰므로 삭제 중인 장소에 물건이 들어가지 않는다. 오류: `22023 VALIDATION_ERROR`·`LOCATION_REQUIRED`, `PT404 NOT_FOUND`·`LOCATION_NOT_FOUND`, `PT409 ITEM_CHANGED`·`ITEM_MOVED`, 같은 요청 UUID의 다른 입력 `PT409 CONFLICT`, `42501`, `28000`.

## 앱

- API·검증: `src/features/items/items.ts`, 목록·상세 훅 `useItems.ts`. 공통 목록/상세 로딩은 `src/shared/data.ts`, 요청 UUID·단일 실행은 `src/shared/commands.ts`를 장소와 함께 쓴다.
- ITM-001 `ItemList`(물건 탭): 검색, 필터·정렬(카테고리·위치·정렬), 물건 수, 더 보기, 선택 모드(다른 화면의 물건 선택). ITM-002 `ItemForm`: 이름·보관 장소만 기본 노출하고 나머지는 "추가 정보"에 둔다. 장소 선택 중 새 장소 추가, 같은 장소 같은 이름 경고, 저장 후 같은 장소에 다음 물건 등록을 지원한다. ITM-003 `ItemDetail`: 위치 확인 직전 최신 위치를 다시 읽고 바뀌었으면 확인하지 않는다. 위치 이동, 수정, 삭제를 제공한다. LOC-003은 `LocationItems`로 직접 보관 물건과 총 개수를 보여준다.
- 경로: 물건 탭(`/items`), `/items/[id]`, `/items/new?location=`, `/items/edit?id=`. 보관 장소 목록의 `전체 물건 보기`는 물건 탭으로 돌아간다.
- 연결 소모품·연관 할 일·소모품 등록 버튼은 S09·S12에서 연결한다.

## 검증과 서버 적용 전 조건

로컬: `scripts/item-db.test.mjs`(PGlite)와 `src/features/items/__tests__/`. 결과는 [상태 파일](../PROJECT_STATE.md)을 따른다. PGlite는 단일 세션이라 **별도 세션 동시 위치 수정 경쟁은 검증하지 않았다.** 같은 버전으로 이동한 두 번째 요청의 거절은 순차 실행으로만 확인했다.

서버 적용은 외부 반영이라 사용자 승인 후 진행한다. S06과 같이 실제 객체·이력을 먼저 대조한다. 적용 후 [읽기 전용 점검 SQL](../supabase/verification/s07_item_check.sql)이 `s07_catalog_ok=true`를 반환해야 한다. 기준은 함수 14/14, 장소 조회의 물건 수 열, 테이블 RLS·SELECT 전용·정책·제약, 이력 1건·로컬 MD5 `f7e46f76ed8000d5ddf754287683efbf`·28204바이트 일치다. 적용 전에는 연결된 실제 앱에서 물건 RPC가 없어 물건 탭이 오류를 표시한다. 장소 화면은 새 열 없이도 동작하지만 장소 물건 목록은 오류를 표시한다.
