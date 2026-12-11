# 보관 장소 데이터 계약 (S06)

기준: `supabase/migrations/20261211000100_locations.sql`. 화면 LOC-001~003, 테스트 TC-005. 정책은 [DECISIONS.md](DECISIONS.md)의 P-06(임시 가정)과 S06 개발 기준을 따른다. **2026-12-11 실제 Supabase 서버에 적용했고 카탈로그 점검을 통과했다. 실제 JWT·별도 세션 서비스 검증은 남아 있다.**

## 테이블과 권한

`public.locations`: `id`, `household_id`, `parent_id`(null=최상위), `name`(1~100자), `kind`(`ROOM`·`FURNITURE`·`SHELF`·`BOX`·`OTHER`), `description`(1~1000자 또는 null), 작성·수정자, 생성·수정 시각, `version`, `deleted_at`.

- 부모는 복합 FK `(household_id, parent_id) → (household_id, id)`로 **같은 가구만** 가리킨다. 자기 자신 부모는 CHECK로도 막는다.
- 활성 구성원은 관리자·일반 구분 없이 장소를 조회·생성·수정·이동·삭제한다(P-02). 비구성원·제거된 구성원·anon은 거절된다.
- RLS는 활성 구성원에게 삭제되지 않은 행의 SELECT만 허용한다. 직접 INSERT/UPDATE/DELETE 권한은 없고 쓰기는 아래 RPC로만 한다.

## RPC

| RPC | 입력 | 성공 결과 |
| --- | --- | --- |
| `create_location` | `p_request_id`, `p_household_id`, `p_parent_id`, `p_name`, `p_kind`, `p_description` | `household_id`, `location_id`, `version` |
| `update_location` | `p_request_id`, `p_household_id`, `p_location_id`, `p_expected_version`, `p_parent_id`, `p_name`, `p_kind`, `p_description` | `household_id`, `location_id`, `version` |
| `delete_location` | `p_request_id`, `p_household_id`, `p_location_id`, `p_expected_version` | `household_id`, `location_id`, `version`, `deleted` |
| `list_locations` | `p_household_id`, `p_parent_id`, `p_query`, `p_after_name`, `p_after_id`, `p_limit`(1~50) | 행 목록 |
| `get_location` | `p_household_id`, `p_location_id` | 한 행 |

조회 행은 `id`, `parent_id`, `name`, `kind`, `description`, `version`, `child_count`(활성 직계 하위 수), `path`(최상위→직계 부모의 `{id, name}` 배열)이다. 조회 RPC는 호출자 권한(SECURITY INVOKER)으로 실행돼 행과 경로 모두 RLS를 따른다. `p_query`가 있으면 모든 단계에서 이름 부분 일치를 찾고, 없으면 `p_parent_id`의 직계 하위만 반환한다. 정렬과 커서는 `(name, id)`다. 앱은 50건이 찬 경우에만 다음 페이지를 요청한다.

쓰기 RPC는 기존 가구 명령과 같은 형식이다. 요청 UUID·입력 해시 영수증으로 재시도는 같은 결과를, 같은 UUID의 다른 입력은 `PT409`를 반환한다. 성공한 수정의 재시도는 이후 버전이 바뀌어도 영수증을 반환한다. 이름·설명은 양끝 공백을 제거하고, 빈 설명은 null로 저장한다.

## 계층 규칙

- **가구 행 잠금 직렬화**: 모든 장소 쓰기는 가구 행을 `FOR UPDATE`로 잠근 뒤 권한·버전·계층을 검사한다. 같은 가구의 동시 이동이 서로의 검사를 우회해 순환을 만들지 못한다. 잠금 순서는 초대·제거·이전 명령과 같다.
- **순환 차단(TC-005)**: 새 부모에서 위로 올라가며 이동 대상이 나오면 `22023 LOCATION_CYCLE`. 자기 자신·자손 아래 이동이 여기에 해당한다.
- **깊이 6단계**: 새 부모의 깊이 + 이동하는 하위 트리의 높이가 6을 넘으면 `22023 LOCATION_TOO_DEEP`. 상위가 이동해도 하위 행의 version은 바뀌지 않고 경로만 새로 계산된다.
- **부모 확인**: 같은 가구의 활성 장소가 아니면 `PT404 PARENT_NOT_FOUND`. 다른 가구의 장소는 존재 여부를 드러내지 않는다.
- **삭제**: 논리 삭제(P-08). 활성 하위 장소가 있으면 `22023 LOCATION_NOT_EMPTY`, 연쇄 삭제는 없다. 물건 존재 검사는 S07에서 `delete_location`에 추가한다.
- **버전**: 수정·이동·삭제는 `p_expected_version`이 현재와 다르면 `PT409 LOCATION_CHANGED`. 앱은 자동으로 덮어쓰지 않고 최신 내용을 다시 읽게 한다.

## 앱 연결

- API·타입·오류 문구: `src/features/locations/locations.ts`. 조회 상태·명령 실행: `useLocations.ts`.
- LOC-001 `LocationBrowser`(탐색·검색·선택 모드), LOC-002 `LocationForm`(+`LocationFormScreens`), LOC-003 `LocationDetail`, 삭제 `LocationDelete`.
- 경로: 물건 탭 → `/locations`, `/locations/[id]`, `/locations/new?parent=`, `/locations/edit?id=`. 인증·가구 확인은 탭과 같은 `RequireHousehold`를 사용한다. 화면 복귀·앱 복귀 시 다시 조회한다.
- 선택 모드는 이동 대상과 그 하위, 6단계 장소를 고를 수 없게 표시하지만 최종 판단은 서버가 한다.

## 검증과 서버 적용

로컬: `scripts/location-db.test.mjs`(PGlite)와 `src/features/locations/__tests__/`. 결과는 [상태 파일](../PROJECT_STATE.md)을 따른다. PGlite는 단일 세션이라 **별도 세션 동시 이동 경쟁은 검증하지 않았다.**

서버 적용은 외부 반영이라 사용자 승인 후 진행했다(2026-12-11). 먼저 실제 객체·이력을 대조했다. 적용 후 [읽기 전용 점검 SQL](../supabase/verification/s06_location_check.sql)은 10:25 KST에 `s06_catalog_ok=true`를 반환했다. 함수 10/10에서 authenticated 실행 범위·SECURITY DEFINER/INVOKER 구분·빈 search_path·anon/PUBLIC 실행 없음을 확인했다. 테이블 RLS·SELECT 전용·정책·제약과 이력 1건·로컬 파일 MD5 일치도 확인했다. Advisor 결과와 적용 방식은 [상태 파일](../PROJECT_STATE.md)의 S06 서버 적용 결과를 따른다. 이 점검은 객체·권한만 확인한다. 실제 JWT로 두 가구 격리, 별도 세션의 동시 이동 순환 방지, 제거 직후 거절을 확인하기 전에는 서비스 검증 완료로 기록하지 않는다.
