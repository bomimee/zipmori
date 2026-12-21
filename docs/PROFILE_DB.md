# 프로필·프로필 사진·가족 공간 나가기 계약 (S18)

기준: `supabase/migrations/20261211001500_profiles.sql`(S18-A). 화면 SET-001·SET-003과 FAM-002의 나가기·내 계정이 대상이다. 정책은 [DECISIONS.md](DECISIONS.md)의 D-08과 S18 개발 기준을 따른다. **2026-12-15 실제 Supabase 서버에 적용했고 카탈로그 점검을 통과했다. 실제 JWT·별도 세션 서비스 검증은 남아 있다.** S05 가구 테이블·구성원 제거 트리거, S16 알림 예약(구성원 제거 시 대기 푸시 취소), S07-C 사진 저장소 방식을 그대로 쓰므로 S17 마이그레이션 뒤에 적용한다.

계정 삭제(탈퇴)는 이 마이그레이션에 없다. D-08 확정(2026-12-14) 뒤 S18-D 마이그레이션 `20261214000200_account_deletion.sql`이 30일 유예 후 삭제로 추가했다([탈퇴](ACCOUNT_DELETION.md)).

## 원칙

- 닉네임과 프로필 사진은 계정 하나에 하나이고 내가 속한 모든 가족 공간에 같게 보인다(MVP 정책, SET-001).
- `profiles`는 본인 행 읽기만 직접 할 수 있다. 쓰기는 모두 검사하는 명령(`update_my_profile`·`set_profile_photo`)으로만 한다. 이전의 열 단위 `update (display_name)` 권한은 회수했다.
- 다른 구성원의 이름·사진은 `list_member_profiles`로 읽는다. 지금 그 가구의 활성 구성원만 나오고, 나간 사람은 빠진다(화면은 `구성원 앞 8자리`로 표시).
- 프로필 사진은 비공개 버킷에 두고, 앱은 1시간짜리 서명 링크로 연다. 함께 가구에 있는 사람은 **지금 프로필 사진**만 읽고, 바꾸기 전 사진·올렸지만 쓰지 않은 파일은 본인만 본다.
- 가족 공간 나가기는 S05 구성원 제거와 같은 정리(접근 즉시 종료, 열린 담당 해제, 대기 푸시 취소, 그 가구의 최근 검색어 삭제)를 거친다. 끝낸 기록은 남는다.

## 테이블 변경

| 대상 | 변경 |
| --- | --- |
| `profiles.display_name` | 1~30자, 앞뒤 공백 없이 저장(`btrim` 일치 검사). 기존 이름은 앞뒤 공백을 지우고 30자로 자른다(이전 기준은 50자). 가입 때 이름(`raw_user_meta_data.display_name`)이 있으면 첫 닉네임이 된다. 이미 이름이 있는 계정은 바꾸지 않는다 |
| `profiles.avatar_path` | 지금 프로필 사진의 객체 이름. `<사용자 UUID>/<1~64자 [A-Za-z0-9_-]>.<jpg·jpeg·png·webp>`이고 폴더가 그 사용자여야 한다(표 제약) |
| `profiles.updated_at` | 닉네임·사진을 바꾼 시각 |
| `household_activity.kind` | `MEMBER_LEFT` 추가. S16 알림 예약은 참여·관리자 변경만 알리므로 나가기는 알림을 만들지 않는다 |
| 버킷 `profile-photos` | 비공개, 10MB, `image/jpeg`·`image/png`·`image/webp` |

저장소 정책(모두 authenticated):

| 정책 | 동작 |
| --- | --- |
| `read_profile_photo` | 내 폴더의 모든 파일, 또는 활성 가구를 함께 쓰는 사람의 **지금** `avatar_path` 파일 |
| `upload_profile_photo` | 내 폴더에 규칙에 맞는 이름으로만 올림(덮어쓰기 없음은 앱이 `upsert:false`로 보냄) |
| `remove_profile_photo` | 내 폴더의 파일만 지움 |

## 명령

모두 `SECURITY DEFINER`·`search_path=''`이고 authenticated만 실행한다(anon·PUBLIC·service_role 없음). 로그인하지 않으면 `42501 NOT_SIGNED_IN`.

| RPC | 동작 |
| --- | --- |
| `get_my_profile()` | SET-001. 내 닉네임(없으면 null)·사진 이름·가입·수정 시각. 이메일과 가입일 표시는 세션 정보를 쓴다 |
| `update_my_profile(display_name)` | SET001_BTN_Save. 앞뒤 공백을 지운 1~30자, 줄바꿈·탭 같은 제어 문자 없음. 아니면 `22023 VALIDATION_ERROR`. 저장한 프로필을 돌려준다. 마지막 저장이 이긴다 |
| `set_profile_photo(object_name 또는 null)` | SET001_BTN_EditPhoto. 앱이 내 폴더에 올린 뒤 부른다. 내 폴더가 아니거나 이름 규칙이 틀리면 `22023 VALIDATION_ERROR`, 그 파일이 아직 없으면 `PT404 PHOTO_NOT_UPLOADED`. null이면 사진을 지운다. 이전 사진 이름(같은 사진이면 null)을 돌려주고 앱이 그 파일을 지운다 |
| `list_member_profiles(household)` | 그 가구의 활성 구성원의 사용자 ID·닉네임·사진 이름, 참여 순서. 가구 없음 `22023`, 구성원이 아니면 `42501 NOT_MEMBER` |
| `leave_household(request_id, household)` | 가족 공간 나가기(D-08). 같은 요청 재시도는 나간 뒤에도 첫 영수증, 같은 요청 ID로 다른 가구는 `PT409 CONFLICT`. 가구 없음·요청 없음 `22023`, 닫힌 가구·구성원이 아님 `42501 NOT_MEMBER`, 다른 구성원이 있는 관리자 `22023 TRANSFER_ADMIN_FIRST`. 나가면 `MEMBER_LEFT` 활동을 남기고, 아무도 남지 않으면 가구를 닫는다(`deleted_at`, 버전+1). 반환 `{household_id, left: true, closed}` |

## 앱 연결 (S18-B)

- `src/features/profile/profile.ts`가 위 명령과 사진 올리기·서명 링크·이전 파일 정리를 감싼다. 사진은 S07-C와 같은 형식·크기 검사(`readCheckedPhoto`)를 먼저 한다. 서버가 거절한 사진은 올린 파일을 지우고, 응답을 받지 못한 경우는 이미 지금 사진일 수 있어 남긴다.
- `MemberNamesProvider`가 고른 가구의 닉네임을 읽어 모든 화면의 구성원 표시(`memberLabel`)에 쓴다. 닉네임을 저장하면 다시 읽는다. 못 읽으면 이전처럼 `구성원 앞 8자리`로 보인다. 나는 늘 `나`다.
- S19-B(QA-05): 같은 조회의 사진 이름으로 가족 탭 구성원 목록에 지금 프로필 사진을 보인다(1시간 서명 링크). 가구를 함께 쓰지 않게 되면 Storage 정책이 서명을 거절한다. S18-J부터는 아래 '가족에게 보일 모습'을 따른다(`MemberFace`, 사진이 없거나 못 읽으면 아바타).
- 계정 화면(`/settings`, `/settings/profile`, `/notifications/settings`)은 로그인만 있으면 열린다(가구가 없어도 됨).

## 검증 범위

`scripts/profile-db.test.mjs`(PGlite)와 점검 SQL [S18 점검](../supabase/verification/s18_profile_check.sql). 실제 Storage 업로드·서명 링크·실제 JWT·다른 세션의 동시 나가기는 미검증이다.

## 아바타 (S21-B)

- **저장**: `profiles.avatar_style`(jsonb, 비어 있으면 아직 안 고름). 닉네임처럼 한 사람에 하나이고 모든 가족 공간에 같게 보인다. 고르지 않은 사람은 앱이 사용자 ID로 정한 기본 모습을 그린다.
- **모양**: 정확히 다섯 부분이다. 머리 모양(`short`·`long`·`bun`·`spiky`·`bob`), 머리색(`black`·`brown`·`chestnut`·`ash`·`ginger`), 피부색(`fair`·`light`·`warm`·`tan`·`deep`), 옷 색(`terracotta`·`sage`·`mustard`·`sky`·`plum`), 소품(`none`·`ribbon`·`glasses`·`cap`·`flower`). 부분이 빠지거나 더 있거나, 목록에 없는 값이거나, 문자열이 아니면 받지 않는다. 열 제약(`profiles_avatar_style_check`)과 `zipmori_private.valid_avatar_style`이 지키고, 앱 목록은 `src/features/avatar/avatarOptions.ts`다. 두 목록이 같은지는 DB 테스트가 본다.

| 명령 | 내용 |
| --- | --- |
| `set_my_avatar(style 또는 null)` | 내 아바타를 저장한다. null(SQL·JSON 모두)은 기본 모습으로 되돌린다. 틀린 모양은 `22023 VALIDATION_ERROR`, 로그인 없으면 `42501`. `updated_at`을 바꾼다 |
| `list_member_avatars(household)` | 그 가구 활성 구성원의 사용자 ID·아바타(없으면 null), 참여 순서. 가구 없음 `22023`, 구성원이 아니면 `42501 NOT_MEMBER`. 나간 사람은 목록에서 빠지고 더는 읽지 못한다 |

- 내 아바타는 내 프로필 행(`read_own_profile` 정책)에서 바로 읽는다. 가구가 없어도 된다. 열에 직접 쓰는 권한은 없다.
- **앱**: `MemberNamesProvider`가 닉네임과 함께 아바타를 읽는다(`useAvatarOf`). 아바타를 못 읽어도(서버에 25번이 없을 때 등) 이름은 그대로 보이고, 얼굴은 기본 모습이 된다. 가족 탭 구성원 목록은 프로필 사진이 없으면 아바타를 보인다. 고르기 화면은 `/settings/avatar`(내 프로필 → 아바타 꾸미기)다. S21-F부터 할 일 목록·상세, 일정, 홈의 할 일·교체 줄도 담당자 옆에 아바타를 겹쳐 보인다(`AssigneeFaces`, 화면 읽기는 건너뜀). 새 조회는 없고 같은 `useAvatarOf`를 쓴다.
- **검증**: `scripts/member-avatar-db.test.mjs`(PGlite), 점검 SQL [S21-B 점검](../supabase/verification/s21b_member_avatar_check.sql). 2026-12-16 실제 서버에 25번을 적용했고 `s21b_catalog_ok=true`였다([배포 절차](RELEASE.md) 2절 적용 기록). 실제 JWT는 아직 확인하지 않았다.

## 가족에게 보일 모습 (S18-J)

- **저장**: `profiles.face`(`avatar`·`photo`, 처음 값 `avatar`, 비어 있을 수 없음). 표 제약(`profiles_face_check`)이 `photo`에는 사진(`avatar_path`)이 있어야 한다고 지킨다. 29번 전에 사진이 있던 사람은 `photo`로 시작한다.
- **바뀌는 때**: `set_profile_photo`가 새 사진이면 `photo`, null(지우기)이면 `avatar`로 바꾼다. 그 밖에는 아래 명령으로만 바꾼다.

| 명령 | 내용 |
| --- | --- |
| `set_my_face(face)` | `avatar` 또는 `photo`. 사진 없이 `photo`는 `22023 PHOTO_REQUIRED`, 다른 값·null은 `22023 VALIDATION_ERROR`, 로그인 없으면 `42501`. `updated_at`을 바꾸고 고른 값을 돌려준다 |

- **공개**: `list_member_profiles`는 `face = 'photo'`인 사람의 사진 이름만 준다(본인 행도 같다). Storage 읽기(`profile_photo_readable`)도 다른 사람에게는 그때만 허락한다. 본인은 늘 자기 사진을 읽고 `get_my_profile`로 사진 이름을 받는다.
- **내 선택 읽기**: 내 프로필 행(`read_own_profile` 정책)에서 `face`를 바로 읽는다(`getMyFace`). 29번이 없는 서버는 열이 없어(`42703`) 선택 카드를 숨긴다.
- **소셜 사진 가져오기**: 앱이 연결된 로그인의 `identity_data`(`avatar_url`·`picture`)에서 https 주소를 찾아(`socialPictures`) 내려받고, JPG·PNG·WEBP 10MB 검사(`readRemotePhoto`) 뒤 내 폴더에 올려 `set_profile_photo`로 지정한다(`importSocialPhoto`). 서버는 외부 주소를 받지 않는다.
- **앱**: `MemberNamesProvider`가 보이는 사진만 서명해(`usePhotoOf`) `MemberFace`가 사진 또는 아바타를 그린다. 가족 탭 목록(사진에 '이름 프로필 사진' 이름), 홈의 우리 가족, 담당자 얼굴(`AssigneeFaces`)이 같은 것을 쓴다. 사진을 못 불러오면 아바타로 바뀐다.
- **검증**: `scripts/profile-face-db.test.mjs`(PGlite)와 점검 SQL [S18-J 점검](../supabase/verification/s18j_profile_face_check.sql). 2026-12-18 실제 서버에 29번을 적용했고 `s18j_catalog_ok=true`였다([배포 절차](RELEASE.md) 2절 적용 기록). 실제 JWT는 아직 확인하지 않았다.

## 나이 답과 보호자 동의 (S18-L)

- `profiles.age_group`·`age_group_set_at`·`guardian_consented_at`(31번)은 본인만 읽는다(`read_own_profile`, `get_my_age_group`). 가족 목록(`list_member_profiles`)에는 없다. 쓰기는 `set_my_age_group`과 아이 초대 참여로만 한다.
- 동의 전 `UNDER_14`는 답한 뒤 7일이 지나면 탈퇴 정리로 지운다(32번, S18-L-C). 대상을 찾는 부분 색인은 `profiles_waiting_for_guardian(age_group_set_at)`이다.
- 규칙·명령·검증은 [가구 데이터 계약](HOUSEHOLD_DB.md#만-14세-미만-보호자-동의-s18-l)에 있다.

## 사진의 출처 (S18-K)

- **저장**: `profiles.photo_source`(`upload`·`google`·`kakao`·`naver`, 비어 있을 수 있음). 표 제약(`profiles_photo_source_check`)이 출처는 사진(`avatar_path`)이 있을 때만, 정해진 값만 지킨다. 사진이 있는데 출처가 없으면 출처를 모르는 사진이다(30번 전 사진).
- **바뀌는 때**: `set_profile_photo`는 새 사진이면 `upload`, null(지우기)이면 null을 적는다. 사진·`face` 규칙은 S18-J와 같다.

| 명령 | 내용 |
| --- | --- |
| `set_social_profile_photo(object_name, provider)` | 앱이 소셜 사진을 내 폴더에 복사한 뒤 부른다. `provider`는 `google`·`kakao`·`naver`(아니면 `22023 VALIDATION_ERROR`). 사진 검사는 `set_profile_photo`와 같다: 내 폴더가 아니거나 null이면 `22023 VALIDATION_ERROR`, 올라가지 않았으면 `PT404 PHOTO_NOT_UPLOADED`, 로그인 없으면 `42501`. 사진·출처를 바꾸고 `face`를 `photo`로 하며, 지울 이전 사진 이름을 돌려준다 |

- 내 출처는 내 프로필 행(`read_own_profile` 정책)에서 `face`와 함께 읽는다(`getMyLook`). 가족 목록(`list_member_profiles`)에는 출처가 없다.
- **앱**: 내 프로필의 '가족에게 보일 모습'이 '집모리 아바타', 연결된 로그인마다 'OO 프로필 사진', 올린 사진('내가 올린 사진') 또는 출처를 모르는 사진('지금 프로필 사진')을 고르게 한다. 소셜 사진은 고를 때 복사하고, 이미 그 복사본이 있으면 `set_my_face('photo')`만 부른다. 30번이 없는 서버(`PGRST202`)에서는 `set_profile_photo`로 저장한다. 카카오 사진 서버(`k.kakaocdn.net`)는 CORS 허용 헤더가 없어서, 웹은 카카오 썸네일 서버의 같은 사진(최대 640px)을 먼저 읽고 앱은 원본을 먼저 읽는다(`socialPictureSources`).
- **검증**: `scripts/profile-source-db.test.mjs`(PGlite)와 점검 SQL [S18-K 점검](../supabase/verification/s18k_photo_source_check.sql). 2026-12-18 실제 서버에 적용했다(`s18k_catalog_ok=true`, [배포 절차](RELEASE.md) 2절 적용 기록).
