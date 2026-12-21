# 계정과 가구 데이터 계약

S03의 기준은 `supabase/migrations/20261119000100_household_foundation.sql`이다. Auth 사용자 생성 시 본인만 조회할 수 있는 프로필이 생긴다. 활성 멤버십이 있는 가구의 가구 정보·활성 멤버·기본 활동만 조회할 수 있다. 역할·가구·멤버십 직접 쓰기는 차단한다. 프로필의 표시 이름만 본인이 수정할 수 있다. 멤버 목록용 표시 이름의 공개 범위는 S05에서 별도로 설계한다.

| RPC | 입력 | 성공 결과 |
| --- | --- | --- |
| `create_household` | `p_request_id`, `p_name` | `household_id`, `version` |
| `issue_household_invite` | `p_request_id`, `p_household_id`, `p_token` | `household_id`, `invite_id`, `expires_at` |
| `issue_household_invite_with_code` | `p_request_id`, `p_household_id`, `p_token`, `p_code` | `household_id`, `invite_id`, `expires_at` |
| `issue_household_child_invite` | `p_request_id`, `p_household_id`, `p_token`, `p_code`, `p_consent_version` | `household_id`, `invite_id`, `expires_at` (S18-L 아이 초대) |
| `join_household` | `p_request_id`, `p_token` | `household_id`, `role` |
| `join_household_code` | `p_request_id`, `p_code` | `household_id`, `role` 또는 아래 오류 결과값 |
| `rename_household` | `p_request_id`, `p_household_id`, `p_name` | `household_id`, `name`, `version` |
| `revoke_household_invite` | `p_request_id`, `p_household_id`, `p_invite_id` | `household_id`, `invite_id`, `revoked` |
| `remove_household_member` | `p_request_id`, `p_household_id`, `p_user_id` | `household_id`, `user_id`, `removed` |
| `transfer_household_admin` | `p_request_id`, `p_household_id`, `p_user_id`, `p_expected_version` | `household_id`, `previous_admin_id`, `admin_id`, `version` |

모든 명령은 로그인한 사용자의 `auth.uid()`를 사용한다. 가구 이름은 양끝 공백을 제거한 1~50자다. 생성은 가구·관리자 멤버십·활동·outbox를 함께 저장한다. 참여는 신규 멤버십과 초대 소비·활동·outbox를 함께 저장한다. 이미 활성 멤버이면 기존 역할을 반환하고 미사용 초대를 유지한다.

초대는 가구 관리자만 발급할 수 있고 72시간 동안 한 명이 사용할 수 있다. 새 발급이 이전 미사용 초대를 폐기한다. S05-F 앱의 발급 흐름은 Expo Crypto의 `getRandomBytesAsync(40)` 중 앞 32바이트를 소문자 16진수 64자로, 나머지 8바이트를 균등한 32기호 코드 8자리로 인코딩한다. 동기 `getRandomBytes`의 개발용 난수 대체 경로는 사용하지 않는다. 요청 UUID도 Expo Crypto의 `randomUUID()`를 사용한다. 토큰·코드는 별도 해시만 DB에 저장되며 앱은 원문을 화면 메모리에서만 유지한다. 자격증명과 요청 본문은 로그·분석에 남기지 않는다. 링크 진입은 아래 S05-D, 수동 코드·시도 제한·정원은 S05-F를 따른다.

네트워크 재시도는 같은 요청 UUID와 같은 입력을 보낸다. 성공 응답을 재사용해 이력·멤버십 중복을 막으며, 같은 키에 다른 입력을 보내면 충돌한다. 응답 재사용 시에도 활성 멤버십을 확인한다. 초대 발급 응답은 발급 당시 메타데이터이므로 발급 후 취소·재발급된 초대의 현재 상태는 S05 조회 계약에서 확인한다. 차후 역할 변경·제거 RPC도 초대 명령처럼 가구 행에 잠금을 걸어 상태 변경 순서를 보장한다.

| DB 오류 코드 | 앱에서 처리할 의미 |
| --- | --- |
| `28000` | 로그인 필요. 익명 역할의 RPC 호출은 실행 권한 단계에서 거절될 수 있다 |
| `22023` | 필수 값 또는 형식 오류 |
| `42501` | 실행 권한 없음 |
| `PT403` | 만 14세 미만 보호자 동의 규칙(S18-L). 이유는 링크 참여·생성·아이 초대 발급에서는 메시지, 코드 참여에서는 결과값 `reason`: `GUARDIAN_CONSENT_REQUIRED`·`CHILD_INVITE`·`AGE_GROUP_REQUIRED`·`GUARDIAN_AGE_REQUIRED`. 초대는 소비하지 않는다 |
| `PT404` | 초대가 유효하지 않거나 접근할 수 없는 가구·이전 대상. 만료·사용·취소의 세부 정보는 반환하지 않는다 |
| `PT409` | 요청 UUID에 다른 입력 사용, 초대 토큰 충돌 또는 가구 버전 변경. 최신 정보로 다시 선택한다 |
| `PT422` | 활성 구성원 정원 초과. 초대는 소비하지 않으며 관리자가 구성원을 확인한다 |
| `PT429` | 코드 참여 시도 제한. `retry_after_seconds` 후 같은 입력·UUID로 재시도 가능 |

`household-photos`는 가구 대표 사진용 비공개 버킷이다. `<가구 UUID>/<고유 파일명>.png` 형식을 사용하며 JPEG·PNG·WebP를 받으며, 원본 명세(COM002_GroupImage)에 맞춰 S19-E에서 최대 10MB로 올렸다(S03은 5 MiB). 활성 멤버가 읽고 관리자만 업로드·삭제한다. 교체에는 새 객체명을 쓴다. 개별 물건·프로필·민감 자료 사진은 해당 기능에서 별도 권한을 정한다.

## 관리자 이전 (S05-C)

추가 마이그레이션은 [관리 명령](../supabase/migrations/20261119000200_household_management.sql), [관리자 이전](../supabase/migrations/20261119000300_household_admin_transfer.sql) 순서로 적용한다. 로컬 검사는 모든 파일을 순서대로 빈 DB에 적용한다. 운영 적용은 별도로 확인한다.

관리자는 같은 가구의 활성 일반 구성원 한 명에게 자신의 관리자 역할을 이전한다. 자기 자신·제거된 구성원·타 가구 사용자·이미 관리자인 대상은 거절한다. 가구 행 잠금 아래 대상 승격과 본인 강등, 가구 버전 증가, 본인 발급 미사용 초대 취소, `ADMIN_TRANSFERRED` 활동과 outbox, 요청 영수증을 한 트랜잭션으로 저장한다. 실패하면 전부 롤백한다. 다른 관리자가 있으면 그 역할은 변경하지 않는다. 관리자 제거·자기 제거를 허용하는 명령은 추가하지 않는다.

화면에서 읽은 `households.version`을 `p_expected_version`으로 보낸다. 이전 또는 이름 변경 이후 오래된 화면의 새 이전 요청은 `PT409`로 거절한다. 버전은 모든 멤버 변경 카운터가 아니며, 대상의 활성 상태·현재 역할은 항상 잠금 아래 별도로 검사한다. 기존 초대·제거·이름 변경 명령과 같은 가구 잠금을 사용한다. 별도 DB 세션 경쟁 검증은 아직 필요하다.

확인 화면을 열 때 요청 UUID·대상·버전을 고정한다. 응답 유실 시 같은 입력과 UUID로 재시도한다. 성공 후 일반 구성원이 된 요청자도 활성 멤버이면 같은 영수증을 받을 수 있지만 역할은 다시 쓰지 않는다. 다시 관리자가 된 뒤 늦게 재시도해도 과거 영수증만 반환한다. 제거된 요청자는 재사용할 수 없다. 영수증은 과거 처리 결과이므로 앱은 성공 후 현재 구성원·역할을 다시 조회하고, 조회가 끝나기 전에는 관리자 조작을 비활성화한다. 권한·버전·대상 오류는 닫기와 새로고침 후 다시 선택하게 한다.

기존 관리자는 성공 직후 초대·이름 변경·제거·대표 사진 쓰기 권한을 잃으며 공유 데이터 조회는 유지한다. 새 관리자는 해당 관리 권한을 얻는다. 마지막 관리자 탈퇴·계정 삭제는 D-08 및 S18의 별도 범위다.

## 초대 링크와 참여 진입 (S05-D)

- 링크 형식은 `zipmori:///invite?token=<64자리 소문자 16진수>`다. [기존 앱 설정](../app.json)의 `zipmori` scheme을 재사용하며, 공유용 웹 도메인·Universal Links·미설치 기기 안내 페이지는 추가하지 않았다. 앱이 설치되고 scheme이 등록된 development/release build에서 열어야 한다. Expo Go의 프로젝트 주소와 다르다.
- 발급한 초대의 복사·공유는 [InviteShareActions](../src/features/household/InviteShareActions.tsx)에서 처리한다. Clipboard의 실패와 OS 공유 취소를 성공으로 표시하지 않는다. 만료 시점부터 내보내기를 막고, 로컬 취소·가구 전환·관리자 이전 후에는 해당 액션을 제거한다. 서버에서 변경된 현재 유효성은 최종 참여 RPC가 판단한다.
- [초대 경로](../app/invite.tsx)는 토큰 형식을 검증하고 라우터 매개변수에서 제거한 뒤 해당 화면 메모리에서만 유지한다. 로그인 전에도 기존 이메일 인증 화면을 이용할 수 있다. 화면을 닫거나 앱을 종료한 뒤에는 원래 링크를 다시 열어야 한다. URL·클립보드·OS 공유 대상에는 사용자가 전달한 링크가 남을 수 있으며, 앱은 이를 저장소·로그·분석으로 복제하지 않는다.
- 로그인한 사용자가 명시적으로 참여를 확인해야 `join_household`를 호출한다. 중복 탭을 막고 응답 유실 시 같은 토큰·요청 UUID를 재사용한다. 초대나 계정이 바뀌면 확인을 다시 받으며 이전 응답은 무시한다. 성공 후 서버 목록에서 참여한 가구를 선택한다. 링크만으로 가구 이름·구성원 정보를 미리 조회하지 않는다.
- 가족 화면에도 같은 파서를 적용해 앱 링크 또는 기존 64자리 토큰을 붙여 넣을 수 있다. S05-F부터는 8자리 수동 코드도 별도 RPC로 검증한다. 다른 scheme·경로·임의 웹 URL·중복 토큰·추가 리다이렉트가 붙은 입력은 거절한다. 링크의 `token` 매개변수에는 짧은 코드를 허용하지 않는다.
- S05-D 자체에는 추가 DB 마이그레이션이 없다. S05-F는 아래 마이그레이션으로 공통 소비·정원 검사를 추가한다. 만료·소비·취소·중복 가입·재실행 영수증과 RLS는 유지한다. 실제 서비스 검증 전에 관리·이전·안전성 마이그레이션의 적용 여부를 확인한다.

## 수동 코드·서버 시도 제한·정원 (S05-F)

[초대 안전성 마이그레이션](../supabase/migrations/20261119000400_household_invite_safety.sql)을 관리·이전 마이그레이션 다음에 적용한다. 앱은 신규 `issue_household_invite_with_code`를 사용하므로 서버에 적용되기 전에는 새 발급을 사용할 수 없다. 기존 링크 전용 초대와 기존 RPC는 계속 사용할 수 있으며 코드가 필요한 경우 새 초대를 발급한다.

코드는 `23456789ABCDEFGHJKLMNPQRSTUVWXYZ`에서 뽑은 8자리이며 `ABCD2345` 또는 `ABCD-2345` 형식으로 입력한다. 대소문자를 구분하지 않는다. `0`, `1`, `I`, `O`는 사용하지 않는다. 화면은 가운데 하이픈으로 구분해 표시하고 복사 시 8자리 원문을 전달한다. 링크 토큰은 화면에 표시하지 않는다. 코드도 만료부터 숨기고 복사를 차단한다. 취소·가구/계정 전환·관리자 이전 후 해당 화면의 자격증명을 폐기한다. 코드 해시는 별도 도메인 접두어를 포함한 SHA-256이며, 해시 유일성은 과거 코드가 새 초대를 가리키는 것을 막는다. 충돌한 발급은 이전 초대 취소도 롤백한다.

비공개 `invite_policy`의 임시 운영 기본값은 다음과 같다. 앱에는 별도 한도 상수를 복제하지 않는다.

| 항목 | 기본값 | 집계 기준 |
| --- | --- | --- |
| `max_members` | 20명 | 관리자 포함, `removed_at is null`인 구성원 |
| `code_attempt_limit` | 5회 | 인증 계정별 모든 새 코드 참여 시도, 잘못된 형식/실패 포함 |
| `code_window_seconds` | 900초 | 첫 시도부터 고정 창. 경과 시간이 900초 이상이면 새 창 |

발급·링크 참여·코드 참여는 기존 관리 명령과 같은 가구 행 잠금을 사용한다. 발급 시 빈자리가 있어도 참여 시 다시 센다. 정원 초과 시 멤버십·초대 소비·활동·outbox·성공 영수증은 생기지 않는다. 기존 활성 구성원은 정원을 소비하지 않고 기존 역할을 받으며, 유효한 미사용 초대도 유지한다. 이는 유료 제한이 아니다.

`join_household_code`의 **예상 실패는 HTTP 200의 JSON 결과값**이다. 예: `{ "error_code": "PT404" }`, `{ "error_code": "PT429", "retry_after_seconds": 900 }`. 잘못된 형식은 `22023`, 만료/사용/취소/찾을 수 없음은 동일한 `PT404`, 정원은 `PT422`, 영수증 입력 충돌은 `PT409`다. 이 결과값을 DB 예외로 바꾸면 실패 횟수가 롤백되므로 서버에서 다시 예외를 발생시키면 안 된다. [앱 API 어댑터](../src/features/household/household.ts)가 화면용 오류로 변환한다. 실제 통신 실패·익명 실행 권한 거절·예상하지 못한 DB 장애는 기존 오류 경로다. 성공 영수증은 입력과 현재 멤버십을 검사한 뒤 집계 없이 재사용한다. 영수증이 없는 실패를 같은 UUID로 다시 보내도 다시 집계하며 다른 코드/기기/UUID로 바꿔도 계정별 창을 공유한다.

로컬 검사에서는 모든 마이그레이션을 빈 PGlite에 적용해 코드/링크 교차 소비, 재발급·취소·만료·관리자 이전, 권한·해시 접근 차단, 실패 횟수 유지·제한·창 경계·성공 영수증 재시도, 활성 19→20→추가 거절·제거 후 참여, 충돌/outbox 실패의 원자성을 확인한다. PGlite는 별도 DB 세션의 경쟁과 실제 JWT/PostgREST를 증명하지 않는다.

서비스 재개 시에는 적용된 마이그레이션 버전을 먼저 확인하고, 실제 로그인 계정으로 코드 실패 5회→6번째 거절→창 경과 후 재시도를 확인한다. 여러 기기/UUID로 제한을 우회할 수 없는지, HTTP 200 오류 결과도 실제 DB에 집계되는지, 정원 마지막 자리의 링크/코드 동시 참여와 재발급/취소/제거/이전 경쟁에서 한 명만 추가되는지 확인한다. Supabase Auth 가입/로그인 제한과 여러 계정·IP에 걸친 악용 방어도 외부 공개 전에 검증한다. 원문 코드·토큰·JWT를 검사 보고서에 넣지 않는다. 실제 서비스·실기기 결과는 아직 미완료다.

실기기 재개 확인: 앱 종료 상태와 실행 상태에서 각각 링크를 열고, 로그아웃→로그인→참여 확인→가족 선택, 복사→다른 앱 붙여 넣기, OS 공유 완료/취소, 만료·재발급·취소·이미 소비한 링크를 확인한다. 초대 받은 사용자의 실제 JWT/PostgREST로 수행하며, 다른 계정·가구로 전환한 뒤 오래된 응답이 반영되지 않는지도 확인한다. 웹은 링크/토큰 붙여 넣기와 Clipboard 권한 거절을 확인한다. 이 체크리스트는 아직 실기기 통과 기록이 아니다.

## 가구 없는 세션과 선택 (S05-E)

[HouseholdProvider](../src/features/household/HouseholdProvider.tsx)가 인증 계정별로 서버 목록과 현재 선택을 관리한다. 로그인 후 가구가 0개이면 [가족 공간 시작](../app/households.tsx)에서 기존 가족 생성/초대 참여 폼을 제공한다. 1개이면 자동 선택하고, 여러 개이면 서버에서 재검증된 마지막 선택을 복원하거나 명시적인 선택을 받는다. 시작 화면의 '가족 공간으로 계속'을 누르면 선택한 가구의 홈으로 이동한다. 가족 탭에서도 공통 선택을 바꿀 수 있으며 홈은 실제 선택한 가구명을 표시한다. 가구가 연결됐는데도 연결 전 안내를 표시하지 않는다.

인증 세션 복구와 목록 로딩을 기다리며, 오류는 빈 목록으로 바꾸지 않는다. 실패하면 재시도 화면을 표시하고 새로 생성하도록 유도하지 않는다. 탭 직접 URL도 인증/가구 확인을 거친다. 로그인 전에는 가구 API를 조회하지 않는다. `/start`는 탭 홈 `/`와 구별되는 로그인/진입 경로다. 초대 경로는 로그인과 참여 확인을 유지하고, 참여한 ID가 새 서버 목록에 있어야 가족 탭으로 이동한다. URL의 가구 ID를 권한이나 선택 근거로 사용하지 않는다.

[선택 저장소](../src/features/household/selectionStorage.ts)는 계정별 마지막 가구 ID만 네이티브 SecureStore/웹 localStorage에 저장한다. 이름·역할·구성원·초대는 저장하지 않는다. 저장 실패 시에도 서버 목록으로 선택할 수 있고, 읽은 ID가 현재 목록에 없으면 폐기한다. 앱 복귀와 수동 새로고침에서 다시 검증하며, 선택한 가구에서 제거되면 남은 목록에 따라 재선택하거나 시작 화면으로 이동한다. 계정 전환은 이전 가구·역할·폼 입력을 표시하지 않고, 이전 계정/이전 조회의 지연 응답을 무시한다. 앱 복귀 때 역할 조회도 다시 수행하며 그동안 관리 액션을 차단한다. 실제 데이터 권한은 계속 서버 RLS/RPC가 강제한다.

가족 생성·참여는 기존 RPC를 재사용한다. 생성 응답 유실은 같은 이름과 요청 UUID로 재시도한다. 성공 영수증만으로 현재 접근권한을 판단하지 않으며 새 목록으로 검증한다. 추가 스키마나 마이그레이션은 없다.

실제 환경 재개 확인: 가구 0개 계정 로그인→생성/초대 참여→선택→홈, 가구 여러 개 계정의 전환·앱 재시작 후 복원, 다른 계정 로그인, 서버에서 구성원 제거 후 앱 복귀, 네트워크 실패 후 재시도, 모바일 SecureStore/웹 저장소 차단 상태를 확인한다. 현재 자동 검사는 실제 라우터·공통 상태·UI를 실행하지만 Supabase/저장소 경계는 대체한다. 실제 JWT·OS 저장소/수명주기 검증을 완료한 기록이 아니다.

## 가족 공간 대표 사진 (S19-E)

[대표 사진 마이그레이션](../supabase/migrations/20261214000100_household_photo.sql)은 원본 COM002_GroupImage(선택, 10MB)를 구현한다. **2026-12-15 실제 서버에 적용했고 카탈로그 점검을 통과했다.**

| 항목 | 내용 |
| --- | --- |
| `households.photo_path` | 지금 대표 사진의 객체 이름. `<가구 UUID>/<1~64자 [A-Za-z0-9_-]>.<jpg·jpeg·png·webp>`이고 폴더가 그 가구여야 한다(표 제약) |
| 버킷 `household-photos` | 비공개, 10MB, JPEG·PNG·WebP. 읽기는 활성 구성원, 올리기·지우기는 관리자(S03 정책 그대로) |
| `set_household_photo(household, object_name 또는 null)` | 관리자가 가구 폴더에 올린 뒤 부른다. 가구 행을 잠그고 관리자인지 본다. 아니면 `42501 FORBIDDEN`(구성원·외부인·닫힌 가구·이전 뒤 전 관리자). 이름 규칙이나 폴더가 틀리면 `22023 VALIDATION_ERROR`, 파일이 아직 없으면 `PT404 PHOTO_NOT_UPLOADED`. null이면 사진을 지운다. 이전 사진 이름(같은 사진이면 null)을 돌려주고 앱이 그 파일을 지운다 |

- 마지막 저장이 이긴다. 사진은 가구 버전을 올리지 않는다. 그래서 확인 중인 이름 변경·관리자 이전이 사진 때문에 `PT409`가 되지 않는다.
- 앱은 `listHouseholds`의 `photo_path`로 사진을 보이고(1시간 서명 링크), 없거나 못 읽으면 가족 공간 이름 첫 글자를 보인다.
- 생성 폼에서 고른 사진은 형식·크기만 먼저 보고, 가족 공간을 만든 뒤 올린다. 사진이 실패해도 가족 공간은 만들어지고, 이유와 다시 올릴 곳을 안내한다.
- 사진 올리기·교체·이전 파일 정리는 프로필 사진(S18)과 같은 공통 함수(`src/features/photos/singlePhoto.ts`)를 쓴다. 서버가 거절한 새 파일은 지우고, 응답을 받지 못한 파일은 이미 지금 사진일 수 있어 남긴다.
- 올렸지만 쓰지 않은 파일은 활성 구성원이 읽을 수 있다(가구 공유 자료). 닫힌 가구의 파일 정리는 계정 삭제·보존(D-08)과 함께 정한다.

## 만 14세 미만 보호자 동의 (S18-L)

[31번 마이그레이션](../supabase/migrations/20261221000100_guardian_consent.sql)은 방식 A(가구 안 보호자 승인, 2026-12-21 사용자 확정)의 서버 규칙이다. 결정과 임시 가정은 [결정 기록](DECISIONS.md) S18-L 절에 있다. 미동의 계정 정리는 [32번](../supabase/migrations/20261221000200_unconsented_child_cleanup.sql)이다(S18-L-C). **2026-12-21 실제 서버에 둘 다 적용했다**([적용 기록](RELEASE.md), 점검 28/28).

| 항목 | 내용 |
| --- | --- |
| `profiles.age_group`·`age_group_set_at` | `UNDER_14`·`AT_LEAST_14`와 답한 시각. 둘 다 있거나 둘 다 없다(표 제약). 31번 전 계정은 null |
| `profiles.guardian_consented_at` | 보호자의 동의가 닿은 시각(보호자가 동의한 시각). `UNDER_14`일 때만 있다 |
| `household_invites.guardian_consent_version`·`guardian_consented_at` | 아이 초대 표시: 보호자가 동의한 문구의 판과 시각. 둘 다 있거나 둘 다 없다 |
| `zipmori_private.guardian_consents` | 아이에게 닿은 동의마다 한 줄: 아이, 보호자, 초대, 판, 동의 시각, 쓴 시각. 행 보안 켬, 정책 없음, 어떤 역할도 직접 읽고 쓰지 못한다. 아이 계정이 지워지면 함께 지워지고, 보호자 계정이 지워지면 보호자 칸이, 초대가 지워지면 초대 칸이 비워진다 |
| `get_my_age_group()` | 내 `{age_group, guardian_consented_at, delete_after}`. `delete_after`는 동의 전 `UNDER_14`의 정리 기한(답한 시각 + 7일, 32번)이고, 그 밖에는 null이다. 로그인 없으면 `42501` |
| `set_my_age_group(age_group)` | `UNDER_14`·`AT_LEAST_14`만(아니면 `22023`). 처음 한 번 저장한다. 같은 값은 다시 받아들이고(첫 시각 유지), 다른 값은 `PT409 AGE_GROUP_FIXED` |
| `issue_household_child_invite(...)` | 판이 서버 값(`2026-12-21`)과 다르면 `22023 CONSENT_OUTDATED`, 부른 사람이 `AT_LEAST_14`가 아니면 `PT403 GUARDIAN_AGE_REQUIRED`. 나머지는 `issue_household_invite_with_code`와 같다(관리자만, 정원, 이전 열린 초대 폐기, 같은 요청의 재사용) |

- **참여 순서**(`join_household`·`join_household_code`): 초대 유효성(`PT404`) → 나이·동의(`PT403`) → 정원(`PT422`). 아이 초대는 `UNDER_14`만 쓴다(아니면 `CHILD_INVITE`, 답 전이면 `AGE_GROUP_REQUIRED`). 보통 초대는 동의 전인 `UNDER_14`에게 `GUARDIAN_CONSENT_REQUIRED`다. 답이 없는 계정은 예전과 같다.
- 링크 경로는 `PT403` 예외의 메시지에 이유를 담는다. 코드 경로는 결과값 `{ "error_code": "PT403", "reason": … }`이고 시도 횟수를 센다.
- 아이 초대를 쓰면 구성원 추가·초대 소비·`MEMBER_JOINED`와 함께 동의 기록을 남기고 프로필에 동의 시각을 적는다(이미 있으면 첫 시각 유지).
- 이미 구성원인 동의 전 아이(31번 전 구성원)가 그 가족 공간의 아이 초대를 쓰면 초대를 소비하고 동의를 기록한다. 역할과 참여 활동은 그대로다. 동의된 구성원이 같은 가족 공간의 아이 초대를 쓰면 소비하지 않는다(형제의 초대를 남김).
- 가족 공간 생성은 같은 요청의 재사용을 먼저 보고, 그 뒤 동의 전 `UNDER_14`를 `PT403 GUARDIAN_CONSENT_REQUIRED`로 거절한다.
- **동시성**: 참여는 가구 행을 잠근 뒤 프로필 행을 잠근다. `set_my_age_group`도 프로필 행을 잠가, 초대를 쓰는 동안 답이 바뀌지 않는다. 같은 아이 초대는 가구 잠금으로 한 명만 쓴다(기존 초대 규칙).
- **검증**: `scripts/guardian-consent-db.test.mjs`(PGlite)와 점검 SQL [S18-L 점검](../supabase/verification/s18l_guardian_consent_check.sql). 실제 JWT·PostgREST에서 `PT403`이 오는 모습, 별도 세션의 동시 사용은 미검증이다.
- **앱 연결(S18-L-B)**: `src/features/guardian/`. `getMyAgeGroup`(31번 없는 서버의 `PGRST202`는 null: 나이 확인을 하지 않음), `setMyAgeGroup`, `issueChildInvite`(보통 초대와 같은 난수 토큰·코드, 판 `guardianConsentVersion`). 코드 참여의 결과값 `reason`은 `joinHousehold`가 오류의 `message`로 옮겨, 링크 경로와 같은 문구(`guardianRefusalMessage`)를 쓴다. 화면은 `AgeGate`(나이 확인·보호자 동의 대기)와 가족 탭의 `ChildInviteConsent`다.
- **미동의 계정 정리(S18-L-C, 32번)**: 답한 뒤 7일(`zipmori_private.guardian_consent_wait()`)이 지나도록 동의가 없는 `UNDER_14` 계정이 대상이다. `account-purge`가 처음 부르는 `due_account_deletions`가 `schedule_unconsented_deletions`로 이 계정들을 탈퇴 정리에 넘긴다. 대기 행이 없으면 요청 시각을 기한, 정리 시각을 지금으로 쓰고, 탈퇴를 기다리던 행이면 정리 시각을 지금으로 당긴다. 계정마다 탈퇴 단계 잠금과 프로필 행 잠금을 잡고 다시 확인한다. 지우는 범위는 [탈퇴 계약](ACCOUNT_DELETION.md#미동의-만-14세-미만-계정-정리-s18-l-c)과 같다. 검증은 `scripts/unconsented-cleanup-db.test.mjs`와 [S18-L-C 점검](../supabase/verification/s18lc_unconsented_cleanup_check.sql)이다.

## 검증 및 다음 단계

`npm.cmd run test:db`는 빈 PGlite 데이터베이스마다 실제 마이그레이션과 합성 사용자를 넣고 PostgreSQL 권한·트랜잭션을 검증한다. `npm.cmd run check`에도 포함된다. Auth와 Storage 테이블의 최소 인터페이스는 테스트용으로 구성했다. Supabase 서비스가 연결되면 실제 JWT·PostgREST RPC와 Storage 업로드·다운로드, 별도 세션에서 동시 초대 소비를 확인한다. 테스트 픽스처에는 실제 사용자 데이터가 없으며 프로젝트 시드는 기본 비활성화다.

S04-A의 이메일 세션과 S05-A/B/C의 가족 목록·관리 명령·관리자 이전, S05-D의 초대 복사/공유·참여 진입, S05-E의 가구 없는 세션·공통 가구 선택, S05-F의 짧은 코드·계정별 서버 시도 제한·정원 경계는 로컬 구현·검증을 마쳤다. 실제 JWT·복구 링크·운영 Supabase 마이그레이션 적용은 별도다. 부모 S04·S05는 미완료다.

2026-11-20 S05-G-A에서 미적용 상태를 확인한 뒤, S05-G-B에서 사용자 확인을 받고 관리·이전·안전성 세 마이그레이션을 서버에 적용했다. RPC 9개·관련 테이블 9개·코드 해시·정책·권한 재조회 결과 `catalog_prerequisites_met=true`다. 세 적용 이력을 저장했으며 기반 SQL은 재실행하지 않았다. 기반의 과거 수동 적용 이력은 별도 대조/복구가 남아 있어 자동 `db push`를 실행하지 않는다. 이메일 가입은 켜져 있고 이메일 확인이 필요하지만 인증 사용자는 0명이다. [실행 결과와 재개 순서](S05_SERVICE_VERIFICATION.md)를 따른다. [읽기 전용 점검 SQL](../supabase/verification/s05_service_preflight.sql)은 재사용할 수 있다. 비밀번호 복구는 메일 요청 이후의 앱 콜백·새 비밀번호 저장 구현도 남아 있다.
