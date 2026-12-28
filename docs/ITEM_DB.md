# 물건 데이터 계약 (S07)

기준: `supabase/migrations/20261211000200_items.sql`. 화면 ITM-001~003과 LOC-003 물건 목록, 테스트 TC-003·004·007이 대상이다. 정책은 [DECISIONS.md](DECISIONS.md)의 P-01·P-06(임시 가정)과 S07 개발 기준을 따른다. **2026-12-15 실제 Supabase 서버에 적용했고 카탈로그 점검을 통과했다. `photo-cleanup`도 배포했고, 같은 날 비밀·Vault·매일 04:00 KST 예약을 걸었다(시험 호출 200, 대상 0). 실제 JWT·Storage API 서비스 검증은 남아 있다.** 사진(S07-C)은 `20261211000300_photos.sql`로 추가했고 아래 사진 절을 따른다.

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

## 사진 (S07-C, `20261211000300_photos.sql`)

물건·보관 장소 사진(ITM002_Photo, ITM003_Photos, LOC002_Photo, LOC003_Photos)을 함께 다룬다.

- 버킷 `item-photos`: 비공개, 파일당 10MB(10485760바이트), `image/jpeg`·`image/png`·`image/webp`만 허용한다. 파일 이름은 `{household_id}/{photo_id}.{jpg|png|webp}`이다. 가구 대표 사진 `household-photos`(S03)와는 별도다.
- `public.photos`: 물건 또는 장소 하나(`photos_one_target`)에 속하며 같은 가구 복합 FK를 쓴다. 상태는 `PENDING`(예약) → `READY`(업로드 확인)로 바뀌고, 삭제는 `deleted_at`, 파일 정리 완료는 `purged_at`으로 표시한다. 인증 사용자는 같은 가구의 READY·미삭제 행만 SELECT할 수 있다(쓰기 권한 없음).
- 개수: 물건·장소마다 살아 있는 사진(READY+예약)은 최대 5장이다. 한 시간 넘게 완료되지 않은 예약은 다음 예약 때 자리를 비운다.
- Storage 정책(`zipmori_private.photo_object_access`): 업로드는 **자기 예약 파일 이름만**, 덮어쓰기(UPDATE)는 불가다. 읽기는 같은 가구의 READY 사진이다. 삭제는 삭제된 사진 파일이나 자기 예약 파일만 허용한다. Storage API의 업로드·삭제 응답이 행을 다시 읽으므로 삭제 가능한 파일도 SELECT를 허용한다.
- 물건·장소가 논리 삭제되면 트리거가 그 사진을 함께 삭제 처리한다. 장소는 하위·물건이 있으면 삭제되지 않으므로 대상은 빈 장소의 사진이다.

| RPC | 보안 | 동작 |
| --- | --- | --- |
| `begin_photo_upload(request, household, target_kind ITEM/LOCATION, target, content_type)` | DEFINER | 가구 잠금, 대상 확인(`PT404 TARGET_NOT_FOUND`), 5장 제한(`22023 PHOTO_LIMIT`), 예약 생성. `photo_id`·`object_name` 반환 |
| `complete_photo_upload(request, household, photo)` | DEFINER | 자기 예약만. 파일이 없으면 `22023 PHOTO_NOT_UPLOADED`, 있으면 READY |
| `delete_photo(request, household, photo)` | DEFINER | 구성원 누구나 READY 사진을, 예약은 만든 사람만 삭제 처리. 파일 이름 반환 |
| `list_photos(household, target_kind, target)` | INVOKER | READY 사진을 오래된 순으로. 삭제·미접근 대상은 `PT404 TARGET_NOT_FOUND` |
| `photo_cleanup_candidates(max_rows)`·`mark_photo_objects_purged(names)` | DEFINER, **service_role 전용** | 정리 작업용. Edge Function이 API로 부르도록 `public`에 두고 authenticated·anon 실행은 회수했다 |

앱 흐름(`src/features/photos/`): `pickPhoto`(expo-image-picker, 앨범은 시스템 선택기라 권한 요청 없음, 카메라는 권한 요청, JPEG 품질 0.8, iOS 호환 표현 JPEG). `uploadPhoto`는 형식·10MB를 기기에서 먼저 확인한다. 기기에서는 고른 파일을 `expo-file-system`으로 읽고, 바이트 앞부분이 JPG·PNG·WEBP가 아니면 올리지 않는다(S22-H). 그다음 예약 → `upload(upsert:false)` → 완료 순서로 진행한다. 예약 뒤 실패하면 예약 삭제와 파일 제거를 시도하고 원래 오류를 보여준다. `deletePhoto`는 삭제 처리 후 파일을 지우며, 파일 제거 실패는 정리 작업에 맡긴다. 목록은 1시간 서명 URL로 표시하고 앱 복귀·새로고침 때 다시 발급한다. `PhotoSection`은 물건 상세(`/items/[id]`)와 장소 상세(`/locations/[id]`)에 있으며 추가·삭제는 즉시 저장된다. 등록·수정 폼은 최소 입력을 유지한다(DECISIONS S07-C).

정리 작업(`supabase/functions/photo-cleanup/`): `photo_cleanup_candidates`가 삭제된 사진, 하루 넘게 버려진 예약, 행이 없는 버킷 파일을 이름순으로 준다. Storage API로 지우고 `mark_photo_objects_purged`로 표시한다. 살아 있는 사진은 표시되지 않는다. 100개씩 최대 10묶음을 처리하며, 파일 제거가 실패하면 표시하지 않고 멈춰 다음 실행에서 다시 시도한다. 함수는 `POST`와 `x-cleanup-secret` 헤더가 함수 비밀 `PHOTO_CLEANUP_SECRET`과 같을 때만 실행한다(`config.toml`의 `verify_jwt=false`). 핵심 로직 `cleanup.mts`는 `scripts/photo-db.test.mjs`에서 PGlite로 검증한다. **함수는 2026-12-15에 배포했고, 같은 날 매일 04:00 KST 예약을 걸었다(아래 명령).** 정리는 하루 1회라, 다음 정리 전까지는 앱의 파일 제거가 실패한 경우 지워진 사진 파일이 버킷에 남는다. 이 파일은 목록에 나오지 않는다. 다만 제거를 위해 SELECT를 허용하므로 파일 이름을 아는 같은 가구 구성원은 정리 전까지 접근할 수 있다(탈퇴·제외된 구성원과 다른 가구는 불가).

```sql
-- 하루 1회(pg_cron + pg_net, 04:00 KST). 비밀은 Vault에 두고 SQL에 쓰지 않는다. 모두 사용자 승인 뒤 실행한다.
-- 확장을 켜는 명령은 RELEASE.md 3절 예약 실행 기록에 있다. 운영 프로젝트는 2026-12-15에 이 명령으로 걸었다.
--    select vault.create_secret('<PHOTO_CLEANUP_SECRET과 같은 값>', 'photo_cleanup_secret');
select cron.schedule('photo-cleanup', '0 19 * * *', $$
  select net.http_post(
    url := 'https://<project-ref>.supabase.co/functions/v1/photo-cleanup',
    headers := jsonb_build_object('content-type', 'application/json',
      'x-cleanup-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'photo_cleanup_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000);
$$);
-- 관측: 함수 응답 {removed, purged, batches, complete}. removed는 지운 파일, purged는 지움 표시한 행, complete=false면 다음 실행이 이어 간다.
-- 멈춤: select cron.unschedule('photo-cleanup');
```

## 상자 일괄 등록 (S08, `20261211000400_item_batches.sql`)

ITM-004와 TC-006이 대상이다. `create_items_in_box(request, household, location, names text[], category)`(DEFINER)는 이름 목록을 한 명령으로 저장한다. 순서는 입력 검증 → 가구 잠금 → 영수증 재시도 → 장소 확인 → 상자 유형 확인 → 일괄 삽입 → 영수증이다.

- 이름은 앞뒤 공백을 지운 뒤 1~100자여야 한다. 하나라도 비었거나 길면 `22023 VALIDATION_ERROR`로 **전체를 거절**한다. 빈 줄 제거는 앱이 먼저 한다. 0건은 `BATCH_EMPTY`, 51건 이상은 `BATCH_TOO_LARGE`, 장소 없음은 `LOCATION_REQUIRED`, 삭제·다른 가구 장소는 `PT404 LOCATION_NOT_FOUND`다. 상자(`BOX`)가 아닌 장소는 `22023 BOX_REQUIRED`다.
- 모든 물건은 공통 분류(기본 `OTHER`), 수량 1, 등록자를 마지막 확인자로 저장한다. 같은 이름은 허용한다(P-01).
- 같은 요청 UUID·같은 입력은 첫 영수증(`count`, `item_ids`)을 돌려주고, 다른 입력이면 `PT409 CONFLICT`다. 영수증 저장이 실패하면 물건도 남지 않는다.
- 상자를 옮기면 담긴 물건의 경로가 함께 바뀐다(TC-007, 장소 계층 그대로).

앱: `BoxBatchForm`(`/items/batch?location=`)이다. 대상 상자는 상자만 고를 수 있는 장소 선택이나 새 상자 만들기(유형 상자 미리 선택)로 정한다. 이름 목록 → 목록 분석 → 미리보기(행 수정·빼기, 같은 이름 안내) → 공통 분류 → `N개 한꺼번에 저장` 순서다. 저장하면 상자 상세(LOC-003)로 이동한다. 같은 목록의 재시도는 같은 요청 UUID를 쓴다. 상자가 삭제됐거나 상자가 아니면 상자 선택을 비우고 다시 고르게 한다. 진입은 물건 탭의 `상자에 한꺼번에 등록`과 상자 상세의 `이 상자에 한꺼번에 등록`이다. 상자 사진(ITM004_BoxPhoto)은 저장 후 상자 상세의 사진 영역에서 추가한다.

## 내가 쓰는 중 (S23-I, `20261224000400_item_holds.sql`)

물건을 제자리에서 가져가 쓰는 사람을 표시한다. 가족은 찾아다니는 대신 누가 언제부터 쓰는지 본다. 물건 자체(위치, 마지막 확인, 버전)는 바꾸지 않는다. 규칙은 제안값이다([결정 기록](DECISIONS.md) S23-I). 2026-12-28에 서버에 적용했다([배포 절차](RELEASE.md) 2절 기록).

- 표 `zipmori_private.item_holds(household_id, item_id, holder_id, held_at)`. 기본 키가 `item_id`라 한 물건은 한 번에 한 사람이 쓴다. 외래 키는 셋이다: 가구(지우면 함께 지움), `(household_id, item_id)` → `items`(지우면 함께 지움), `(household_id, holder_id)` → `household_memberships`(같은 가구의 구성원만). 인덱스는 `(household_id, held_at desc)`와 `(household_id, holder_id)`다. RLS를 켜고 정책을 두지 않으며 `anon`·`authenticated`·`service_role`의 권한을 모두 회수했다. 읽기와 쓰기는 아래 함수로만 한다.
- `hold_item(request, household, item, expected_holder)`(DEFINER): 내가 쓴다고 표시한다. `expected_holder`는 화면에서 본 쓰는 사람이고, 아무도 없었으면 null이다. 순서는 입력 검증(가구나 물건이 null이거나 본 사람이 나 자신이면 `22023 VALIDATION_ERROR`) → 가구 잠금(구성원이 아니면 `42501 FORBIDDEN`) → 영수증 재시도 → 지워지지 않은 그 가구의 물건인지(`PT404 NOT_FOUND`) → 지금 쓰는 사람이 본 사람과 같은지(`PT409 HOLDER_CHANGED`) → 아무도 안 쓰던 물건이면 가구의 표시가 100개 미만인지(`PT409 HOLDS_FULL`) → 표시를 넣거나, 쓰는 사람과 시각을 바꿈 → 영수증이다. 응답은 `{household_id, item_id, holder_id, held_at}`다. 넘겨받기는 표시 수를 늘리지 않아 한도에 걸리지 않는다.
- `release_item(request, household, item, expected_holder)`(DEFINER): 제자리에 뒀다고 표시를 지운다. 가족 누구나 부르고 본 사람의 표시만 지운다. 그사이 다른 사람이 넘겨받았거나 이미 지워졌으면 `PT409 HOLDER_CHANGED`다. 셋 중 하나라도 null이면 `22023`, 지워진 물건은 `PT404 NOT_FOUND`다. 응답은 `{household_id, item_id, holder_id: null}`이다.
- `list_item_holds(household, item)`(DEFINER, STABLE): 가구의 표시를 최근 것부터 `(item_id, item_name, holder_id, held_at)`로 돌려준다. `item`을 주면 그 물건 것만이다. 구성원이 아니면 `42501 NOT_MEMBER`다.
- 트리거 둘: 물건을 지우면(`items.deleted_at`이 채워지면) 그 물건의 표시를, 구성원이 나가면(`household_memberships.removed_at`이 채워지면) 그 가구에서 그 사람의 표시를 지운다. 탈퇴 요청은 나가기를 거치므로 계정이 지워지기 전에 표시가 먼저 사라진다. 다시 들어와도 되살리지 않는다. 물건 삭제·구성원 제거 명령(S07·S04)은 고치지 않았다.
- 같은 요청 UUID·같은 입력은 첫 영수증을 돌려주고, 다른 입력이면 `PT409 CONFLICT`다. 영수증의 응답에는 요청한 사람 자신의 ID만 들어간다.
- 하트·알림·활동 기록은 없다. 물건을 옮기거나 '이 위치에 있어요'로 확인해도 표시는 그대로이고, 표시를 지워도 위치 확인으로 기록하지 않는다.

앱: `holds.ts`(읽기·명령·문장), `useHolds.ts`(`useItemHold`는 한 물건, `useItemHolds`는 가구 전체와 물건별 문장), `ItemHoldCard`(ITM-003의 '지금 쓰는 사람' 카드), `ItemsInUse`(물건 탭의 '쓰는 중인 물건 N개' 카드. 3개까지 보이고 '모두 보기 (N개)'로 펼친다), `ItemList`의 줄 앞머리 표시, `LocationItems`의 칩(그림이 🙋로 바뀌고 이름 뒤에 '· 하준 쓰는 중'. 긴 이름이 잘려도 이 말은 남는다)이다. 표시는 곁들이는 정보라, 읽는 동안과 읽지 못할 때(39번이 없는 서버 포함)에는 카드와 표시를 보이지 않고 오류도 띄우지 않는다. 물건 화면의 나머지는 그대로 쓴다. 명령이 거절되면 쓰는 사람이 바뀐 경우에는 안내와 함께 다시 읽고, 물건이 지워진 경우에는 상세를 다시 읽어 '물건을 찾을 수 없어요'로 넘어간다. 통합 검색 결과에는 표시가 없다.

## 검증과 서버 적용 전 조건

로컬: `scripts/item-db.test.mjs`·`scripts/photo-db.test.mjs`·`scripts/batch-db.test.mjs`(PGlite)와 `src/features/items/__tests__/`·`src/features/photos/__tests__/`. 결과는 [상태 파일](../PROJECT_STATE.md)을 따른다. PGlite는 단일 세션이라 **별도 세션 동시 위치 수정 경쟁은 검증하지 않았다.** 같은 버전으로 이동한 두 번째 요청의 거절은 순차 실행으로만 확인했다.

서버 적용은 외부 반영이라 사용자 승인 후 진행한다. S06과 같이 실제 객체·이력을 먼저 대조한다. 적용 후 [읽기 전용 점검 SQL](../supabase/verification/s07_item_check.sql)이 `s07_catalog_ok=true`를 반환해야 한다. 기준은 함수 14/14, 장소 조회의 물건 수 열, 테이블 RLS·SELECT 전용·정책·제약, 이력 1건·로컬 MD5 `f7e46f76ed8000d5ddf754287683efbf`·28204바이트 일치다. 적용 전에는 연결된 실제 앱에서 물건 RPC가 없어 물건 탭이 오류를 표시한다. 장소 화면은 새 열 없이도 동작하지만 장소 물건 목록은 오류를 표시한다.

사진 마이그레이션은 물건 마이그레이션 다음에 적용한다(`items` 테이블과 트리거 대상이 필요). 적용 후 [사진 점검 SQL](../supabase/verification/s07c_photo_check.sql)이 `s07c_catalog_ok=true`를 반환해야 한다. 기준은 함수 9/9, 테이블·버킷·Storage 정책 3개·트리거 2개, 이력 1건·로컬 MD5 `009d48846af12792dc545fb2b372c084`·15133바이트 일치다. 실제 Storage API 업로드·서명 URL·실기기 선택기·두 계정 격리는 별도 확인이 필요하다. 적용 전에는 상세 화면의 사진 영역이 "서버에 이 기능이 아직 준비되지 않았어요" 안내와 다시 불러오기를 표시하고, 나머지 상세 기능은 그대로 쓸 수 있다.

일괄 등록 마이그레이션은 물건 마이그레이션 뒤에 적용한다. 적용 후 [일괄 등록 점검 SQL](../supabase/verification/s08_batch_check.sql)이 `s08_catalog_ok=true`(함수 DEFINER·`search_path`·authenticated 실행·anon/PUBLIC 불가, 이력 1건·로컬 MD5 `d311b83889a7236569a2d5704113f6ec`·3280바이트)를 반환해야 한다. 적용 전에는 일괄 저장이 서버 준비 안내로 실패하며 입력한 목록은 화면에 남는다.

'내가 쓰는 중' 마이그레이션(39번)은 38번 다음에 적용한다(순서는 [배포 절차](RELEASE.md) 2절, 지금 프로젝트는 2026-12-28 적용). 적용 후 [점검 SQL](../supabase/verification/s23i_item_holds_check.sql)이 `s23i_catalog_ok=true`를 반환해야 한다. 기준은 표(RLS, 정책 없음, 권한 없음, 열 넷, 제약 넷과 그 정의, 인덱스 둘, 트리거 둘의 정의), 함수 다섯(DEFINER·`search_path`·인자·반환, 앱이 부르는 셋은 authenticated만 실행, 트리거 함수 둘은 아무도 실행 불가), 본문의 규칙 표지, 이력 1건·로컬 MD5 `b762c8d37943f52e86d2619832c306a3`·7840바이트 일치다. 로컬 검증은 `scripts/item-hold-db.test.mjs`(PGlite) 7개와 `src/features/items/__tests__/`의 `holds`·`ItemHolds`·`item-hold-routes`다. PGlite는 단일 세션이라 **두 사람이 동시에 같은 물건을 가져가는 경쟁은 순차 실행으로만 확인했다**(가구 잠금이 명령을 줄 세운다). 적용 전에는 새 앱이 표시를 읽지 못해 카드와 표시를 숨기고, 물건 화면의 다른 기능은 그대로다.
