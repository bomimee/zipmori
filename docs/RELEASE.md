# 집모리 배포·운영 인수인계 (S20-A 초안, S20-B 앱 설정)

베타·운영에 올릴 때 무엇을 어떤 순서로 하고 무엇으로 확인하는지 정리한 절차다. 실제 서버에는 2026-12-15에 마이그레이션 1~23(`20261119000100`~`20261215000100`)을, 2026-12-16에 24(`20261216000100`), 25~27(`20261216000200`~`20261216000400`), 28(`20261216000500`)을, 2026-12-18에 29(`20261218000100`)와 30(`20261218000200`)을, 2026-12-21에 31(`20261221000100`)과 32(`20261221000200`)를 함께, 2026-12-22에 33(`20261221000300`)을, 2026-12-28에 34~42(`20261223000100`~`20261224000700`)와 43(`20261228000100`)을, 2026-12-29에 44(`20261228000200`), 45(`20261228000300`), 46(`20261229000100`)을, 2026-12-30에 47(`20261229000200`), 48(`20261229000300`), 49(`20261230000100`), 50(`20261230000200`), 51(`20261230000300`), 52(`20261230000400`)를 적용했다(2절 적용 기록). Auth는 비밀번호 최소 길이만 10으로 바꿨다(2026-12-15, 4절). Edge Function 네 개도 배포했다(같은 날, 3절 배포 기록). 그중 `naver-oauth`를 뺀 세 함수는 비밀을 넣고 예약 실행을 걸었다(같은 날, 3절 예약 실행 기록). `notification-worker`는 2026-12-28, 2026-12-29, 2026-12-30에 다시 배포했다(3절 배포 기록). `receipt-reader`는 2026-12-30에 배포했다(3절 배포 기록). **`naver-oauth` 비밀, 그 밖의 Auth 설정, 앱 빌드는 아직 하지 않았다.** 아래의 서버 적용, 함수 배포, 비밀, 예약 실행, Auth 설정, 빌드, 스토어 제출은 모두 외부 반영이라 **건마다 사용자 승인 뒤에** 한다. 비밀값은 이 문서, 대화, 로그, 저장소에 남기지 않는다.

S20의 선행 조건은 아직 충족되지 않았다. S19는 실기기·서버 확인이 남아 있고([QA 보고서](QA_REPORT.md) 미검증), 외부 계정·자격 증명과 사용자 배포 지시도 없다. 그래서 이 문서는 로컬에서 준비할 수 있는 부분만 담는다. 빌드 후보 검증과 실제 배포 기록은 S20의 다음 단계에서 이 문서에 더한다.

## 1. 환경

| 환경 | Supabase | 앱 | 데이터 |
| --- | --- | --- | --- |
| 개발 | 지금 쓰는 프로젝트 하나(마이그레이션 1~43 적용, Free·뭄바이) | `npm.cmd start`, Expo Go·웹 | 테스트 계정만 |
| 베타 | 개발과 분리된 새 프로젝트(권장, **사용자 확인 필요**) | 내부 배포 빌드(EAS 등) | [QA seed](QA_SEED.md)와 베타 참여자 데이터 |
| 운영 | 베타와 분리된 새 프로젝트(**사용자 확인 필요**) | 스토어 빌드 | 실제 가족 데이터. seed 금지 |

- 앱이 읽는 값은 [`.env.example`](../.env.example)의 `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `EXPO_PUBLIC_TERMS_URL`, `EXPO_PUBLIC_PRIVACY_URL`, `EXPO_PUBLIC_AUTH_PROVIDERS`(S18-C, 켠 소셜 로그인)뿐이다. 모두 앱에 그대로 들어가는 공개 값이다. service_role 키, 비밀 키, 사용자 JWT는 앱 환경 변수에 두지 않는다.
- 환경마다 이 값을 따로 둔다. 빌드 도구의 환경별 변수(예: EAS 환경 변수)를 쓰고, `.env`는 개발 PC에만 둔다(저장소 제외).
- 서버 쪽 비밀(`NOTIFICATION_WORKER_SECRET`, `PHOTO_CLEANUP_SECRET`, `ACCOUNT_PURGE_SECRET`, `EXPO_ACCESS_TOKEN`, 네이버 로그인의 `NAVER_CLIENT_ID`·`NAVER_CLIENT_SECRET`·`NAVER_BRIDGE_KEY`, 영수증 읽기의 `ANTHROPIC_API_KEY`)은 환경마다 다른 값으로 Supabase 함수 비밀과 Vault에만 둔다.
### 환경별 앱 설정 (S20-B)

[`app.config.js`](../app.config.js)는 `app.json`을 기반으로 두고 환경마다 다른 값만 더한다. 빌드 프로필은 [`eas.json`](../eas.json)에 있다. 세 앱은 식별자가 달라 한 기기에 함께 설치할 수 있다.

| 환경 | `APP_VARIANT` | EAS 빌드 프로필·환경 | 앱 이름 | iOS bundle identifier·Android package |
| --- | --- | --- | --- | --- |
| 개발 | `development`(비우면 이것) | 없음(`npm.cmd start`) | 집모리 개발 | `ZIPMORI_APP_ID`가 있으면 `<ID>.dev`, 없으면 설정하지 않음 |
| 베타 | `preview` | `preview` | 집모리 베타 | `<ID>.beta`. 없으면 설정을 거절 |
| 운영 | `production` | `production` | 집모리 | `<ID>`. 없으면 설정을 거절 |

- **`ZIPMORI_APP_ID`**(예: `com.example.zipmori`)는 스토어에 올리면 바꿀 수 없어 **사용자 확인 필요**다.
  - 형식: 소문자·숫자로 된 두 마디 이상. 마디마다 글자로 시작하고 Java 예약어가 아니어야 한다. iOS와 Android 규칙을 함께 만족하는 형식이다.
  - 정해지면 `eas.json`의 두 프로필 `env`에 넣는다. 공개 값이다.
- **`EAS_PROJECT_ID`**: `eas init`으로 만든 EAS 프로젝트의 UUID다.
  - 앱의 `extra.eas.projectId`가 되어 푸시 토큰에 쓰인다. 없으면 앱은 푸시를 설정 안 됨으로 안내한다(S17).
  - `app.json`의 `extra.eas.projectId`에 넣어도 된다. 두 값이 다르면 설정을 거절한다.
- **`GOOGLE_SERVICES_JSON`**: Android FCM 설정 파일의 경로다(EAS 파일 변수). Android 푸시에 필요하다.
- **앱 공개 값 다섯 개**(`EXPO_PUBLIC_*`): `eas.json`에 적지 않는다. EAS의 `preview`·`production` 환경 변수에 환경마다 넣고, 각 프로필의 `environment`가 그 값을 고른다.
- **scheme**: 모든 환경에서 `zipmori`다. 초대 링크가 `zipmori:///invite`로 고정되어 있기 때문이다(10절 한계).
- **아이콘·스플래시**: 아이콘은 제안안이 `assets/icon/`에 있고 `app.json`에 이어져 있다(S21-M, **사용자 확인 필요**). `npm.cmd run icons`로 다시 그린다. 스플래시는 `expo-splash-screen` 플러그인으로 크림 바탕에 같은 집을 둔다(S21-N, 아이콘과 함께 **사용자 확인 필요**). 둘 다 빌드에서만 보이며 실기기 확인은 남아 있다.
- **검사**: `scripts/app-config.test.mjs`(하네스)가 다음을 확인한다.
  - 세 환경의 이름과 식별자, 식별자가 없거나 잘못됐을 때의 거절;
  - 프로젝트 ID 충돌 거절;
  - `eas.json`과 환경의 대응;
  - Expo CLI가 실제로 만드는 운영 설정.

## 2. 서버 적용 순서

한 번에 하나씩 적용한다. 적용 직후 그 행의 점검 SQL을 SQL Editor(또는 `execute_sql`)에서 실행하고, 기대 값이 아니면 다음으로 넘어가지 않는다. 적용할 SQL은 저장소의 **LF 줄바꿈 원문**이어야 한다. 점검 SQL은 마이그레이션 이력의 MD5·바이트 수를 로컬 파일과 대조하는데, 줄바꿈 규칙 파일이 없어 `core.autocrlf=true`로 새로 체크아웃하면 CRLF가 될 수 있다. 각 계약 문서의 '서버 적용 전 조건' 절이 세부 기준이다.

| 순서 | 마이그레이션 | 계약 | 점검 SQL | 기대 값 | 실제 서버 |
| --- | --- | --- | --- | --- | --- |
| 1 | `20261119000100_household_foundation.sql` | [가구](HOUSEHOLD_DB.md) | [`s05_service_preflight.sql`](../supabase/verification/s05_service_preflight.sql) | `catalog_prerequisites_met=true`(1~4 적용 뒤) | 적용 |
| 2 | `20261119000200_household_management.sql` | [가구](HOUSEHOLD_DB.md) | 위와 같음 | 위와 같음 | 적용 |
| 3 | `20261119000300_household_admin_transfer.sql` | [가구](HOUSEHOLD_DB.md) | 위와 같음 | 위와 같음 | 적용 |
| 4 | `20261119000400_household_invite_safety.sql` | [가구](HOUSEHOLD_DB.md) | 위와 같음 | 위와 같음 | 적용 |
| 5 | `20261211000100_locations.sql` | [장소](LOCATION_DB.md) | [`s06_location_check.sql`](../supabase/verification/s06_location_check.sql) | `s06_catalog_ok=true` | 적용 |
| 6 | `20261211000200_items.sql` | [물건](ITEM_DB.md) | [`s07_item_check.sql`](../supabase/verification/s07_item_check.sql) | `s07_catalog_ok=true` | 적용(2026-12-15) |
| 7 | `20261211000300_photos.sql` | [물건](ITEM_DB.md) | [`s07c_photo_check.sql`](../supabase/verification/s07c_photo_check.sql) | `s07c_catalog_ok=true` | 적용(2026-12-15) |
| 8 | `20261211000400_item_batches.sql` | [물건](ITEM_DB.md) | [`s08_batch_check.sql`](../supabase/verification/s08_batch_check.sql) | `s08_catalog_ok=true` | 적용(2026-12-15) |
| 9 | `20261211000500_tasks.sql` | [할 일](TASK_DB.md) | [`s09_task_check.sql`](../supabase/verification/s09_task_check.sql) | `s09_catalog_ok=true` | 적용(2026-12-15) |
| 10 | `20261211000600_task_steps.sql` | [할 일](TASK_DB.md) | [`s10_step_check.sql`](../supabase/verification/s10_step_check.sql) | `s10_catalog_ok=true` | 적용(2026-12-15) |
| 11 | `20261211000700_task_repeat.sql` | [할 일](TASK_DB.md) | [`s11_repeat_check.sql`](../supabase/verification/s11_repeat_check.sql) | `s11_catalog_ok=true` | 적용(2026-12-15) |
| 12 | `20261211000800_consumables.sql` | [소모품](CONSUMABLE_DB.md) | [`s12_consumable_check.sql`](../supabase/verification/s12_consumable_check.sql) | `s12_catalog_ok=true` | 적용(2026-12-15) |
| 13 | `20261211000900_deadlines.sql` | [만료일](DEADLINE_DB.md) | [`s13_deadline_check.sql`](../supabase/verification/s13_deadline_check.sql) | `s13_catalog_ok=true` | 적용(2026-12-15) |
| 14 | `20261211001000_home_calendar.sql` | [홈·캘린더](HOME_CALENDAR_DB.md) | [`s14_home_calendar_check.sql`](../supabase/verification/s14_home_calendar_check.sql) | `s14_catalog_ok=true` | 적용(2026-12-15) |
| 15 | `20261211001100_search.sql` | [검색·활동](SEARCH_ACTIVITY_DB.md) | [`s15_search_activity_check.sql`](../supabase/verification/s15_search_activity_check.sql) | `s15_catalog_ok=true`(15·16 적용 뒤) | 적용(2026-12-15) |
| 16 | `20261211001200_activity.sql` | [검색·활동](SEARCH_ACTIVITY_DB.md) | 위와 같음 | 위와 같음 | 적용(2026-12-15) |
| 17 | `20261211001300_notifications.sql` | [알림](NOTIFICATION_DB.md) | [`s16_notification_check.sql`](../supabase/verification/s16_notification_check.sql) | `s16_catalog_ok=true` | 적용(2026-12-15) |
| 18 | `20261211001400_notification_inbox.sql` | [알림](NOTIFICATION_DB.md) | [`s17_notification_inbox_check.sql`](../supabase/verification/s17_notification_inbox_check.sql) | `s17_catalog_ok=true` | 적용(2026-12-15) |
| 19 | `20261211001500_profiles.sql` | [프로필](PROFILE_DB.md) | [`s18_profile_check.sql`](../supabase/verification/s18_profile_check.sql) | `s18_catalog_ok=true` | 적용(2026-12-15) |
| 20 | `20261211001600_item_tasks.sql` | [할 일](TASK_DB.md) | [`s19_item_task_check.sql`](../supabase/verification/s19_item_task_check.sql) | `s19_catalog_ok=true` | 적용(2026-12-15) |
| 21 | `20261214000100_household_photo.sql` | [가구](HOUSEHOLD_DB.md) | [`s19e_household_photo_check.sql`](../supabase/verification/s19e_household_photo_check.sql) | `s19e_catalog_ok=true` | 적용(2026-12-15) |
| 22 | `20261214000200_account_deletion.sql` | [탈퇴](ACCOUNT_DELETION.md) | [`s18d_account_deletion_check.sql`](../supabase/verification/s18d_account_deletion_check.sql) | `s18d_catalog_ok=true`(`storage_owner_fk_present`는 참고 값) | 적용(2026-12-15) |
| 23 | `20261215000100_account_deletion_log.sql` | [탈퇴](ACCOUNT_DELETION.md) | [`s18e_account_deletion_log_check.sql`](../supabase/verification/s18e_account_deletion_log_check.sql) | `s18e_catalog_ok=true` | 적용(2026-12-15) |
| 24 | `20261216000100_notification_policy_initplan.sql` | [알림](NOTIFICATION_DB.md) | [`s17d_notification_policy_check.sql`](../supabase/verification/s17d_notification_policy_check.sql) | `s17d_catalog_ok=true` | 적용(2026-12-16) |
| 25 | `20261216000200_member_avatars.sql` | [프로필](PROFILE_DB.md) | [`s21b_member_avatar_check.sql`](../supabase/verification/s21b_member_avatar_check.sql) | `s21b_catalog_ok=true` | 적용(2026-12-16) |
| 26 | `20261216000300_hearts_stickers.sql` | [하트·스티커](HEARTS_DB.md) | [`s21c_hearts_stickers_check.sql`](../supabase/verification/s21c_hearts_stickers_check.sql) | `s21c_catalog_ok=true` | 적용(2026-12-16) |
| 27 | `20261216000400_room_stickers.sql` | [하트·스티커](HEARTS_DB.md#방-꾸미기-s21-d) | [`s21d_room_sticker_check.sql`](../supabase/verification/s21d_room_sticker_check.sql) | `s21d_catalog_ok=true` | 적용(2026-12-16) |
| 28 | `20261216000500_sticker_tables_rls.sql` | [하트·스티커](HEARTS_DB.md) | [`s21e_sticker_rls_check.sql`](../supabase/verification/s21e_sticker_rls_check.sql) | `s21e_catalog_ok=true` | 적용(2026-12-16) |
| 29 | `20261218000100_profile_face.sql` | [프로필](PROFILE_DB.md) | [`s18j_profile_face_check.sql`](../supabase/verification/s18j_profile_face_check.sql) | `s18j_catalog_ok=true` | 적용(2026-12-18) |
| 30 | `20261218000200_profile_photo_source.sql` | [프로필](PROFILE_DB.md#사진의-출처-s18-k) | [`s18k_photo_source_check.sql`](../supabase/verification/s18k_photo_source_check.sql) | `s18k_catalog_ok=true` | 적용(2026-12-18) |
| 31 | `20261221000100_guardian_consent.sql` | [가구](HOUSEHOLD_DB.md#만-14세-미만-보호자-동의-s18-l) | [`s18l_guardian_consent_check.sql`](../supabase/verification/s18l_guardian_consent_check.sql) | `s18l_catalog_ok=true` | 적용(2026-12-21) |
| 32 | `20261221000200_unconsented_child_cleanup.sql` | [탈퇴](ACCOUNT_DELETION.md#미동의-만-14세-미만-계정-정리-s18-l-c) | [`s18lc_unconsented_cleanup_check.sql`](../supabase/verification/s18lc_unconsented_cleanup_check.sql) | `s18l_catalog_ok=true` | 적용(2026-12-21, 31과 함께) |
| 33 | `20261221000300_app_notices.sql` | [앱 안 공지](APP_NOTICE_DB.md) | [`s18n_app_notices_check.sql`](../supabase/verification/s18n_app_notices_check.sql) | `s18n_catalog_ok=true` | 적용(2026-12-22) |
| 34 | `20261223000100_task_thanks.sql` | [고마워요](THANKS_DB.md) | [`s23d_task_thanks_check.sql`](../supabase/verification/s23d_task_thanks_check.sql) | `s23d_catalog_ok=true` | 적용(2026-12-28) |
| 35 | `20261223000200_family_wish.sql` | [가족 소원](WISH_DB.md) | [`s23e_family_wish_check.sql`](../supabase/verification/s23e_family_wish_check.sql) | `s23e_catalog_ok=true` | 적용(2026-12-28) |
| 36 | `20261224000100_family_birthday.sql` | [만료일](DEADLINE_DB.md)의 '가족 생일' 절 | [`s23f_family_birthday_check.sql`](../supabase/verification/s23f_family_birthday_check.sql) | `s23f_catalog_ok=true` | 적용(2026-12-28) |
| 37 | `20261224000200_shopping_list.sql` | [장보기 목록](SHOPPING_DB.md) | [`s23g_shopping_list_check.sql`](../supabase/verification/s23g_shopping_list_check.sql) | `s23g_catalog_ok=true` | 적용(2026-12-28) |
| 38 | `20261224000300_task_rotation.sql` | [할 일](TASK_DB.md)의 '돌아가며 맡기' 절 | [`s23h_task_rotation_check.sql`](../supabase/verification/s23h_task_rotation_check.sql) | `s23h_catalog_ok=true` | 적용(2026-12-28) |
| 39 | `20261224000400_item_holds.sql` | [물건](ITEM_DB.md)의 '내가 쓰는 중' 절 | [`s23i_item_holds_check.sql`](../supabase/verification/s23i_item_holds_check.sql) | `s23i_catalog_ok=true` | 적용(2026-12-28) |
| 40 | `20261224000500_family_news.sql` | [주간 가족 소식](NEWS_DB.md) | [`s23j_family_news_check.sql`](../supabase/verification/s23j_family_news_check.sql) | `s23j_catalog_ok=true` | 적용(2026-12-28) |
| 41 | `20261224000600_family_news_alerts.sql` | [주간 가족 소식](NEWS_DB.md)의 '일요일 저녁 알림' 절 | [`s23jb_family_news_alerts_check.sql`](../supabase/verification/s23jb_family_news_alerts_check.sql) | `s23jb_catalog_ok=true` | 적용(2026-12-28) |
| 42 | `20261224000700_task_pictures.sql` | [할 일](TASK_DB.md)의 '그림' 절 | [`s23k_task_pictures_check.sql`](../supabase/verification/s23k_task_pictures_check.sql) | `s23k_catalog_ok=true` | 적용(2026-12-28) |
| 43 | `20261228000100_receipt_account_ids.sql` | [탈퇴](ACCOUNT_DELETION.md)의 '지우는 것과 남기는 것' 절 | [`s18o_receipt_ids_check.sql`](../supabase/verification/s18o_receipt_ids_check.sql) | `s18o_catalog_ok=true` | 적용(2026-12-28) |
| 44 | `20261228000200_fridge.sql` | [냉장고](FRIDGE_DB.md) | [`s24ba_fridge_check.sql`](../supabase/verification/s24ba_fridge_check.sql) | `s24ba_catalog_ok=true` | 적용(2026-12-29) |
| 45 | `20261228000300_fridge_alerts.sql` | [냉장고](FRIDGE_DB.md)의 '소비기한 알림' 절 | [`s24bb_fridge_alerts_check.sql`](../supabase/verification/s24bb_fridge_alerts_check.sql) | `s24bb_catalog_ok=true` | 적용(2026-12-29) |
| 46 | `20261229000100_task_skips.sql` | [집안일](TASK_DB.md)의 '넘어감과 지난 기록' 절 | [`s24f_task_skips_check.sql`](../supabase/verification/s24f_task_skips_check.sql) | `s24f_catalog_ok=true` | 적용(2026-12-29) |
| 47 | `20261229000200_repeat_lines.sql` | [집안일](TASK_DB.md)의 '반복하는 집안일 한 줄' 절 | [`s24i_repeat_lines_check.sql`](../supabase/verification/s24i_repeat_lines_check.sql) | `s24i_catalog_ok=true` | 적용(2026-12-30) |
| 48 | `20261229000300_fridge_batch.sql` | [냉장고](FRIDGE_DB.md)의 '한꺼번에 넣기' 절 | [`s24ja_fridge_batch_check.sql`](../supabase/verification/s24ja_fridge_batch_check.sql) | `s24ja_catalog_ok=true` | 적용(2026-12-30) |
| 49 | `20261230000100_receipt_reads.sql` | [냉장고](FRIDGE_DB.md)의 '영수증 읽기' 절 | [`s24jb_receipt_reads_check.sql`](../supabase/verification/s24jb_receipt_reads_check.sql) | `s24jb_catalog_ok=true` | 적용(2026-12-30) |
| 50 | `20261230000200_fridge_bought_on.sql` | [냉장고](FRIDGE_DB.md)의 '산 날' 절 | [`s24kb_fridge_bought_on_check.sql`](../supabase/verification/s24kb_fridge_bought_on_check.sql) | `s24kb_catalog_ok=true` | 적용(2026-12-30) |
| 51 | `20261230000300_shopping_staples.sql` | [장보기](SHOPPING_DB.md)의 '자주 사는 것' 절 | [`s24m_shopping_staples_check.sql`](../supabase/verification/s24m_shopping_staples_check.sql) | `s24m_catalog_ok=true` | 적용(2026-12-30) |
| 52 | `20261230000400_fridge_waste.sql` | [냉장고](FRIDGE_DB.md)의 '버린 음식' 절 | [`s24n_fridge_waste_check.sql`](../supabase/verification/s24n_fridge_waste_check.sql) | `s24n_catalog_ok=true` | 적용(2026-12-30) |

- 새 베타·운영 프로젝트는 1부터 차례로 적용한다. 지금 프로젝트는 52까지 적용했다(아래 적용 기록). 34는 적용 **전에** `notification-worker`를 다시 배포한다(3절): 이전 worker는 `THANKS` 문구를 몰라 고마워요 푸시가 글 없이 나간다. 35는 34 다음에 적용하고 함수 재배포가 필요 없다. 36은 35 다음에 적용한다: 34 전에 다시 배포하는 `notification-worker`에 36이 쓰는 일반 푸시 문구(`일정 알림`)가 들어 있어 따로 배포할 것은 없다. 37은 36 다음에 적용하고 함수 재배포가 필요 없다. 38은 37 다음에 적용하고 함수 재배포가 필요 없다(S11의 반복 함수를 바꾸지만 S11 점검 SQL은 38 뒤에도 true다). 39는 38 다음에 적용하고 함수 재배포가 필요 없다(새 표와 새 함수뿐이고, 물건과 구성원 표에는 트리거만 더한다). 40은 39 다음에 적용하고 함수 재배포가 필요 없다(읽기 함수 둘과 인덱스 하나뿐이고 데이터를 바꾸지 않는다). 41은 40 다음에 적용한다. 41의 소식 단계는 S23-J-B가 병합된 뒤의 `notification-worker`에 있다. 34 전의 재배포를 그 뒤에 하면 41 때 따로 배포할 것이 없다(이 worker는 41이 없는 서버에서 소식 단계만 건너뛰고(`news.unavailable`) 나머지는 그대로 돈다). 그 전에 배포했다면 41 다음에 한 번 더 배포한다. 42는 41 다음에 적용하고 함수 재배포가 필요 없다(할 일 표에 그림 칸과 함수를 더하고 할 일 읽기 셋을 다시 만든다. S09·S10·S11·S14·S19·S23-H 점검 SQL은 42 뒤에도 true다). 43은 42 다음에 적용하고 함수 재배포가 필요 없다(정리 함수 하나를 다시 만들고, 이미 지워진 계정의 ID가 남은 요청 기록이 있으면 그 칸만 비운다). 44는 43 다음에 적용하고 함수 재배포가 필요 없다(새 표와 새 함수를 더하고 장보기 목록 읽기를 다시 만든다. S23-G 점검 SQL은 44 뒤에도 true다). 45는 44 다음에 적용한다. 소비기한 알림이 나가려면 S24-B-B가 병합된 뒤의 `notification-worker`를 다시 배포해야 하고, 둘의 순서는 어느 쪽이 먼저여도 된다(새 worker는 45가 없는 서버에서 냉장고 단계만 건너뛴다(`fridge.unavailable`). S16·S17·S23-D·S23-F·S23-J-B 점검 SQL은 45 뒤에도 true다). 46은 45 다음에 적용하고 함수 재배포가 필요 없다(집안일 회차에 칸 둘과 상태 하나를 더하고, '아직 할 일'을 고르는 함수 열을 다시 만든다. 있던 집안일은 그대로이고, 지나간 반복 회차는 누군가 목록을 열 때 '넘어감'이 된다. S09·S10·S11·S13·S14·S15·S16·S17·S19·S23-D·S23-F·S23-K·S24-B-B 점검 SQL은 46 뒤에도 true다). 47은 46 다음에 적용하고 함수 재배포가 필요 없다(집안일 목록 읽기 하나를 다시 만든다. S23-K 점검 SQL은 47의 새 열도 맞게 보도록 고쳐 47 앞과 뒤에서 모두 true다). 48은 47 다음에 적용한다. **적용 전에** S24-J-A가 병합된 뒤의 `notification-worker`를 다시 배포한다: 권장 날짜가 생기므로 푸시에서 '소비기한'이라는 말을 뺐다(이 worker는 48이 없어도 그대로 돈다). S24-B-A 점검 SQL은 48의 새 열도 맞게 보도록 고쳐 48 앞과 뒤에서 모두 true다. 49는 48 다음에 적용한다(새 표 하나와 새 함수 둘뿐이고 있던 것은 바꾸지 않는다). 영수증 읽기는 49, `ANTHROPIC_API_KEY`, `receipt-reader` 배포가 모두 있어야 된다(3절). 50은 49 다음에 적용하고 함수 재배포가 필요 없다(냉장고에 칸 하나를 더하고 냉장고 함수 넷을 다시 만든다. S24-B-A와 S24-J-A 점검 SQL은 50의 새 칸과 새 인자도 맞게 보도록 고쳐 50 앞과 뒤에서 모두 true다). 51은 50 다음에 적용하고 함수 재배포가 필요 없다(새 표 하나와 새 함수 넷뿐이고 있던 것은 바꾸지 않는다. 51이 없는 서버에서는 앱의 '자주 사는 것'이 보이지 않는다). 52는 51 다음에 적용하고 함수 재배포가 필요 없다(새 표와 새 함수 둘, 그리고 인자가 하나 느는 `finish_fridge_item`이다. S24-B-A 점검 SQL은 새 인자도 맞게 보도록 고쳐 52 앞과 뒤에서 모두 true다). 31과 32는 함께 적용한다: 31만 있으면 앱의 나이 확인 화면이 알리는 '7일 뒤 삭제'가 일어나지 않는다. 32는 함수 재배포가 필요 없다.
- 앞 단계의 점검 SQL은 뒤 단계를 적용한 뒤에도 true여야 한다. 로컬에서는 `scripts/release-db.test.mjs`가 마이그레이션 52개를 모두 적용한 PGlite에서 점검 SQL 48개 전부가 true인지 확인한다(이력은 LF 원문). 같은 확인을 Supabase 프로젝트의 기본 권한(새 함수·표를 `anon`·`authenticated`·`service_role`에게 주는 것)을 1번 전에 깐 DB에서도 한다. 테스트 DB에는 그 기본 권한이 없어, 이것이 없으면 로컬에서 true인 점검이 서버에서 false가 될 수 있다(36번 적용 기록). 서버에서도 전부 적용한 뒤 모든 점검을 한 번 더 실행한다.
- 점검 SQL은 객체·권한·이력만 본다. 실제 JWT·PostgREST 경로, 두 계정 격리, 별도 세션 경쟁은 앱과 [QA seed](QA_SEED.md)의 확인 SQL·실기기 표로 확인한다.
- 이 표가 저장소와 어긋나지 않게 `scripts/release-doc.test.mjs`(하네스)가 마이그레이션 순서·점검 SQL 연결·함수·비밀·환경 변수가 모두 이 문서에 있는지 검사한다.

### 적용 기록 (2026-12-15, 6~23번)

- **승인**: 사용자 "응 마이그레이션 적용 진행해"(2026-12-15). 대상은 지금 프로젝트(Free, 뭄바이)의 main/Production DB다.
- **방식**: Supabase CLI·MCP·접근 토큰이 없어, 로그인된 Dashboard SQL Editor에서 Claude in Chrome으로 했다. 마이그레이션마다 S06과 같은 적용 스크립트를 만들었다.
  - 한 `DO` 문 안에 LF 원문을 문자열로 넣는다.
  - MD5·바이트 수가 저장소와 다르거나, 같은 버전 이력이 이미 있거나, 바로 앞 버전 이력이 없으면 중단한다.
  - 마이그레이션과 이력 1건을 한 트랜잭션으로 남긴다.
  - 스크립트와 점검 SQL은 파일로 페이지에 올리고, SHA-256이 로컬과 같을 때만 편집기에 넣었다(37개 모두 일치).
- **리허설**: 서버와 같은 상태의 PGlite에서 했다(1~5 적용, 이력 4건, 가족·구성원·장소 데이터). 18개를 차례로 적용했고 단계마다 점검 SQL이 true였으며, 마지막에 점검 19개 모두 true였다. 순서가 어긋난 스크립트, 원문을 바꾼 스크립트, 재적용은 모두 거절되고 아무것도 남기지 않았다.
- **사전 점검**(읽기 전용): PostgreSQL 17.12, 실행 역할 `postgres`. 이력은 `20261119000200`·`300`·`400`·`20261211000100`이고 `public.items`는 없었다. 버킷은 `household-photos` 하나였다. 기준선은 `catalog_prerequisites_met=true`, `s06_catalog_ok=true`.
- **덤프**: 받지 않았다(6절 권장과 다름).
  - CLI와 DB 비밀번호 없이 SQL Editor로만 작업했다.
  - 데이터는 테스트 계정 2개, 가족 공간 3개, 구성원 3명뿐이었다(장소·파일 0).
  - 각 적용은 한 트랜잭션이라 실패하면 아무것도 남지 않는다.
  - 실제 가족 데이터가 생긴 뒤에는 덤프를 받고 적용한다.
- **적용**(14:20~14:24 KST): 18개 모두 `Success. No rows returned`였다.
  - 편집기는 `drop`·`delete` 같은 단어가 있으면 '파괴적 작업' 확인 창을 띄운다. 해시를 확인한 스크립트와 점검 SQL에서만 확인을 눌렀다.
  - 각 적용 직후 그 점검 SQL이 true였다. 15번은 16번 뒤에 `s15`로 확인했다(이력 2건 일치).
- **전체 재점검**(14:24~14:26 KST): 점검 SQL 19개 모두 true였고, 이력 MD5·길이가 모두 로컬과 같았다. `s18d`의 참고 값 `storage_owner_fk_present`는 false다.
- **사후 요약**:
  - 이력 22건. 1번은 이력 도입 전에 수동으로 적용해 이력이 없다.
  - 비공개 버킷 3개(`household-photos`·`item-photos`·`profile-photos`, 10MB).
  - 데이터 수는 그대로다(계정 2, 가족 공간 3, 구성원 3, 물건·할 일·파일 0). 확장도 그대로라 `pg_cron`·`pg_net`이 없다.
- **Security Advisor**(다시 실행): 오류 0, 경고 63, Info 13.
  - 경고 62개는 인증 사용자가 실행하는 SECURITY DEFINER RPC다. S06과 같은 유형이고, 함수 안에서 `auth.uid()`와 가구 권한을 검사한다.
  - 나머지 경고 1개는 Auth 'Leaked Password Protection Disabled'다. 같은 날 사용자 승인으로 켜려 했으나 Free 플랜이라 저장이 거절됐다(4절).
  - Info 13개는 'RLS Enabled No Policy'다(`zipmori_private` 표 12개와 `public.item_events`). 의도된 설계다: 직접 접근 권한을 모두 회수했고 DEFINER 함수로만 읽는다.
- **Performance Advisor**: 오류 0, 경고 2, Info 77.
  - 경고 2개는 'Auth RLS Initialization Plan'이다. `notifications`·`notification_settings` 읽기 정책이 `auth.uid()`를 행마다 다시 계산한다. 24번(`20261216000100_notification_policy_initplan.sql`, S17-D)이 두 정책을 `(select auth.uid())`로 바꾼다. 2026-12-16에 적용했고, 다시 실행한 Advisor의 경고는 0이다(아래 24번 적용 기록).
  - Info는 FK 인덱스 없음 44, 미사용 인덱스 32(방금 만든 빈 표), 기본 키 없음 1이다. 기본 키가 없는 표는 `search_history`이고, 고유 인덱스로 중복을 막는다. 후속 성능 검토로 둔다.
- **이 적용에서 하지 않은 것**: 마이그레이션만 적용했다. 함수 배포와 세 함수의 비밀·Vault·Cron은 같은 날 건마다 따로 승인받아 했다(3절 배포 기록, 예약 실행 기록).
  - 그래서 이제 알림 처리, 지운 사진 정리, 30일이 지난 탈퇴 정리는 예약대로 돈다.
  - 실제 JWT로 두 계정 격리와 앱 화면은 아직 확인하지 않았다.
- **주의**: 22·23번은 아직 병합되지 않은 PR(#16·#17)에 있다. 1~21번은 `main`과 같다. 서버에 적용된 파일이므로 병합 전에도 바꾸지 않는다. 고칠 일이 생기면 새 마이그레이션을 더한다.

### 적용 기록 (2026-12-16, 24번)

- **승인**: 사용자 "응 24번 마이그레이션 적용 진행해"(2026-12-16). 대상은 같은 프로젝트(Free, 뭄바이)의 main/Production DB다.
- **방식**: 6~23번과 같다. 로그인된 Dashboard SQL Editor에서 Claude in Chrome으로 했다.
  - 적용 스크립트는 한 `DO` 문이다. MD5 `a509e01a0901b96fdf61c189d666c368`·912바이트, 24번 이력 없음, 23번 이력 있음을 확인한 뒤 마이그레이션과 이력 1건을 남긴다.
  - 점검 SQL 20개는 각 점검을 하위 조회로 묶은 한 문장으로 실행했다(저장소 파일 그대로).
  - 사전 조회·적용 스크립트·점검 묶음 세 파일을 페이지에 파일로 올렸고, SHA-256이 로컬과 같을 때만 편집기에 넣었다.
- **리허설**: 서버와 같은 상태의 PGlite(1~23 적용, 이력 22건, 가족·구성원·알림 설정)에서 했다.
  - 적용 전 점검은 19/20 true였다(s17d만 false).
  - 원문을 바꾼 스크립트와 23번 이력이 없는 상태의 스크립트는 거절되고 아무것도 바꾸지 않았다.
  - 적용 뒤 20개 모두 true였고, 구성원이 자기 설정을 그대로 읽었으며, 재적용은 거절됐다.
- **사전 점검**(읽기 전용, 08:41 KST):
  - PostgreSQL 17.12, 실행 역할 `postgres`, 이력 22건(마지막 `20261215000100`), 24번 이력 없음.
  - 두 정책은 `auth.uid()`를 감싸지 않은 상태였다.
  - 데이터: 알림 0, 알림 설정 0, 가족 공간 3, 구성원 3.
  - 점검 기준선은 19/20 true였다. s17d는 false였고, 감싸지 않은 호출이 있는 정책은 이 두 개뿐이었다.
- **적용**(08:42 KST): `Success. No rows returned`. 편집기의 '파괴적 작업' 확인 창은 뜨지 않았다. 점검 묶음은 권한 이름 문자열(`DELETE` 등) 때문에 확인 창이 떴고, 해시를 확인한 조회라 실행했다.
- **재점검**(08:43:04 KST): 점검 SQL 20개 모두 true다.
  - 이력을 대조하는 19개 모두 MD5·길이가 로컬과 같다.
  - s17d: 정책 2/2, 이력 1건, 감싸지 않은 호출 0. `s18d`의 참고 값 `storage_owner_fk_present`는 false 그대로다.
- **사후 요약**: 이력 23건(마지막 `20261216000100`). 두 정책은 `( SELECT auth.uid() AS uid)`가 되었다. 데이터 수는 그대로다.
- **덤프**: 받지 않았다. 정책 두 개만 바꾸는 원자적 적용이고, 데이터가 여전히 테스트 계정뿐이다.
- **Performance Advisor**(재실행 08:45 KST): 오류 0, **경고 0**(전에는 2), Info 63.
  - Info는 FK 인덱스 없음, 미사용 인덱스, 기본 키 없음 1(`search_history`)이다.
  - 2026-12-15의 77에서 줄었는데, 표가 쓰이면서 미사용 인덱스가 줄어든 것으로 보인다. 목록이 가상 스크롤이라 종류별 개수는 세지 않았다. 실제 데이터가 쌓인 뒤 따로 검토한다.
- **미검증**: 실제 JWT로 두 계정이 읽는 알림·설정 행. 서버에 알림이 아직 0건이라, 로컬 테스트의 적용 전후 비교만 있다.

### 적용 기록 (2026-12-16, 25~27번)

- **승인**: 사용자 "응 병합했어, 25~27번 마이그레이션 적용 진행해"(2026-12-16). 대상은 같은 프로젝트(Free, 뭄바이)의 main/Production DB다.
- **방식**: 24번과 같다. 로그인된 Dashboard SQL Editor에서 Claude in Chrome으로 했다.
  - 적용 스크립트는 번호마다 한 `DO` 문이다. 다음 세 가지를 확인한 뒤 마이그레이션과 이력 1건을 남긴다.
    - LF 원문의 MD5·바이트 수: 25 `70129f9924dd97e52e553658d64faa6c`·3,344, 26 `2d85b3bb6997f54a83c02bd02bdab054`·7,458, 27 `89aacd39dc43e09087c95dc52bdd4f6b`·9,210.
    - 그 버전의 이력이 없다.
    - 바로 앞 버전의 이력이 있다.
  - 페이지에는 아홉 파일을 올렸다. 사전 조회, 점검 묶음 두 개(1~24용 20개, 전체 23개), 적용 스크립트 세 개, 새 점검 SQL 세 개(LF 원문)다.
  - 아홉 개 모두 SHA-256이 로컬과 같았다. 편집기에 넣은 뒤에도 다시 대조했다.
- **리허설**: 서버와 같은 상태의 PGlite(1~24 적용, 이력 23건, 가족·구성원·완료한 할 일 1건)에서 했다.
  - 적용 전 점검 20개는 모두 true였다.
  - 순서가 어긋난 26·27번과 원문을 바꾼 25번은 거절되고 아무것도 남기지 않았다.
  - 단계마다 그 점검 SQL이 true였고 재적용은 거절됐다. 마지막에 23개 모두 true, 이력 26건이었다.
  - 구성원 계정으로 다음을 확인했다.
    - 스티커북 하트는 0이었다(소급 없음).
    - 아바타 저장과 목록, 화분 놓기가 됐다.
    - 26번 뒤에 완료한 할 일은 하트 1을 받았다.
- **사전 점검**(읽기 전용, 13:16 KST):
  - PostgreSQL 17.12, 실행 역할 `postgres`. 이력 23건(마지막 `20261216000100`), 25~27번 이력은 없었다.
  - `profiles.avatar_style`, 새 표, 새 함수 모두 없었다. 대상 표의 트리거는 `reschedule_task_reminder` 하나였다.
  - 데이터: 가족 공간 3, 구성원 3, 프로필 2. 할 일 회차·교체·갱신은 0이다.
  - 기준선(13:17:10 KST): 점검 20개 모두 true, 이력 대조 모두 일치.
- **덤프**: 받지 않았다. 이유는 셋이다.
  - 각 적용은 한 트랜잭션이다.
  - 새 열·표·함수·트리거만 더하고 기존 행은 바꾸지 않는다.
  - 데이터가 여전히 테스트 계정뿐이다.
- **적용과 점검**(13:17~13:19 KST): 세 번 모두 `Success. No rows returned`였다.
  - 25번: `s21b_catalog_ok=true`(함수 3/3, 아바타 열, 검사 함수, 명령, 이력 1건 일치). 13:17:45.
  - 26번: `s21c_catalog_ok=true`(함수 6/6, 표·트리거·장부, 이력 일치). 13:18:12.
  - 27번: `s21d_catalog_ok=true`(함수 6/6, 표·읽기·명령, 이력 일치). 13:19:08.
- **편집기 확인 창**:
  - 27번 적용 스크립트는 `remove_sticker`의 `delete` 때문에 '파괴적 작업' 창이 떴다. 해시를 확인한 스크립트라 실행했다. 25·26번에서는 창이 뜨지 않았다.
  - s21d 점검과 전체 점검 묶음에서는 'RLS 없이 표를 만든다'는 창이 떴다. 문자열 `'%insert into zipmori_private.commands%'`를 표 생성으로 오인한 것이다.
    - 읽기 전용 조회라 **Run without RLS**(원문 그대로 실행)를 골랐다.
    - **Run and enable RLS**는 `alter table` 문을 덧붙이므로 고르지 않는다.
    - 실행 뒤에도 편집기 내용의 SHA-256은 그대로였다.
- **전체 재점검**(13:19:28 KST): 점검 SQL 23개 모두 true다. 이력을 대조하는 점검은 모두 MD5·길이가 로컬과 같다.
- **사후 요약**:
  - 이력 26건(마지막 `20261216000400`).
  - `profiles.avatar_style`이 생겼다. `zipmori_private`에 새 표 4개, 공개 함수 7개가 늘었다.
  - 새 트리거는 `task_hearts`(할 일 회차), `replacement_hearts`(소모품 교체), `renewal_hearts`(만료일 갱신)다.
  - 데이터 수는 그대로다. 적용 전에 끝낸 일에는 하트를 소급하지 않는다. 지금은 완료가 0건이다.
- **Security Advisor**(재실행): 오류 0, 경고 70(전에는 63), Info 13.
  - 늘어난 경고 7개는 새 RPC 7개의 'Signed-In Users Can Execute SECURITY DEFINER Function'이다. 함수는 `set_my_avatar`·`list_member_avatars`·`get_sticker_book`·`place_sticker`·`move_sticker`·`remove_sticker`·`list_room_stickers`다.
  - 기존 62개와 같은 유형이다. 함수 안에서 로그인과 가족 권한을 검사한다.
  - 나머지 1개는 그대로 'Leaked Password Protection Disabled'(Free 플랜)다.
- **Performance Advisor**(재실행): 오류 0, 경고 0, Info 68(전에는 63).
  - 새 Info는 `household_stickers`·`room_stickers`의 FK 인덱스 없음과 `heart_awards`의 미사용 인덱스다. 모두 빈 새 표다.
  - 실제 데이터가 쌓인 뒤 다른 Info와 함께 검토한다.
- **발견: 새 비공개 표 4개는 RLS가 꺼져 있다**(읽기 전용 조회, 13:24 KST).
  - 대상은 25~27번이 만든 `stickers`·`heart_awards`·`household_stickers`·`room_stickers`다.
  - `zipmori_private`의 기존 표 12개는 RLS를 켜고 정책 없이 둔다. 새 표 4개는 이 규칙을 따르지 않았다.
  - 지금 직접 접근 경로는 없다. 네 표 모두 `anon`·`authenticated`·`service_role` 권한을 회수했고(s21c·s21d 점검이 확인), DEFINER 함수로만 읽는다.
  - 방어선을 기존 표와 맞추려면 새 마이그레이션(28번)으로 RLS를 켠다. 적용된 25~27번 파일은 고치지 않는다.
  - 28번은 `20261216000500_sticker_tables_rls.sql`(S21-E)이다. 점검은 `s21e_sticker_rls_check.sql`이다. 같은 날 적용했다(아래 28번 적용 기록).
- **주의**: 적용 시점에 GitHub의 PR #29~#33은 아직 열려 있었다(병합 전). 서버에 적용된 파일이므로 병합 전에도 바꾸지 않는다. 고칠 일이 생기면 새 마이그레이션을 더한다. 같은 날 28번 적용 전에 #29~#35가 모두 병합된 것을 확인했다.
- **미검증**: 실제 JWT로 두 계정이 읽는 아바타·스티커북·방, 실제 할 일 완료로 쌓이는 하트, 실기기 화면.

### 적용 기록 (2026-12-16, 28번)

- **승인**: 사용자 "응 28번 마이그레이션 적용 진행해"(2026-12-16). 대상은 같은 프로젝트(Free, 뭄바이)의 main/Production DB다. 적용 전에 PR #29~#35가 모두 `main`에 병합됐다.
- **방식**: 25~27번과 같다. 로그인된 Dashboard SQL Editor에서 Claude in Chrome으로 했다.
  - 적용 스크립트는 한 `DO` 문이다. 다음을 확인한 뒤 마이그레이션과 이력 1건을 남긴다.
    - LF 원문의 MD5 `7b30f25d12f9a04837c6de1a50f94ed3`·679바이트.
    - 28번 이력이 없다.
    - 27번 이력이 있다.
  - 페이지에는 다섯 파일을 올렸다. 사전 조회, 점검 묶음 두 개(28번 전 23개, 전체 24개), 적용 스크립트, `s21e` 점검(LF 원문)이다. 다섯 개 모두 SHA-256이 로컬과 같았고, 편집기에 넣은 뒤에도 다시 대조했다.
- **리허설**: 서버와 같은 상태의 PGlite(1~27 적용, 이력 26건, 가족·구성원·완료한 할 일·놓은 스티커)에서 했다.
  - 적용 전 점검 23개는 모두 true였다. 24개 묶음은 `s21e`만 false였다.
  - 원문을 바꾼 스크립트와 27번 이력이 없는 상태의 스크립트는 거절되고 아무것도 남기지 않았다.
  - 적용 뒤 `s21e`와 24개 모두 true였다. 재적용은 거절됐다.
  - 스티커북·방은 그대로였다. 적용 뒤에도 할 일 완료로 하트가 쌓였고 스티커를 옮길 수 있었다.
- **사전 점검**(읽기 전용, 14:14 KST):
  - PostgreSQL 17.12, 실행 역할 `postgres`. 이력 26건(마지막 `20261216000400`), 28번 이력은 없었다.
  - `zipmori_private` 표 16개 가운데 RLS가 꺼진 표는 `heart_awards`·`household_stickers`·`room_stickers`·`stickers` 네 개뿐이었다. FORCE와 정책은 모든 표에서 0이다.
  - 데이터: 스티커 12, 하트 기록 0, 열린 스티커 0, 방 스티커 0, 가족 공간 3, 구성원 3.
  - 기준선(14:15:06 KST): 점검 23개 모두 true, 이력 대조 모두 일치.
- **덤프**: 받지 않았다. 표 네 개의 RLS 표시만 바꾸는 한 트랜잭션이고, 행은 바꾸지 않으며, 데이터가 테스트 계정뿐이다.
- **적용**(14:15 KST): `Success. No rows returned`. 편집기 확인 창은 뜨지 않았다.
- **직후 점검**(14:15:25 KST): `s21e_catalog_ok=true`. 네 표 4/4, 비공개 표 16개, RLS 없는 표 없음, 이력 1건이 로컬과 일치했다.
- **전체 재점검**(14:15:39 KST): 점검 SQL 24개 모두 true. 이력 대조 모두 일치.
  - 23개 묶음과 24개 묶음은 25~27번 때와 같은 'RLS' 오인 창이 떠서 **Run without RLS**(원문 그대로)로 실행했다.
  - 실행 뒤에도 편집기 내용의 SHA-256은 그대로였다.
- **사후 요약**: 이력 27건(마지막 `20261216000500`). 비공개 표 16개 모두 RLS가 켜져 있고 FORCE·정책은 없다. 데이터 수는 그대로다.
- **Security Advisor**(재실행): 오류 0, 경고 70(그대로), Info 17(전에는 13).
  - Info 17개는 모두 'RLS Enabled No Policy'다. `zipmori_private` 표 16개와 `public.item_events`다.
  - 늘어난 4개는 이번에 RLS를 켠 네 표다. 의도한 설계다: 직접 접근 권한을 모두 회수했고 DEFINER 함수로만 읽는다.
- **미검증**: 실제 JWT로 두 계정이 읽는 스티커북·방(RLS를 켠 뒤에도 명령이 표 소유자로 읽는지). 로컬 PGlite는 초월 사용자라 이 차이를 재현하지 못한다. 다른 비공개 표 12개가 같은 방식으로 이미 동작하고 있다.

### 적용 기록 (2026-12-18, 29번)

- **승인**: 사용자 "응 29번 마이그레이션 적용 진행해"(2026-12-18). 대상은 같은 프로젝트(Free, 뭄바이)의 main/Production DB다.
- **주의**: 적용 시점에 S18-J는 아직 PR 전이었다. 앞선 PR #41~#47도 열려 있었다(병합 전). 서버에 적용된 파일이므로 병합 전에도 바꾸지 않는다. 고칠 일이 생기면 새 마이그레이션을 더한다.
- **방식**: 28번과 같다. 로그인된 Dashboard SQL Editor에서 Claude in Chrome으로 했다.
  - 적용 스크립트는 한 `DO` 문이다. 다음을 확인한 뒤 마이그레이션과 이력 1건을 남긴다.
    - LF 원문의 MD5 `0161eedb5d72555eef5e85a1de0bbfca`·4,309바이트.
    - 29번 이력이 없다.
    - 28번 이력이 있다.
  - 페이지에는 다섯 파일을 올렸다. 사전 조회, 점검 묶음 두 개(29번 전 24개, 전체 25개), 적용 스크립트, `s18j` 점검(LF 원문)이다. 다섯 개 모두 SHA-256이 로컬과 같았다.
- **리허설**: 서버와 같은 상태의 PGlite(1~28 적용)에서 했다.
  - 적용 전 점검 24개는 모두 true였다.
  - 원문을 바꾼 스크립트와 순서가 어긋난 스크립트는 거절되고 아무것도 남기지 않았다. 재적용도 거절됐다.
  - 적용 뒤 점검 25개 모두 true였다.
  - 사진이 있던 사용자는 `photo`로 시작해 사진을 그대로 보였다. `set_my_face`로 숨기고 다시 보일 수 있었다. 사진이 없는 구성원은 `PHOTO_REQUIRED`를 받았다.
- **사전 점검**(읽기 전용, 14:09:56 KST):
  - PostgreSQL 17.12, 실행 역할 `postgres`. 이력 27건(마지막 `20261216000500`), 29번 이력은 없었다.
  - `profiles.face` 열과 `set_my_face` 함수는 없었다. `profiles`에 트리거는 없다.
  - 데이터: 프로필 3, 사진이 있는 프로필 0, 프로필 사진 파일 0, 가족 공간 3, 구성원 3.
  - 기준선(14:10:32 KST): 점검 24개 모두 true, 이력 대조 모두 일치.
- **덤프**: 받지 않았다. 한 트랜잭션이고, 바뀌는 행은 사진이 있는 프로필뿐인데 그 수가 0이며, 데이터가 테스트 계정뿐이다.
- **적용**(14:10:52 KST): `Success. No rows returned`. 편집기 확인 창은 뜨지 않았다.
- **직후 점검**(14:11:09 KST): `s18j_catalog_ok=true`. 함수 4/4, 명령 본문, `face` 열 기본값·제약이 맞았고, 이력 1건이 로컬과 일치했다.
- **전체 재점검**(14:11:45 KST): 점검 SQL 25개 모두 true. 이력 대조 모두 일치.
  - 24개 묶음과 25개 묶음은 앞선 적용 때와 같은 'RLS' 오인 창이 떠서 **Run without RLS**(원문 그대로)로 실행했다.
  - 실행 뒤에도 편집기 내용은 그대로였다.
- **사후 요약**(14:11:57 KST): 이력 28건(마지막 `20261218000100`). `face` 열과 `set_my_face`가 있다. 데이터 수는 그대로다.
- **Security Advisor**: 오류 0, 경고 71(전에는 70), Info 17(그대로).
  - 늘어난 경고 1개는 'Signed-In Users Can Execute SECURITY DEFINER Function'의 `public.set_my_face`다.
  - 다른 앱 명령과 같은 설계다. 로그인 사용자만 부르고 함수 안에서 `auth.uid()`로 본인 행만 바꾼다.
- **미검증**: 실제 JWT로 두 계정이 보는 프로필 사진·아바타 전환, 소셜 사진 가져오기, 실기기 화면.

### 적용 기록 (2026-12-18, 30번)

- **승인**: 사용자 "응 30번 마이그레이션 적용 진행해"(2026-12-18). 대상은 같은 프로젝트(Free, 뭄바이)의 main/Production DB다.
- **주의**: PR #49(S18-J 확정 기록), #50(S21-N), #51(S18-K)은 적용 직전(15:29~15:45 KST)에 `main`에 병합됐다. 적용한 파일은 `main`의 것과 같다. 서버에 적용된 파일이므로 바꾸지 않는다. 고칠 일이 생기면 새 마이그레이션을 더한다.
- **방식**: 29번과 같다. 로그인된 Dashboard SQL Editor에서 Claude in Chrome으로 했다.
  - 적용 스크립트는 한 `DO` 문이다. 다음을 확인한 뒤 마이그레이션과 이력 1건을 남긴다.
    - LF 원문의 MD5 `b93c5530e38a2a255afbe4637065fc64`·3,621바이트.
    - 30번 이력이 없다.
    - 29번 이력이 있다.
  - 페이지에는 다섯 파일을 올렸다. 사전 조회, 점검 묶음 두 개(30번 전 25개, 전체 26개), 적용 스크립트, `s18k` 점검(LF 원문)이다. 다섯 개 모두 SHA-256이 로컬과 같았다.
- **리허설**: 서버와 같은 상태의 PGlite(1~29 적용, 이력 28건)에서 했다.
  - 적용 전 점검 25개는 모두 true였다.
  - 원문을 바꾼 스크립트와 29번 이력이 없는 상태의 스크립트는 거절되고 아무것도 남기지 않았다. 재적용도 거절됐다.
  - 적용 뒤 점검 26개 모두 true였다.
  - 30번 전에 올린 사진은 출처가 null로 남았다. 카카오 사진 복사와 아바타 왕복 전환이 됐다.
- **사전 점검**(읽기 전용, 15:46:14 KST):
  - PostgreSQL 17.12, 실행 역할 `postgres`. 이력 28건(마지막 `20261218000100`). 29번 이력은 있고 30번 이력은 없었다.
  - `profiles.photo_source` 열과 `set_social_profile_photo` 함수는 없었다. `profiles`에 트리거는 없다.
  - 데이터: 프로필 3, 사진이 있는 프로필 0, 사진을 보이는 프로필 0, 프로필 사진 파일 0, 가족 공간 3, 구성원 3.
  - 기준선(15:46:56 KST): 점검 25개 모두 true, 이력 대조 모두 일치.
- **덤프**: 받지 않았다. 한 트랜잭션이고, 새 열은 기존 행에 null로 붙을 뿐 바꾸는 행이 없으며, 사진이 있는 프로필도 0이고, 데이터가 테스트 계정뿐이다.
- **적용**(15:47:09 KST): `Success. No rows returned`. 편집기 확인 창은 뜨지 않았다.
- **직후 점검**(15:47:20 KST): `s18k_catalog_ok=true`. 함수 2/2, 두 명령 본문, `photo_source` 열·제약, 직접 쓰기 없음이 맞았고, 이력 1건이 로컬과 일치했다.
- **전체 재점검**(15:47:52 KST): 점검 SQL 26개 모두 true. 이력 대조 모두 일치.
  - 25개 묶음과 26개 묶음은 앞선 적용 때와 같은 'RLS' 오인 창이 떠서 **Run without RLS**(원문 그대로)로 실행했다.
  - 실행 뒤에도 편집기 내용은 그대로였다.
- **사후 요약**(15:48:11 KST): 이력 29건(마지막 `20261218000200`). `photo_source` 열과 `set_social_profile_photo`가 있다. 데이터 수는 그대로다.
- **정리**: 편집기를 비우고 페이지에 올린 임시 값도 지웠다.
- **Security Advisor**: 오류 0, 경고 72(전에는 71), Info 17(그대로).
  - 늘어난 경고 1개는 'Signed-In Users Can Execute SECURITY DEFINER Function'의 `public.set_social_profile_photo`다(목록에서 확인).
  - 다른 앱 명령과 같은 설계다. 로그인 사용자만 부르고 함수 안에서 `auth.uid()`로 본인 행만 바꾼다. 사진 경로도 본인 폴더인지 확인한다.
- **미검증**: 실제 JWT로 카카오·Google 사진과 아바타를 오가는 전환, 가족 화면에 보이는 모습, 실기기 화면.

### 적용 기록 (2026-12-21, 31·32번)

- **승인**: 사용자 "병합했어, 31·32번 마이그레이션 적용 진행해"(2026-12-21). 대상은 같은 프로젝트(Free, 뭄바이)의 main/Production DB다.
- **주의**: PR #58(S18-L-A, 31번)·#59(S18-L-B)·#60(S18-L-C, 32번)은 적용 직전(13:18 KST대)에 `main`에 병합됐다. 적용한 파일은 `main`의 것과 같다. 서버에 적용된 파일이므로 바꾸지 않는다. 고칠 일이 생기면 새 마이그레이션을 더한다.
- **방식**: 30번과 같다. 로그인된 Dashboard SQL Editor에서 Claude in Chrome으로 했다. 다만 두 마이그레이션을 **한 `DO` 문**으로 적용했다. 31번만 적용되면 앱이 알리는 7일 정리가 일어나지 않으므로, 둘 다 되거나 둘 다 안 되게 했다.
  - 적용 스크립트는 다음을 확인한 뒤 31번·이력, 32번·이력 순으로 남긴다.
    - LF 원문의 MD5와 바이트: 31번 `476e5674b67fbebc35844ccae16381fb`·14,374바이트, 32번 `fc2cd72f36d58e36ce0375bf26c784bc`·4,930바이트.
    - 31·32번 이력이 없다.
    - 30번 이력이 있다.
  - 페이지에는 일곱 파일을 올렸다. 사전 조회, 점검 묶음 두 개(31번 전 26개, 전체 28개), 적용 스크립트, `s18l`·`s18lc` 점검(LF 원문), 사후 요약이다. 일곱 개 모두 SHA-256이 로컬과 같았다.
- **리허설**: 서버와 같은 상태의 PGlite(1~30 적용, 이력 29건)에서 했다.
  - 데이터: 가족 공간 하나, 구성원 둘, 열린 초대 하나, 탈퇴 대기 하나.
  - 적용 전 점검 26개는 모두 true였다.
  - 다음은 모두 거절되고 아무것도 남기지 않았다: 31번 원문을 바꾼 스크립트, 32번 원문을 바꾼 스크립트, 30번 이력이 없는 상태의 스크립트. 재적용도 거절됐다.
  - 적용 뒤 점검 28개 모두 true였다.
  - 기존 데이터: 모든 답은 비어 있었고, 열린 초대와 탈퇴 대기도 그대로였다. 탈퇴 대기는 아직 정리 대상이 아니었다.
  - 새 흐름: 어른 관리자가 아이 초대를 만들었다. 아이는 만 14세 미만이라고 답하고 기한을 받은 뒤 참여해 동의가 기록됐다. 8일 동안 동의가 없는 구성원은 정리 대상이 됐다(되돌림).
- **사전 점검**(읽기 전용, 13:33:38 KST):
  - PostgreSQL 17.12, 실행 역할 `postgres`. 이력 29건(마지막 `20261218000200`). 30번 이력은 있고 31·32번 이력은 없었다.
  - `profiles.age_group` 열, `guardian_consents` 표, `get_my_age_group` 함수는 없었다. `due_account_deletions`는 `sql` 함수였다. `profiles`에 트리거는 없다.
  - 데이터: 프로필 3, 열린 가족 공간 3, 구성원 3, 열린 초대 0, 탈퇴 대기 0.
  - 기준선(13:34:03 KST): 점검 26개 모두 true, 이력 대조 모두 일치.
- **덤프**: 받지 않았다. 한 트랜잭션이고, 새 열은 기존 행에 null로 붙을 뿐 바꾸는 행이 없으며, 데이터가 테스트 계정뿐이다.
- **적용**(13:34:23 KST 확인): `Success. No rows returned`. 편집기 확인 창은 뜨지 않았다. 실행 뒤에도 편집기 내용은 그대로였다.
- **직후 점검**:
  - `s18l_guardian_consent_check.sql`(13:34:45 KST): `s18l_catalog_ok=true`. 함수 5/5, 비공개 함수 4/4, 명령 본문·열·동의 표가 맞았고, 이력 1건이 로컬과 일치했다.
  - `s18lc_unconsented_cleanup_check.sql`(13:36:00 KST): `s18l_catalog_ok=true`. 보조 함수 3/3, 명령, 색인이 맞았고, 이력 1건이 로컬과 일치했다.
  - 두 점검 모두 'RLS' 오인 창이 떠서 **Run without RLS**(원문 그대로)로 실행했다. 점검이 동의 표 이름을 담고 있어서다.
- **전체 재점검**(13:37:25 KST): 점검 SQL 28개 모두 true. 이력 대조 모두 일치.
  - 26개 묶음과 28개 묶음도 앞선 적용 때와 같은 'RLS' 오인 창이 떠서 **Run without RLS**로 실행했다.
  - 실행 뒤에도 편집기 내용은 그대로였다.
- **사후 요약**(13:45:39 KST): 이력 31건(마지막 `20261221000200`). `due_account_deletions`는 `plpgsql`이다(정리 대상 넘기기를 먼저 함). 프로필 3, 답한 프로필 0, 동의를 기다리는 만 14세 미만 0, 동의 기록 0, 아이 초대 0, 가족 공간·구성원 수는 그대로다.
- **정리**: 편집기를 비우고 페이지에 올린 임시 값도 지웠다. SQL Editor 탭은 '떠나기 확인' 때문에 닫히지 않고 빈 편집기로 남았다.
- **Security Advisor**: 오류 0, 경고 75(전에는 72), Info 18(전에는 17).
  - 늘어난 경고 3개는 'Signed-In Users Can Execute SECURITY DEFINER Function'의 `public.get_my_age_group`·`set_my_age_group`·`issue_household_child_invite`다(목록에서 확인).
  - 다른 앱 명령과 같은 설계다. 로그인 사용자만 부르고, 함수 안에서 `auth.uid()`로 본인 행만 읽거나 바꾼다. 아이 초대는 만 14세 이상 관리자만 만든다.
  - `due_account_deletions`는 service role만 불러 목록에 없다.
  - 늘어난 Info 1개는 'RLS Enabled No Policy'의 `zipmori_private.guardian_consents`다. 의도한 설계다: 직접 접근 권한을 모두 회수했고 DEFINER 함수로만 쓴다.
- **Performance Advisor**: 오류 0, 경고 0, Info 64. 새 `guardian_consents` 색인이 'Unused Index'로 보인다(아직 데이터가 없음).
- **앱 확인**(읽기만, Advisor 확인 뒤): 로컬 개발 서버(사용자 로그인 세션)의 첫 화면에 '나이 확인'이 떴다. 두 선택지(48px, 고른 것 없음), 7일 안내, '확인'·'로그아웃'(48px)이 보였고 가로 넘침은 없었다. 답은 누르지 않았다.
- **미검증**: 실제 JWT로 아이 계정이 답하고 아이 초대로 참여하는 흐름, 실제 7일 정리(다음 03:30 KST 실행부터 대상이 생기면 지움), 실기기 화면.

### 적용 기록 (2026-12-22, 33번)

- **승인**: 사용자 "병합했어, 33번 마이그레이션 적용 진행해"(2026-12-22). 대상은 같은 프로젝트(Free, 뭄바이)의 main/Production DB다. PR #66(S18-N)·#67은 적용 전에 `main`에 병합됐고, 적용한 파일은 `main`의 것과 같다. 서버에 적용된 파일이므로 바꾸지 않는다.
- **방식**: 31·32번과 같다. 로그인된 Dashboard SQL Editor에서 Claude in Chrome으로 했고, 한 `DO` 문으로 33번과 이력을 함께 남긴다.
  - 적용 스크립트는 다음을 확인한 뒤에만 실행한다. 하나라도 어긋나면 아무것도 바꾸지 않는다.
    - LF 원문의 MD5 `980390e98d3cc6cef0db46a37f65f0a6`와 3,980바이트.
    - 33번 이력이 없다.
    - 32번 이력이 있다.
  - 페이지에는 여섯 파일을 올렸다. 사전 조회, 점검 묶음 두 개(33번 전 28개, 전체 29개), 적용 스크립트, `s18n` 점검(LF 원문), 사후 요약이다. 여섯 개 모두 SHA-256이 로컬과 같았다.
- **리허설**: 서버와 같은 상태의 PGlite(1~32 적용, 이력 31건)에서 했다. 데이터는 가족 공간 하나와 구성원 둘이다.
  - 적용 전 점검 28개는 모두 true였다.
  - 33번 원문을 바꾼 스크립트와 32번 이력이 없는 상태의 스크립트는 거절됐고, 아무것도 남기지 않았다.
  - 적용 뒤 `s18n` 점검과 전체 29개가 true였다. 재적용은 거절됐다.
  - 공지가 없으면 빈 목록이었다. 운영자 공지 하나는 가족 공간이 있는 계정과 없는 계정 모두에게 보였고, 확인한 계정에서만 사라졌다(되돌림).
- **사전 점검**(읽기 전용, 09:16 KST대): PostgreSQL 17.12, 실행 역할 `postgres`. 이력 31건(마지막 `20261221000200`). 32번 이력은 있고 33번 이력은 없었다. 공지 표 둘과 명령 둘은 없었다. 데이터는 프로필 3, 열린 가족 공간 3, 구성원 3, 탈퇴 대기 0이다.
  - 기준선: 점검 28개 모두 true, 이력 대조 모두 일치. 묶음은 앞선 적용 때와 같은 'RLS' 오인 창이 떠서 **Run without RLS**(원문 그대로)로 실행했다.
- **덤프**: 받지 않았다. 한 트랜잭션이고, 새 표 둘과 명령 둘만 더하며 기존 행을 바꾸지 않는다.
- **적용**(09:17 KST대, 확인 09:17:26 KST): `Success. No rows returned`. 확인 창은 뜨지 않았다. 실행 뒤에도 편집기 내용은 그대로였다(SHA-256 같음).
- **직후 점검**(09:17:27 KST): `s18n_app_notices_check.sql`은 `s18n_catalog_ok=true`. 표 2/2, 모양, 명령 2/2, 본문이 맞았고, 이력 1건이 로컬과 일치했다.
- **전체 재점검**(09:17:54 KST): 점검 SQL 29개 모두 true. 이력 대조 모두 일치. 'RLS' 오인 창이 떠서 **Run without RLS**로 실행했다.
- **사후 요약**(09:18:05 KST): 이력 32건(마지막 `20261221000300`). 공지 0, 확인 기록 0. `authenticated`는 두 명령을 부를 수 있고 `anon`은 못 부른다. 프로필·가족 공간·구성원·탈퇴 대기 수는 그대로다.
- **정리**: 편집기를 비우고 페이지에 올린 임시 값도 지웠다. SQL Editor 탭은 '떠나기 확인' 때문에 닫히지 않고 빈 편집기로 남았다.
- **Security Advisor**(새로 고침 뒤): 오류 0, 경고 77(전에는 75), Info 20(전에는 18).
  - 늘어난 경고 2개는 'Signed-In Users Can Execute SECURITY DEFINER Function'의 `public.get_my_app_notices()`·`read_app_notice(uuid)`다(목록에서 확인). 다른 앱 명령과 같은 설계다. 로그인 사용자만 부르고, 함수 안에서 `auth.uid()`로 본인의 확인 기록만 읽거나 남긴다.
  - 늘어난 Info 2개는 'RLS Enabled No Policy'의 `zipmori_private.app_notices`·`app_notice_reads`다. 의도한 설계다: 직접 접근 권한을 모두 회수했고 DEFINER 함수로만 쓴다.
- **Performance Advisor**(새로 고침 뒤): 오류 0, 경고 0, Info 65(전에는 64). 늘어난 1개는 `app_notice_reads`의 'Unused Index'다(아직 데이터가 없음).
- **상태 페이지**: 적용 때 Supabase 상태 페이지에 진행 중인 장애가 하나 있었다. GitHub 미리보기 브랜치(Branching) 장애라 이 프로젝트의 DB와는 상관없었다.
- **앱 확인**(읽기만): 로컬 개발 서버(사용자 로그인 세션)를 새 탭으로 열자 홈이 열렸다. 앱의 `get_my_app_notices` 요청은 200이었고, 공지가 없어 아무것도 덮지 않았다. 가로 넘침은 없었다. 아무것도 누르지 않고 탭을 닫았다.
- **미검증**: 실제 공지를 올려 덮고 확인하면 사라지는 모습(운영 데이터라 올리지 않음, 첫 공지는 문구를 사용자와 확인한 뒤 올림), 실기기 화면.

### 적용 기록 (2026-12-28, 34~42번)

- **승인**: 사용자 "응 진행해"와 "병합했어, 서버 적용 진행해"(2026-12-28). 범위는 `notification-worker` 재배포, 34~42번 적용, 확인용 조회다. 대상은 같은 프로젝트(Free, 뭄바이)의 main/Production DB다. PR #92~#94는 적용 전에 `main`에 병합됐고, 적용한 아홉 파일은 `main`의 것과 MD5가 같다. 서버에 적용된 파일이므로 바꾸지 않는다.
- **순서**: `notification-worker` 재배포(3절 배포 기록) → 34 → … → 42. 33번과 같은 방식이다. 로그인된 Dashboard SQL Editor에서 Claude in Chrome으로 했고, 한 `DO` 문으로 마이그레이션과 이력을 함께 남긴다. 원문의 MD5·바이트 수가 다르거나, 이미 적용했거나, 바로 앞 번호의 이력이 없으면 아무것도 바꾸지 않는다.
- **리허설**: 서버와 같은 상태의 PGlite(1~33 적용, 이력 32건)에서 했다. 차례로 적용할 때마다 그 점검이 true였고, 마지막에 38개 모두 true였다. 순서가 틀린 것, 원문을 바꾼 것, 다시 적용하는 것은 거절됐다. 이때 테스트 DB에는 Supabase의 기본 권한이 없었다(아래 36번).
- **사전 점검**(읽기 전용, 15:13 KST): PostgreSQL 17.12, 이력 32건(마지막 `20261221000300`), 34~42번 이력 없음. 프로필 3, 열린 가족 공간 3, 구성원 3, 탈퇴 대기 0. 점검 29개 모두 true.
- **덤프**: 받지 않았다. 하나씩 한 트랜잭션이고 가족 데이터를 지우는 문장이 없다. 직접 지우는 것은 제약 3개(36번 1개, 41번 2개)와 함수 6개(36번 1개, 41번 2개, 42번 3개)이고 모두 같은 파일에서 다시 만든다.
- **적용과 직후 점검**(KST, 모두 `Success. No rows returned`, 이력 1건 일치):
  - 34번 15:16:39, `s23d_catalog_ok=true`.
  - 35번 15:17:49, `s23e_catalog_ok=true`.
  - 36번 15:18:18, 처음 `s23f_catalog_ok=false`, 점검을 고친 뒤 15:22:49 true.
  - 37번 15:23:23, `s23g_catalog_ok=true`.
  - 38번 15:23:43, `s23h_catalog_ok=true`.
  - 39번 15:24:35, `s23i_catalog_ok=true`.
  - 40번 15:25:17, `s23j_catalog_ok=true`.
  - 41번 15:25:42, `s23jb_catalog_ok=true`.
  - 42번 15:26:08, `s23k_catalog_ok=true`.
- **36번 점검이 false였던 까닭**: 마이그레이션이 아니라 점검의 기대값이 틀렸다. 그래서 37번으로 넘어가지 않고 멈춰 원인을 찾았다.
  - 점검은 `list_deadlines`와 `get_home_summary`를 `service_role`이 실행할 수 없다고 적었다. 두 함수는 S13·S14가 만들었고, 그때 `public`·`anon`·`authenticated`의 권한만 회수했다. Supabase는 새 함수를 `service_role`에게도 기본으로 주므로 서버에서는 처음부터 실행할 수 있었고, 36번의 `create or replace`는 권한을 그대로 둔다.
  - 서버에서 두 함수의 나머지 조건(보안 설정, 반환, `authenticated`만 허용, `anon`·`PUBLIC` 거절)이 모두 기대와 같은 것을 읽기 전용으로 확인했다. `service_role`은 서버 전용 키라 앱 사용자에게는 영향이 없다.
  - 같은 기본 권한을 깐 PGlite에서 36번만 똑같이 false가 됐고 37~42번 점검은 true였다. 점검이 두 함수의 `service_role`을 보지 않게 고친 뒤 38개 모두 true였다. 고친 점검도 `anon`·`PUBLIC`에게 실행을 주면 false가 된다.
  - `scripts/release-db.test.mjs`에 기본 권한을 깐 확인을 더했다. 고치기 전의 점검으로는 이 테스트가 실패한다.
- **확인 창**: 적용 스크립트의 '파괴적 작업' 창은 위의 지우는 것을 읽은 뒤 **Run query**로 실행했다. 점검 SQL의 'RLS' 창은 비교하는 문자열을 표 만들기로 잘못 읽은 것이다. 점검 파일이 읽기 문장 하나뿐인지 확인하고 **Run without RLS**로 실행했다.
- **전체 재점검**(15:26:35 KST): 점검 SQL 38개 모두 true, 이력 대조 모두 일치.
- **사후 요약**(15:26:15 KST): 이력 41건(마지막 `20261224000700`). 프로필·가족 공간·구성원·탈퇴 대기 수는 그대로다.
- **알림 서버**: 42번 뒤 첫 예약 실행(15:27:01 KST)이 200이었다. 소식 단계도 돌았다(`news.unavailable=false`, 보낸 것 0).
- **API 확인**(로그인 없이): 34~42번이 만들거나 바꾼 공개 함수 37개를 공개 키만으로 불렀다. 모두 `42501`(권한 없음)이었다. API가 함수를 찾았고 로그인하지 않은 호출은 막힌다는 뜻이다. 이름이 같고 인자 수만 다른 네 쌍(`create_task`, `update_task`, `set_task_repeat`, `save_notification_settings`)도 각각 하나로 찾아졌다. 바뀐 데이터는 없다.
- **Security Advisor**(다시 실행): 오류 0, 경고 99(전에는 77), Info 25(전에는 20).
  - 늘어난 경고 22개는 로그인 사용자가 부르는 `SECURITY DEFINER` 명령이다. 34~42번이 더한 명령 수와 같다. 종류는 전과 같은 두 가지뿐이다(98개와 'Leaked Password Protection Disabled' 1개).
  - 늘어난 Info 5개는 새 비공개 표(`task_thanks`, `family_wishes`, `shopping_items`, `item_holds`, `family_news_weeks`) 수와 같다. 직접 접근 권한을 모두 회수했고 함수로만 쓴다.
- **Performance Advisor**: 오류 0, 경고 0, Info 78(전에는 65).
- **정리**: 페이지에 올린 임시 값을 지우고, 저장한 조회 없이 탭을 닫았다.
- **앱 확인**(읽기만, 15:36 KST대): 로컬 개발 서버의 사용자 로그인 세션을 새 탭으로 열었다. 홈, 장보기, 가족 소원, 주간 가족 소식, 집안일, 물건, 알림 설정이 열렸고 서버 응답은 모두 200이었다(`get_shopping_list`, `get_family_wish`, `get_family_news`, `list_thankable_tasks`, `list_tasks`, `list_item_holds`, `get_notification_settings`, `list_deadlines`, `get_home_summary` 포함). 알림 설정에 주간 가족 소식 스위치가 있다. 아무것도 저장하거나 누르지 않고 탭을 닫았다.
- **미검증**: 로그인한 계정으로 새 기능을 저장하는 것, 실제 푸시, 일요일 저녁 소식의 실제 발송, 두 사람이 동시에 쓰는 경쟁, 실기기 화면.

### 적용 기록 (2026-12-28, 43번)

- **승인**: 사용자 "병합했어, 43번 적용하고 냉장고 제안대로 진행해"(2026-12-28). 범위는 43번 적용과 확인용 조회다. 함수 재배포는 없다. 대상은 같은 프로젝트(Free, 뭄바이)의 main/Production DB다. PR #96은 적용 전에 `main`에 병합됐고, 적용한 파일은 `main`의 것과 MD5(`f59590a253d40c7e76bf8503d791c826`)·바이트 수(3,024)가 같다. 서버에 적용된 파일이므로 바꾸지 않는다.
- **방식**: 34~42번과 같다(로그인된 Dashboard SQL Editor, 한 `DO` 문으로 마이그레이션과 이력을 함께). 올린 다섯 파일은 SHA-256이 로컬과 같을 때만 실행했다.
- **리허설**: 서버와 같은 기본 권한을 깐 PGlite(1~42 적용)에서 했다. 적용 전 점검 38개, 적용 뒤 점검 39개가 모두 true였다. 원문을 바꾼 것, 42번이 없는 것, 다시 적용하는 것은 거절됐다.
- **사전 점검**(읽기 전용, 16:08~16:10 KST): 이력 41건(마지막 `20261224000700`), 43번 이력 없음. 프로필 3, 열린 가족 공간 3, 구성원 3, 탈퇴 대기 0. 요청 기록 43건 가운데 이미 지워진 계정의 ID가 남은 것 0. 점검 38개 모두 true.
- **덤프**: 받지 않았다. 한 트랜잭션이고, 함수 하나를 다시 만들며 지워진 계정의 ID 칸만 비운다. 비울 것이 0건이었다.
- **적용**(16:10 KST): `Success. No rows returned`. 직후 점검 `s18o_catalog_ok=true`(16:10:25), 이력 1건 일치.
- **전체 재점검**(16:10 KST): 점검 SQL 39개 모두 true, 이력 대조 모두 일치.
- **사후 요약**(16:10 KST): 이력 42건(마지막 `20261228000100`). 프로필·가족 공간·구성원·탈퇴 대기·요청 기록 수는 그대로다.
- **확인 창**: 점검 SQL을 묶어 돌릴 때 '파괴적 작업'과 'RLS' 창이 떴다. 비교하는 문자열을 잘못 읽은 것이다. 묶음이 읽기 문장 하나이고 문자열 밖에 쓰는 낱말이 없는 것을 확인하고 **Run without RLS**로 실행했다.
- **정리**: 페이지에 올린 임시 값을 지우고, 조회를 저장하지 않은 채 탭을 닫았다.
- **미검증**: 실제 계정의 30일 정리(탈퇴 대기 0), Advisor(새 표·새 명령이 없어 다시 실행하지 않았다).

### 적용 기록 (2026-12-29, 44·45번)

- **승인**: 사용자 "병합했어, 44·45번 적용하고 Expo 패키지도 올려줘"(2026-12-29). 범위는 44번과 45번 적용, 확인용 조회다. `notification-worker` 재배포와 46번은 이 답에 적혀 있지 않아 하지 않았다. 대상은 같은 프로젝트(Free, 뭄바이)의 main/Production DB다. PR #97과 #98은 적용 전에 `main`에 병합됐고, 적용한 두 파일은 `main`의 것과 MD5·바이트 수가 같다(44번 `057380f9f05f38ddac85ddfc32d2a443`·13,465, 45번 `8ec551f858e6bfd159a5ead34757dae8`·20,894). 서버에 적용된 파일이므로 바꾸지 않는다.
- **방식**: 43번과 같다(로그인된 Dashboard SQL Editor, 한 `DO` 문으로 마이그레이션과 이력을 함께). 올린 여덟 파일은 SHA-256이 로컬과 같을 때만 실행했다. 앞의 점검이 모두 true일 때만 다음으로 넘어가게 했다.
- **리허설**: 서버와 같은 기본 권한을 깐 PGlite(1~43 적용)에서 44, 45, 46을 차례로 했다. 적용할 때마다 그때까지의 점검(40, 41, 42개)이 모두 true였다. 순서가 틀린 것, 원문을 바꾼 것, 다시 적용하는 것은 거절됐다.
- **사전 점검**(읽기 전용, 10:35 KST): 이력 42건(마지막 `20261228000100`). 프로필 3, 열린 가족 공간 3, 구성원 3, 장보기 1, 알림 2, 집안일 회차 267(완료 2, 예정 265). 점검 39개 모두 true.
- **덤프**: 받지 않았다. 하나씩 한 트랜잭션이고 있던 데이터를 바꾸는 문장이 없다. 직접 지우는 것은 45번의 알림 제약 둘이고 같은 파일에서 더 넓은 것으로 다시 만든다. 44번의 지우고 고치는 문장은 모두 냉장고 명령의 함수 안에 있다.
- **적용과 직후 점검**(KST, 모두 `Success. No rows returned`, 이력 1건 일치):
  - 44번 10:36:25에 끝난 것을 확인, `s24ba_catalog_ok=true`(10:36:45). 점검 40개 모두 true(10:37:10).
  - 45번 10:37:14에 끝난 것을 확인, `s24bb_catalog_ok=true`(10:37:32). 점검 41개 모두 true(10:37:52), 이력 대조 모두 일치.
- **사후 요약**(10:37 KST): 이력 44건(마지막 `20261228000300`). 데이터 수는 모두 그대로다.
- **확인 창**: 44번의 '파괴적 작업' 창은 위의 문장을 읽은 뒤 **Run query**로 실행했다. 점검 SQL의 창은 비교하는 문자열을 잘못 읽은 것이다. 파일이 읽기 문장 하나이고 문자열 밖에 쓰는 낱말이 없는 것을 확인하고 **Run without RLS**로 실행했다.
- **API 확인**: 두 파일이 만들거나 다시 만든 공개 함수 9개를 로그인 없이 불러 모두 '권한 없음'(`42501`)인 것을 봤다.
- **정리**: 페이지에 올린 임시 값을 지우고, 조회를 저장하지 않은 채 탭을 닫았다.
- **남은 것**: 소비기한 알림은 `notification-worker`를 다시 배포해야 나간다. 같은 날 오후에 했다(3절 배포 기록).
- **미검증**: 로그인한 계정으로 냉장고에 넣고 고치는 것, 실제 소비기한 알림, 실기기, Advisor(다시 실행하지 않았다).

### 적용 기록 (2026-12-29, 46번)

- **승인**: 사용자 "병합했어, notification-worker 배포하고 46번도 적용해줘"(2026-12-29). 범위는 `notification-worker` 재배포(3절), 46번 적용, 확인용 조회다. 대상은 같은 프로젝트(Free, 뭄바이)의 main/Production DB다. PR #101은 적용 전에 `main`에 병합됐고, 적용한 파일은 `main`의 것과 MD5·바이트 수가 같다(`e62bb2edb94c3fa1051affec5ca6e36a`·28,917). 서버에 적용된 파일이므로 바꾸지 않는다.
- **순서**: worker 재배포(13:28) → 46번. 44·45번과 같은 방식이고, 리허설도 그때 함께 했다(위 기록). 올린 다섯 파일은 SHA-256이 로컬과 같을 때만 실행했다.
- **사전 점검**(읽기 전용, 13:30 KST): 이력 44건(마지막 `20261228000300`). 프로필 3, 열린 가족 공간 3, 구성원 3, 장보기 1, 알림 2, 집안일 회차 267(완료 2, 예정 265). 점검 41개 모두 true.
- **덤프**: 받지 않았다. 한 트랜잭션이고, 적용할 때 있던 줄을 바꾸거나 지우는 문장이 없다. 직접 지우는 것은 집안일 표의 제약 둘이고 같은 파일에서 더 넓은 것으로 다시 만든다.
- **적용과 직후 점검**(KST): 13:30:37에 `Success. No rows returned`를 확인했다. `s24f_catalog_ok=true`(함수 6/6, 이력 1건 일치). 점검 42개 모두 true(13:31:12), 이력 대조 모두 일치.
- **사후 요약**(13:31 KST): 이력 45건(마지막 `20261229000100`). 데이터 수는 모두 그대로다. '넘어감'이 된 회차는 아직 없다. 누군가 목록을 처음 열 때 바뀐다.
- **예약 실행**: 46번 뒤 첫 실행(13:31:03)도 200이고 오류가 없었다.
- **API 확인**: 파일이 만들거나 다시 만든 공개 함수 8개를 로그인 없이 불러 모두 '권한 없음'(`42501`)인 것을 봤다.
- **정리**: 페이지에 올린 임시 값을 지우고, 조회를 저장하지 않은 채 탭을 닫았다.
- **미검증**: 로그인한 계정으로 넘어가기·되돌리기·지난 기록을 쓰는 것, 여러 사람이 동시에 목록을 열 때 넘어감이 한 번만 되는 것, 실기기, Advisor(다시 실행하지 않았다).

### 적용 기록 (2026-12-30, 47번)

- **승인**: 사용자 "병합했어, 47번 마이그레이션 적용 진행해"(2026-12-30). 범위는 47번 하나와 확인용 조회다. 48·49번과 함수 배포는 하지 않았다. 대상은 같은 프로젝트(Free, 뭄바이)의 main/Production DB다. PR #105는 2026-12-29에 병합됐고, 적용한 파일은 `main`의 것과 MD5·바이트 수가 같다(`d73dfa668d13b1e69c9bbeb051b46926`·5,462). 서버에 적용된 파일이므로 바꾸지 않는다.
- **방식**: 46번과 같다(대시보드 SQL Editor, 한 `DO` 문). 올린 다섯 파일은 SHA-256이 로컬과 같을 때만 실행했다.
- **리허설**(PGlite, 1~46 적용, 이력 45건): 앞의 점검 42개와 적용 뒤의 43개가 모두 true였다. 원문을 바꾼 스크립트, 46번 이력이 없을 때, 재적용은 거절됐다. 매일 하는 집안일 하나와 한 번 하는 일 하나의 목록이 8줄에서 3줄(한 번 하는 일, 오늘 것, 다음 것)이 됐다.
- **사전 점검**(읽기 전용, 08:52~08:53 KST): 이력 45건(마지막 `20261229000100`). 프로필 3, 열린 가족 공간 3, 구성원 3, 장보기 2, 알림 2, 집안일 회차 521(완료 3, 예정 518). 점검 42개 모두 true.
- **덤프**: 받지 않았다. 목록을 읽는 함수 하나를 다시 만드는 한 트랜잭션이고, 데이터를 바꾸는 문장이 없다.
- **적용과 직후 점검**(KST): 08:53:16에 `Success. No rows returned`를 확인했다. `s24i_catalog_ok=true`(이력 1건 일치). 점검 43개 모두 true(08:53:49), 이력 대조 모두 일치.
- **사후 요약**(08:53:54 KST): 이력 46건(마지막 `20261229000200`). 데이터 수는 모두 그대로다.
- **API 확인**: 다시 만든 `list_tasks`를 로그인 없이 불러 '권한 없음'(`42501`)인 것을 봤다.
- **정리**: 페이지에 올린 임시 값을 지우고, 조회를 저장하지 않은 채 탭을 닫았다.
- **미검증**: 로그인한 계정으로 목록을 보는 것(주기 표시 포함), 실기기, Advisor(다시 실행하지 않았다).

### 적용 기록 (2026-12-30, 48번)

- **승인**: 사용자 "병합했어, 알림 함수 배포하고 48번도 적용해줘"(2026-12-30). 범위는 `notification-worker` 재배포(3절), 48번 적용, 확인용 조회다. 49번, 비밀, `receipt-reader` 배포는 하지 않았다. 대상은 같은 프로젝트(Free, 뭄바이)의 main/Production DB다. PR #106은 2026-12-30에 병합됐고, 적용한 파일은 `main`(`315c08c`)의 것과 MD5·바이트 수가 같다(`b08c4b1156b727f5cade2f2a8c678721`·8,905). 서버에 적용된 파일이므로 바꾸지 않는다.
- **순서와 방식**: worker 재배포(09:17) → 48번. 47번과 같은 방식이다(대시보드 SQL Editor, 한 `DO` 문). 올린 다섯 파일은 SHA-256이 로컬과 같을 때만 실행했다.
- **리허설**(PGlite, 1~47 적용): 앞의 점검 43개와 적용 뒤의 44개가 모두 true였다. 원문을 바꾼 스크립트, 47번 이력이 없을 때, 재적용은 거절됐다. 있던 냉장고 음식은 그대로이고 `suggested=false`가 됐으며, `add_fridge_items`로 넣은 시금치는 권장으로, 간장은 날짜 없이 들어갔다.
- **사전 점검**(읽기 전용, 09:19 KST): 이력 46건(마지막 `20261229000200`). 프로필 3, 열린 가족 공간 3, 구성원 3, 장보기 2, 냉장고 1, 알림 8, 집안일 회차 521(완료 3, 예정 518). 점검 43개 모두 true. 알림이 47번 때의 2건에서 늘어난 6건은 09:00:06의 예약 실행이 만든 집안일 알림이다(재배포와 48번 적용 전).
- **덤프**: 받지 않았다. 열 하나와 함수를 더하고 다시 만드는 한 트랜잭션이고, 지우거나 고치는 데이터가 없다.
- **적용과 직후 점검**(KST): 09:20:09에 `Success. No rows returned`를 확인했다. `s24ja_catalog_ok=true`(이력 1건 일치, 09:20:27). 점검 44개 모두 true(09:20:45), 이력 대조 모두 일치.
- **사후 요약**(09:20:50 KST): 이력 47건(마지막 `20261229000300`). 데이터 수는 모두 그대로다. 적용 뒤의 첫 예약 실행(09:21:01)도 오류가 없었다.
- **API 확인**: `add_fridge_items`, `update_fridge_item`, `get_fridge`를 로그인 없이 불러 모두 '권한 없음'(`42501`)인 것을 봤다.
- **정리**: 페이지에 올린 임시 값을 지우고, 조회를 저장하지 않은 채 탭을 닫았다.
- **미검증**: 로그인한 계정으로 한꺼번에 넣는 것과 권장 날짜, 실기기, Advisor(다시 실행하지 않았다).

### 적용 기록 (2026-12-30, 49번)

- **승인**: 사용자가 `ANTHROPIC_API_KEY`를 넣은 뒤, 49번 적용과 `receipt-reader` 배포를 묻는 말에 "응"이라고 했다(2026-12-30). 범위는 그 둘과 확인용 조회다. 대상은 같은 프로젝트(Free, 뭄바이)의 main/Production DB다. PR #107은 2026-12-30에 병합됐고, 적용한 파일은 `main`(`315c08c`)의 것과 MD5·바이트 수가 같다(`06d31b14ccb9da656886c2073d5e8c84`·3,343). 서버에 적용된 파일이므로 바꾸지 않는다.
- **방식**: 48번과 같다(대시보드 SQL Editor, 한 `DO` 문). 올린 다섯 파일은 SHA-256이 로컬과 같을 때만 실행했다. 대시보드가 '파괴적인 작업'이라고 물은 것은 함수 본문의 `delete`(지난 날의 횟수 기록) 때문이다. 편집기의 글이 연습한 것과 같은지 다시 대조하고 실행했다.
- **리허설**(PGlite, 1~48 적용): 앞의 점검 44개와 적용 뒤의 45개가 모두 true였다. 원문을 바꾼 스크립트, 48번 이력이 없을 때, 재적용은 거절됐다. 한 번 읽으면 한 줄이 남고, 읽은 사람이 스스로 돌려받지는 못했다.
- **사전 점검**(읽기 전용, 10:53~10:54 KST): 이력 47건(마지막 `20261229000300`). 데이터 수는 48번의 사후 요약과 같다. 점검 44개 모두 true.
- **덤프**: 받지 않았다. 빈 표 하나와 함수 둘을 더하는 한 트랜잭션이고, 있던 것은 바꾸지 않는다.
- **적용과 직후 점검**(KST): 10:54:27에 `Success. No rows returned`를 확인했다. `s24jb_catalog_ok=true`(이력 1건 일치, 10:54:32). 점검 45개 모두 true(10:54:46), 이력 대조 모두 일치.
- **사후 요약**(10:54:51 KST): 이력 48건(마지막 `20261230000100`). 데이터 수는 모두 그대로다.
- **API 확인**: `begin_receipt_read`와 `release_receipt_read`를 로그인 없이 불러 모두 '권한 없음'(`42501`)인 것을 봤다.
- **정리**: 페이지에 올린 임시 값을 지우고, 조회를 저장하지 않은 채 탭을 닫았다.
- **미검증**: 로그인한 계정으로 부르는 것, Advisor(다시 실행하지 않았다).

### 적용 기록 (2026-12-30, 50번)

- **승인**: 사용자 "병합했어, 50번 마이그레이션 적용 진행해"(2026-12-30). 범위는 50번 하나와 확인용 조회다. 함수 재배포는 없다. 대상은 같은 프로젝트(Free, 뭄바이)의 main/Production DB다. PR #112와 #113은 적용 전에 `main`에 병합됐고, 적용한 파일은 `main`(`514389b`)의 것과 MD5·바이트 수가 같다(`714a17cd99b15fb8ad1ed9537bcb38c3`·9,067). 서버에 적용된 파일이므로 바꾸지 않는다.
- **방식**: 49번과 같다(대시보드 SQL Editor, 한 `DO` 문). 올린 다섯 파일은 SHA-256이 로컬과 같을 때만 실행했다. 대시보드가 '파괴적인 작업'이라고 물은 것은 `drop function`(인자가 둘 는 `update_fridge_item`을 지우고 바로 다시 만드는 줄) 때문이고 데이터는 지우지 않는다. 편집기의 글이 연습한 것과 같은지 다시 대조하고 실행했다.
- **리허설**(PGlite, 1~49 적용): 앞의 점검 45개와 적용 뒤의 46개가 모두 true였다. 원문을 바꾼 스크립트, 49번 이력이 없을 때, 재적용은 거절됐다. 있던 음식은 산 날만 비어 있고 그대로였고, 두 인자를 보내지 않는 옛 앱과 보내는 새 앱 모두 그 음식을 고칠 수 있었다.
- **사전 점검**(읽기 전용, 12:58 KST): 이력 48건(마지막 `20261230000100`). 49번의 사후 요약과 다른 것은 냉장고 1→4개와 집안일 하나가 할 것에서 '넘어감'이 된 것뿐이다(그 사이의 사용). 점검 45개 모두 true. 대시보드의 장애 안내는 상파울루 지역의 것이었다.
- **덤프**: 받지 않았다. 빈 열 하나와 함수 넷을 바꾸는 한 트랜잭션이고, 있던 행의 값은 바꾸지 않는다.
- **적용과 직후 점검**(KST): 12:59:38에 `Success. No rows returned`를 확인했다. `s24kb_catalog_ok=true`(이력 1건 일치). 점검 46개 모두 true(12:59:57), 이력 대조 모두 일치.
- **사후 요약**(13:00:01 KST): 이력 49건(마지막 `20261230000200`). 데이터 수는 모두 그대로다.
- **API 확인**: `add_fridge_items`, `update_fridge_item`(새 인자를 넣은 것과 뺀 것), `get_fridge`를 로그인 없이 불러 모두 '권한 없음'(`42501`)인 것을 봤다. API가 바뀐 함수를 찾는다는 뜻이다.
- **정리**: 페이지에 올린 임시 값을 지우고, 조회를 저장하지 않은 채 탭을 닫았다.
- **미검증**: 로그인한 계정으로 산 날을 넣고 고치는 것, 실기기, Advisor(다시 실행하지 않았다).

### 적용 기록 (2026-12-30, 51·52번)

- **승인**: 사용자 "병합했어, 51·52번 마이그레이션 적용 진행해"(2026-12-30). 범위는 51번과 52번, 확인용 조회다. 함수 재배포는 없다. 대상은 같은 프로젝트(Free, 뭄바이)의 main/Production DB다. PR #115, #116, #117은 적용 전에 `main`에 병합됐고, 적용한 파일은 `main`(`2eb6ea1`)의 것과 MD5·바이트 수가 같다(51번 `348d84bd529007b7caeb5288d9b793db`·7,670, 52번 `3be7099145e4e9824f029fe1d8e55042`·6,484). 서버에 적용된 파일이므로 바꾸지 않는다.
- **방식**: 50번과 같다(대시보드 SQL Editor, 번호마다 한 `DO` 문). 올린 여덟 파일은 SHA-256이 로컬과 같을 때만 실행했다. 대시보드가 두 번 모두 '파괴적인 작업'이라고 물었다. 51번은 저장한 이름을 빼는 함수 안의 `delete`이고, 52번은 버린 음식을 지우는 함수 안의 `delete`와 `finish_fridge_item`을 지우고 바로 다시 만드는 줄이다. 적용할 때 데이터를 지우지는 않는다. 편집기의 글이 연습한 것과 같은지 다시 대조하고 실행했다.
- **리허설**(PGlite, 1~50 적용): 앞의 점검 46개, 51번 뒤의 47개, 52번 뒤의 48개가 모두 true였다. 원문을 바꾼 스크립트, 앞 번호의 이력이 없을 때, 재적용은 거절됐다. 있던 음식은 그대로였고, 새 인자를 보내지 않는 옛 앱은 전처럼 빼기만 하고 보내는 새 앱은 버린 음식으로 남겼다. 처음에는 S24-I 점검이 false였다: 작업 폴더의 파일이 CRLF로 풀려 있어 연습용 DB의 함수 글이 달라진 것이다. git에 있는 LF 원문으로 다시 해서 맞았다. 리허설은 LF 원문으로 한다.
- **사전 점검**(읽기 전용, 16:24 KST): 이력 49건(마지막 `20261230000200`). 프로필 3, 열린 가족 공간 3, 구성원 3, 장보기 2, 냉장고 4, 알림 8, 집안일 회차 521(완료 3, 예정 517, 넘어감 1). 점검 46개 모두 true.
- **덤프**: 받지 않았다. 새 표 둘과 함수를 더하는 트랜잭션 둘이고, 있던 행은 바꾸지 않는다.
- **적용과 직후 점검**(KST): 51번은 16:24:58에 `Success. No rows returned`를 확인했고 `s24m_catalog_ok=true`, 점검 47개 모두 true(16:25:21)다. 52번은 16:25:58에 확인했고 `s24n_catalog_ok=true`, 점검 48개 모두 true(16:26:21)다. 이력 대조도 모두 일치한다.
- **사후 요약**(16:26:27 KST): 이력 51건(마지막 `20261230000400`). 데이터 수는 모두 그대로다.
- **API 확인**: 새 함수 여섯과 `finish_fridge_item`(새 인자를 넣은 것과 뺀 것)을 로그인 없이 불러 모두 '권한 없음'(`42501`)인 것을 봤다. API가 함수를 찾는다는 뜻이다.
- **정리**: 페이지에 올린 임시 값을 지우고, 조회를 저장하지 않은 채 탭을 닫았다.
- **미검증**: 로그인한 계정으로 자주 사는 것과 버린 음식을 써 보는 것, 실기기, Advisor(다시 실행하지 않았다).

### 운영자 정정 (2026-12-21, 나이 답 하나)

- **까닭**: 사용자가 만 14세 이상인데 카카오 로그인 직후 '보호자 동의가 필요해요' 화면이 뜬다고 알렸다. 읽기 전용 조회로 보니 그 계정의 답이 14:31:31 KST에 `UNDER_14`로 저장돼 있었다. 나란히 놓인 선택지를 잘못 누른 것으로 보인다. 그대로 두면 기한(12-28 14:31 KST)이 지나 12-29 03:30 KST 정리에서 계정이 지워진다.
- **승인**: 사용자 "응 둘 다 해줘"(2026-12-21). 이 계정의 답을 '만 14세 이상'으로 고치는 일과, 앱에서 '만 14세 미만'을 고를 때 한 번 더 묻는 단계를 더하는 일에 대한 답이다.
- **방법**: [가구 데이터 계약](HOUSEHOLD_DB.md)의 '나이 답 바로잡기(운영자)' 절차대로 했다. 대상은 답한 시각(그 1초)·동의 없음·탈퇴 대기 없음·카카오 연결로 좁혔다. 맞는 계정이 정확히 하나일 때만 `age_group`을 `AT_LEAST_14`로 바꾸는 `DO` 문이다. 사용자 id·이메일은 쓰지 않았다.
- **리허설**(PGlite, 1~32 적용, 임시 `auth.identities`): 3/3 통과. 한 계정만 바뀌고 답한 시각·동의는 그대로였으며, `get_my_age_group`이 `AT_LEAST_14`와 `delete_after` null을 돌려줬다. 두 계정이 맞거나 맞는 계정이 없거나 탈퇴 대기 행이 있으면 중단하고 아무것도 바꾸지 않았다.
- **사전 확인**(읽기 전용): 조건에 맞는 계정 1, `UNDER_14` 1, `AT_LEAST_14` 0, `UNDER_14`의 탈퇴 대기 0, 동의 기록 0, 프로필 3.
- **정정**(14:38:46 KST): `Success. No rows returned`. 답한 시각은 그대로 뒀다(표 제약: 답과 시각은 둘 다 있거나 둘 다 없다).
- **사후 확인**(읽기 전용): 그 계정은 `AT_LEAST_14`, 동의 없음, 탈퇴 대기 없음, 가족 공간 1이다. 다른 두 계정은 그대로 답 전이다. 편집기를 비웠다.
- **앱 확인**(읽기만, 14:50 KST대): 로컬 개발 서버의 사용자 로그인 세션을 새 탭으로 열자 '나이 확인'·'보호자 동의가 필요해요' 없이 홈이 열렸다. 아무것도 누르지 않고 탭을 닫았다. 실기기는 미검증이다.

## 3. Edge Function·비밀·예약 실행

마이그레이션을 다 적용한 뒤에 한다. 명령은 각 계약 문서에 있다(값 없이).

| 함수 | 필요한 비밀 | 예약 | 명령·관측 |
| --- | --- | --- | --- |
| `photo-cleanup` | `PHOTO_CLEANUP_SECRET`(헤더 `x-cleanup-secret`) | 하루 1회(pg_cron+pg_net, Vault `photo_cleanup_secret`). 운영: 매일 04:00 KST | [물건 계약](ITEM_DB.md)의 정리 작업 절 |
| `notification-worker` | `NOTIFICATION_WORKER_SECRET`(헤더 `x-worker-secret`), Expo 보안 푸시를 켜면 `EXPO_ACCESS_TOKEN` | 1분마다(pg_cron+pg_net, Vault `notification_worker_secret`). 운영: 2026-12-15부터 | [알림 계약](NOTIFICATION_DB.md)의 운영 명령 절 |
| `naver-oauth` | `NAVER_CLIENT_ID`·`NAVER_CLIENT_SECRET`(네이버 앱), `NAVER_BRIDGE_KEY`(32바이트 base64) | 없음(네이버 로그인 때 브라우저·Auth 서버가 부름) | [소셜 로그인](SOCIAL_AUTH.md)의 변환 함수 절 |
| `account-purge` | `ACCOUNT_PURGE_SECRET`(헤더 `x-purge-secret`) | 하루 1회(pg_cron+pg_net, Vault `account_purge_secret`). 운영: 매일 03:30 KST | [탈퇴 계약](ACCOUNT_DELETION.md)의 정리 함수 절 |
| `receipt-reader` | `ANTHROPIC_API_KEY`(Claude Console의 키). 다른 모델을 쓰려면 `RECEIPT_MODEL` | 없음(앱이 영수증을 읽을 때 부름) | [냉장고 계약](FRIDGE_DB.md)의 '영수증 읽기' 절과 서버 적용 전 조건. 2026-12-30에 배포했다(아래 배포 기록). 실제 영수증은 아직 읽어 보지 않았다 |

- `notification-worker`는 S23-D에서 고마워요 푸시 문구(`THANKS`)가 더해졌고, S23-F에서 이름을 숨긴 만료일의 문구가 `일정 알림`·`확인할 일정이 있어요.`로 바뀌었다(가족 생일일 수 있어서). S23-J-B에서는 일요일 저녁의 주간 가족 소식 단계(`queue_family_news`)와 그 문구(`주간 가족 소식`)가 더해졌다. 34번 마이그레이션보다 **먼저** 다시 배포한다(지금 프로젝트는 2026-12-28에 했다, 아래 배포 기록). 새 worker는 34번이 없는 서버에서 지금과 똑같이 돈다([고마워요 계약](THANKS_DB.md)의 서버 적용 전 조건). 41번이 없는 서버에서는 소식 단계를 건너뛴다. S23-J-B가 병합되기 전에 배포했다면 그 판에는 소식 단계가 없으므로 41번 다음에 한 번 더 배포한다. S24-B-B에서는 매일 아침의 냉장고 단계(`queue_fridge_alerts`)와 그 문구(`소비기한 알림`)가 더해졌다. 지금 프로젝트에는 2026-12-29에 배포했다(아래 배포 기록). 45번이 없는 서버에서는 이 단계만 건너뛴다. S24-J-A에서는 냉장고 푸시의 문구가 `냉장고 알림`·`오늘까지 먹는 게 좋아요: …`로 바뀌었다. 48번보다 **먼저** 다시 배포한다(지금 프로젝트는 2026-12-30에 했다, 아래 배포 기록).
- 다섯 함수 모두 `supabase/config.toml`에서 `verify_jwt=false`다.
  - `photo-cleanup`·`notification-worker`·`account-purge`는 자기 비밀 헤더를 직접 확인한다. `POST`가 아니거나 헤더가 틀리면 403을 돌려준다.
  - `naver-oauth`는 경로마다 Supabase Auth 콜백·네이버 클라이언트 비밀·봉인 값을 확인한다.
  - `receipt-reader`는 앱이 로그인한 사람으로 부른다. 받은 로그인으로 데이터베이스(`begin_receipt_read`)를 먼저 부르고, 맞을 때만 사진을 읽는다. 플랫폼의 검사는 켜지 않는다: 대시보드의 이름이 'Verify JWT with legacy secret'이고, 새 서명 키의 로그인을 받는지 Supabase 문서끼리 말이 다르다([401 안내](https://supabase.com/docs/guides/troubleshooting/edge-function-401-error-response)는 끄라고 한다).
  - 비밀을 정하지 않고 배포하면 503(설정 안 됨)을 돌려주고 아무것도 처리하지 않는다.
- `SUPABASE_URL`·`SUPABASE_ANON_KEY`·`SUPABASE_SERVICE_ROLE_KEY`는 Edge 런타임이 준다. 앱에는 넣지 않는다.
- 새 환경에서 함수가 비밀과 예약으로 실제로 돌기 전에는 다음과 같다(운영 프로젝트는 2026-12-15부터 돈다).
  - 지운 사진의 파일이 버킷에 남을 수 있다([물건 계약](ITEM_DB.md)).
  - 알림함과 푸시가 생기지 않는다. 앱 안내는 그대로 보인다.
  - 30일이 지난 탈퇴 계정이 지워지지 않고 '삭제 중'으로 남는다(스토어 제출 전 필수).

### 배포 기록 (2026-12-15)

- **승인**: 사용자 "응 함수 배포 진행해"(2026-12-15). 범위는 함수 네 개의 배포다.
  - 비밀·Vault·Cron은 넣지 않았다. 함수 비밀과 Vault에는 같은 값이 들어가야 하는데, 대시보드는 저장한 함수 비밀을 다시 보여 주지 않는다. 그래서 예약을 설정할 때 브라우저 안에서 값을 만들어 두 곳에 함께 넣는다.
- **방식**: Supabase CLI가 없어, 대시보드 Edge Functions 편집기(Via Editor)에서 Claude in Chrome으로 했다.
  - 함수마다 `index.ts`와 모듈 하나(`cleanup.mts`·`worker.mts`·`bridge.mts`·`purge.mts`)를 넣었다.
  - 넣은 내용은 저장소의 LF 원문(`HEAD`)이다. 파일로 페이지에 올리고 SHA-256이 로컬과 같을 때만 편집기에 넣었다(8개 모두 일치). 파일을 바꿔 가며 두 파일 내용이 원문과 같은지도 확인했다.
  - 대시보드 배포는 `config.toml`을 읽지 않는다. 그래서 배포 직후 함수 설정의 'Verify JWT with legacy secret'을 꺼서 `verify_jwt=false`와 맞췄다.
- **결과**(15:10~15:40 KST): 함수마다 배포 1회.
  - 비밀 없이 호출하면 네 함수 모두 503과 함수 자신의 '설정 안 됨' 응답을 돌려준다: `photo cleanup is not configured`, `notification worker is not configured`, `naver login is not configured`(`/authorize`), `account purge is not configured`.
  - 이 응답으로 확인한 것: 함수 코드가 `.mts` 모듈과 함께 올라가 실행됐고, JWT 검증이 꺼졌다(켜져 있으면 401). 비밀이 없어 아무것도 처리하지 않는다.
- **남은 것(건마다 승인)**:
  - 비밀과 예약: 세 함수는 같은 날 했다(아래 예약 실행 기록).
  - `naver-oauth`: 네이버 앱 등록 뒤 `NAVER_CLIENT_ID`·`NAVER_CLIENT_SECRET`·`NAVER_BRIDGE_KEY`를 넣는다.
  - `EXPO_ACCESS_TOKEN`: Expo 보안 푸시를 켤 때만 필요하다.
- **다시 배포할 때**: CLI(`supabase functions deploy <이름>`)는 `config.toml`의 `verify_jwt=false`를 따른다. 대시보드로 다시 배포하면 JWT 설정이 그대로인지 확인한다.

### 배포 기록 (2026-12-28, `notification-worker`)

- **승인**: 34~42번 적용과 함께 받았다(2절 적용 기록). 다른 함수, 비밀, 예약은 바꾸지 않았다.
- **방식**: 2026-12-15와 같다(대시보드 편집기). 배포 전 서버의 `worker.mts`는 저장소의 첫 판과 같았다. `main`의 `index.ts`와 `worker.mts`를 SHA-256이 로컬과 같을 때만 넣었다.
- **결과**(15:15 KST): `Successfully updated edge function`. 배포된 두 파일이 `main`과 같고, JWT 검증은 꺼진 그대로다. 다음 예약 실행(15:16:04 KST)이 200이었다. 34번 전이라 소식 단계만 건너뛰는 상태로 돌았고, 41번 뒤에는 소식 단계도 돈다.
- **이 판에 들어간 것**: 고마워요 문구(S23-D), 이름을 숨긴 일정의 문구(S23-F), 주간 가족 소식(S23-J-B), '집안일'이라는 말(S24-C).
- **미검증**: 실제 푸시(EAS 설치본 필요, S20-C).

### 배포 기록 (2026-12-29, `notification-worker`)

- **승인**: 46번 적용과 함께 받았다(2절 적용 기록). 다른 함수, 비밀, 예약은 바꾸지 않았다.
- **방식**: 2026-12-28과 같다(대시보드 편집기). 배포 전 서버의 두 파일은 2026-12-28에 배포한 판과 같았다. `main`(`fbaf796`)의 `index.ts`와 `worker.mts`를 SHA-256이 로컬과 같을 때만 넣었다. `index.ts`는 전과 같다.
- **결과**(13:28 KST): 배포된 두 파일이 `main`과 같고, JWT 검증은 꺼진 그대로다. 다음 예약 실행(13:29:03 KST)이 200이었고 냉장고 단계가 돌았다: 가족 공간 3곳을 보고, 알릴 음식이 없어 알림은 0건이다. 그 뒤의 실행은 같은 날 다시 보지 않았다(하루 한 번).
- **이 판에 들어간 것**: 소비기한 알림(S24-B-B). 가족 공간의 시계로 매일 오전 9시가 지나면 본다.
- **미검증**: 실제로 나간 소비기한 알림, 실제 푸시(EAS 설치본 필요, S20-C).

### 배포 기록 (2026-12-30, `notification-worker`)

- **승인**: 48번 적용과 함께 받았다(2절 적용 기록). 다른 함수, 비밀, 예약은 바꾸지 않았다.
- **방식**: 2026-12-29와 같다(대시보드 편집기). 배포 전 서버의 두 파일은 2026-12-29에 배포한 판과 같았다. `main`(`315c08c`)의 `index.ts`와 `worker.mts`를 SHA-256이 로컬과 같을 때만 넣었다. `index.ts`는 전과 같다.
- **결과**(09:17 KST): 다시 불러온 두 파일이 `main`과 같고, JWT 검증은 꺼진 그대로다. 다음 예약 실행(09:18:03 KST)이 200이었고 모든 단계가 오류 없이 돌았다. 그 시각에 보낼 것은 없었다.
- **이 판에 들어간 것**: 냉장고 푸시의 문구(S24-J-A). 권장 날짜도 함께 알리므로 '소비기한' 대신 '냉장고 알림', '오늘까지 먹는 게 좋아요: …', '3일 안에 먹는 게 좋아요: …'라고 한다. 하는 일은 같다.
- **미검증**: 새 문구로 실제로 나간 푸시(EAS 설치본 필요, S20-C).

### 배포 기록 (2026-12-30, `receipt-reader`)

- **승인**: 49번 적용과 함께 받았다(2절 적용 기록). 다른 함수와 예약은 바꾸지 않았다. 비밀 `ANTHROPIC_API_KEY`는 사용자가 직접 넣었고, 목록에서 이름만 확인했다.
- **방식**: 대시보드 편집기에서 새 함수로 만들었다. `main`(`315c08c`)의 `index.ts`와 `reader.mts`를 SHA-256이 로컬과 같을 때만 넣었고, 배포한 뒤 다시 불러와 같은 것을 봤다(10:56 KST).
- **본 것**: 함수가 뜬다(`OPTIONS` 204, `GET` 405). 로그인 없는 작은 `POST`는 401이다. Claude API는 한 번도 부르지 않았다.
- **이때는 쓸 수 없었다. 까닭 둘**(둘 다 아래 재배포 기록에서 풀었다):
  1. **'Verify JWT with legacy secret'이 켜져 있다.** 대시보드로 만든 함수는 켜진 채 시작한다. 이 프로젝트의 로그인은 새 서명 키(ES256)로 만들어지고, 켜진 설정은 그런 로그인을 `UNAUTHORIZED_ASYMMETRIC_JWT`(401)로 거절한다. 끄는 것은 보안 설정을 바꾸는 일이라, 배포 승인에 넣지 않고 따로 묻는다.
  2. **사진이 올라오는 동안 거절하면 답이 사라진다.** 1.5MB를 보내고 로그인 없이 부르면 답이 오지 않았다(12초까지 기다려 4번 중 4번. 10KB, 60KB, 300KB, 700KB도 15초까지 오지 않았고 130KB는 왔다). Supabase 플랫폼의 알려진 문제다([edge-runtime #790](https://github.com/supabase/edge-runtime/issues/790), [#737](https://github.com/supabase/edge-runtime/issues/737), 2026-12-30에 둘 다 열려 있었다). 그대로 두면 하루 한도를 넘은 사람은 안내 대신 앱이나 플랫폼이 그만둘 때까지(2분 넘게) 기다리게 된다. 남은 사진을 버리면서 끝까지 받은 뒤 답하도록 고쳤다([냉장고 계약](FRIDGE_DB.md)의 '영수증 읽기' 절).

### 재배포 기록 (2026-12-30, `receipt-reader`)

- **승인**: 사용자가 PR #109와 #110을 병합한 뒤, 고친 판의 재배포와 이 함수의 'Verify JWT with legacy secret'을 끄는 것을 묻는 말에 "응 진행해"라고 했다. 다른 함수의 코드와 설정은 바꾸지 않았다.
- **방식**: 대시보드 편집기. 배포 전 서버의 두 파일은 첫 배포의 판과 같았다. `main`(`093b703`)의 두 파일을 SHA-256이 로컬과 같을 때만 넣었고, 배포한 뒤 다시 불러와 같은 것을 봤다(11:19 KST). 그다음 스위치를 끄고, 다시 불러와 꺼진 것을 봤다(11:20 KST).
- **거절하는 답이 오는지**: 로그인 없이 1바이트~5MB를 여덟 크기로, 1.5MB를 네 번 더 보냈다. 12번 모두 401이 왔다. 고치기 전에는 1.5MB가 4번 중 4번 오지 않았다. 처음 깨어날 때 2.7초, 그 뒤로는 0.1~0.5초였다.
- **플랫폼의 검사 없이도 막는지**: 1.5MB와 함께 서명이 가짜인 로그인, 서명이 없는 로그인, 뜻 없는 글자, 키가 없는 요청은 401, 공개 키를 로그인으로 보낸 것은 502(`42501`, 데이터베이스가 거절), 가구가 없는 것은 400이다. 로그에 Claude를 부른 줄은 없었다.
- **미검증**: 로그인한 사람의 실제 영수증, 키와 잔액이 맞는지, 읽는 정도와 시간과 요금, 하루 한도의 안내가 폰에 나오는 것.

### 예약 실행 기록 (2026-12-15)

- **승인**: 사용자 "응 예약 실행 진행해"(2026-12-15). 범위는 `pg_cron`·`pg_net` 켜기, 비밀 세 개(함수 비밀과 Vault), Cron 세 개다. `naver-oauth`는 네이버 앱 등록이 먼저라 뺐다.
- **방식**: 대시보드(SQL Editor, Edge Functions → Secrets, Integrations → Vault)에서 Claude in Chrome으로 했다. 프로젝트 zipmori main/Production이다. 확장 켜기와 예약은 운영 명령이라 마이그레이션으로 남기지 않는다(로컬 PGlite에는 `pg_cron`·`pg_net`이 없다).
- **사전 점검**(16:30 KST, 읽기만):
  - `pg_cron` 1.6.4와 `pg_net` 0.20.4는 설치할 수 있지만 꺼져 있었다. Vault는 비어 있었다.
  - 탈퇴 대기 계정 0, Storage 파일 0, 푸시 토큰 0, 알림함 0, 처리 안 된 가족 활동 3건.
  - DB 시간대는 UTC다. 그래서 Cron 일정도 UTC로 적는다.
- **확장**: SQL Editor에서 켰다. `pg_cron`은 `pg_catalog`, `pg_net`은 `extensions` 스키마에 있다.

  ```sql
  create extension if not exists pg_cron with schema pg_catalog;
  grant usage on schema cron to postgres;
  grant all privileges on all tables in schema cron to postgres;
  create extension if not exists pg_net with schema extensions;
  ```

- **비밀**: 값은 대화·문서·로그·SQL 어디에도 없다.
  - 값마다 브라우저 안에서 임의 32바이트(base64url 43자)를 만들어, 대시보드 탭의 sessionStorage에만 두었다.
  - Edge Functions → Secrets에 `PHOTO_CLEANUP_SECRET`·`NOTIFICATION_WORKER_SECRET`·`ACCOUNT_PURGE_SECRET`을 저장했다. 화면의 SHA-256 다이제스트가 브라우저에서 계산한 값과 같았다(3개 모두).
  - Integrations → Vault에 같은 값을 `photo_cleanup_secret`·`notification_worker_secret`·`account_purge_secret`으로 넣었다. `vault.decrypted_secrets`의 SHA-256(`extensions.digest`)도 같았다(3개 모두).
  - 비교가 끝난 뒤 sessionStorage에서 값을 지웠다.
  - 비밀 없이 부르면 이제 세 함수 모두 403 `forbidden`이다(16:37 KST, 전에는 503). `naver-oauth`는 그대로 503이다.
  - 비밀을 바꿀 때는 함수 비밀과 Vault를 같은 값으로 함께 바꾼다. 한쪽만 바꾸면 예약 호출이 403이 된다.
- **시험 호출**(16:37:51 KST): SQL에서 Vault 비밀로 함수마다 `net.http_post`를 한 번 불렀다. 모두 200이다.
  - `photo-cleanup`: `{"removed":0,"purged":0,"batches":0,"complete":true}`.
  - `account-purge`: `{"accounts":0,"purged":0,"files":0,"failures":[],"complete":true}`.
  - `notification-worker`: 실행 기록 1번. 가족 활동 3건은 알림 대상 종류(참여·관리자 변경)가 아니라 `ignored`로 표시만 됐다. 푸시 0, 오류 없음.
- **예약**(16:38 KST 등록, `cron.job` 1~3, 모두 active, 실행 사용자 postgres):

  | 작업 | 일정(UTC) | KST | 헤더 · Vault 이름 |
  | --- | --- | --- | --- |
  | `notification-worker` | `* * * * *` | 1분마다 | `x-worker-secret` · `notification_worker_secret` |
  | `account-purge` | `30 18 * * *` | 매일 03:30 | `x-purge-secret` · `account_purge_secret` |
  | `photo-cleanup` | `0 19 * * *` | 매일 04:00 | `x-cleanup-secret` · `photo_cleanup_secret` |

  - 명령은 각 계약 문서의 운영 명령과 같다. `timeout_milliseconds := 30000`만 더했다. 기본값 5초가 지나면 함수가 끝나도 응답 대신 시간 초과로 기록되기 때문이다.
  - 사진 정리 시각(04:00)은 이번에 정했다. 탈퇴 정리 뒤, 사용자가 적은 새벽에 돈다.
- **확인**(16:48:59 KST):
  - `cron.job_run_details` 10/10 `succeeded`(16:39:00~16:48:00, 1분 간격).
  - `net._http_response` 13/13이 200이고 시간 초과가 없다(시험 3, 예약 10).
  - `zipmori_private.notification_runs` 11/11 정상 종료, 오류 없음.
  - 알림함 0, 푸시 작업 0, 남은 가족 활동 0.
- **관측**:

  ```sql
  select jobid, jobname, schedule, active from cron.job order by jobid;
  select jobid, status, return_message, start_time from cron.job_run_details order by start_time desc limit 20;
  select id, status_code, timed_out, error_msg, created from net._http_response order by id desc limit 20;  -- pg_net이 몇 시간 뒤 지운다
  select public.notification_queue_status();
  ```

- **멈춤**: `select cron.unschedule('<작업 이름>');`. 백업을 복원했다면 탈퇴 재적용 전에 `account-purge`부터 멈춘다([탈퇴 계약](ACCOUNT_DELETION.md)의 복원 절차).
- **실행 기록 정리**(2026-12-15 추가, 사용자 "7일 지난 기록 자동 삭제 추가해줘"):
  - `cron.job_run_details`는 pg_cron이 스스로 지우지 않는다. 1분 작업 때문에 하루 약 1,440행씩 쌓이므로 7일이 지난 행을 매일 지운다. `notification_runs`는 worker가 30일이 지난 행을 지운다.
  - `cron.job` 4 `cron-history-cleanup`: `0 20 * * *`(매일 05:00 KST, 사진 정리 뒤), active, 실행 사용자 postgres.

    ```sql
    select cron.schedule('cron-history-cleanup', '0 20 * * *', $$
      delete from cron.job_run_details where end_time < now() - interval '7 days';
    $$);
    ```

  - 등록 전(16:59:31 KST): 기록 21행(64 kB), 모두 성공, 7일 지난 행 0, 끝 시각 없는 행 0.
  - 등록 뒤 같은 삭제를 한 번 직접 돌렸다. 오류 없이 0행이 지워졌고 21행이 남았다.
  - **첫 예약 실행 확인**(2026-12-16 08:32 KST, 읽기 전용 조회):
    - 05:00:00 KST에 `succeeded`, `DELETE 0`이다. 7일 지난 행이 아직 없어서다.
    - 같은 조회에서 다른 예약도 모두 성공이었다. `notification-worker` 954회(12-15 16:39~12-16 08:32, 1분마다 빠짐없음), `account-purge` 03:30 1회, `photo-cleanup` 04:00 1회.
    - 실패·미종료 0, 기록 957행(552 kB). `net._http_response` 362건 모두 200, 시간 초과 없음.
    - 실제로 행이 지워지는지는 7일이 지난 2026-12-23 05:00 KST 실행부터 확인할 수 있다.
  - 끝 시각이 없는 행(멈춘 실행)은 지우지 않는다. 그런 행이 보이면 따로 확인한다.
- **남은 것**:
  - 실제 처리는 아직 확인하지 않았다. 대상이 없었기 때문이다(푸시 토큰·탈퇴 대기·지운 사진 0). 다음은 대상이 생긴 뒤 확인한다: 실제 푸시(기기 토큰·EAS projectId·FCM/APNs), 30일이 지난 탈퇴 정리와 Storage·Auth 삭제, 지운 사진 파일 정리.
  - 대시보드에 Supabase 정기 점검 예고가 있다(12월 15일 23:15~16일 00:15, 대시보드 표시 시각). 점검 중 실행이 실패하면 알림은 다음 1분 실행이 이어서 처리한다. 하루 1회 작업은 다음 날 실행이 처리한다.

## 4. Auth 설정

| 항목 | 지금 | 베타·운영 전 |
| --- | --- | --- |
| 비밀번호 최소 길이 | **10**(2026-12-15 사용자 승인, QA-03). 앱도 가입·복구에서 10~128자를 검사한다. 문자 조건은 기본값(없음) | 새 프로젝트도 10으로. 9자 가입 거절은 실제 요청으로 확인한다 |
| 유출 비밀번호 보호 | 꺼짐. 2026-12-15 켜려 했으나 'Pro 플랜 이상에서만' 저장된다는 오류로 거절됐다 | Pro 이상으로 올리면 켠다. 켜기 전에 앱 안내 문구를 고친다(아래) |
| Redirect URL | 개발 프로젝트에 `http://localhost:8081/reset-password` 한 건. Site URL `http://localhost:3000` | 환경마다 앱 scheme의 `zipmori://reset-password`·`zipmori://auth-callback`과 웹 주소(`/reset-password`·`/auth-callback`)만 등록. 넓은 wildcard는 쓰지 않는다([복구 계약](AUTH_RECOVERY.md), [소셜 로그인](SOCIAL_AUTH.md)) |
| 메일 발송 | 사용자 지정 SMTP 꺼짐(기본 발송). 기본 발송은 프로젝트 팀원 주소에만, 1시간에 2통까지 보낸다(Supabase 문서 'Send emails with custom SMTP', 2026-12-22 확인). 그래서 지금은 다른 사람에게 가입 확인·비밀번호 재설정 메일이 가지 않는다. 운영은 **Resend**로 바꾸기로 했다(사용자 2026-12-21, 계정 있음). 발신 도메인이 아직 없어, 사용자가 도메인을 산 뒤 연결한다(2026-12-22) | **다른 사람이 쓰기 전에 필수.** Resend는 내가 가진 도메인을 인증해야 보낸다(`github.io`는 쓸 수 없음). 사용자가 한다: Resend에 발신 도메인 등록·DNS 인증(이때 발송 지역을 고름, 한국과 가까운 곳은 도쿄) → API 키 만들기 → Supabase Authentication의 SMTP 설정에 호스트 `smtp.resend.com`, 포트 465, 사용자 `resend`, 비밀번호 칸에 API 키, 발신 주소는 인증한 도메인의 주소. 키는 문서·채팅에 남기지 않는다. 그 뒤 가입 확인·비밀번호 재설정 메일이 실제로 오는지와 템플릿을 확인하고, 처리방침 7절의 발송 지역을 채운다 |
| 소셜 로그인 | 2026-12-18 사용자가 대시보드에서 켬: Google·카카오 제공자, 네이버 사용자 지정 제공자(`custom:naver`, OAuth2), `naver-oauth` 함수 비밀 세 개. 읽기 전용 요청으로 세 제공자가 각 로그인 화면으로 보내는 것과 Client ID 일치를 확인했다. 웹 개발 서버에서 네이버·Google·카카오 로그인 왕복은 사용자가 성공을 알렸다(카카오는 설정을 다시 한 뒤). 앱(폰)은 미확인이고 `zipmori://auth-callback` 등록이 먼저 필요하다 | Google·카카오 제공자, 네이버 사용자 지정 제공자(`custom:naver`), 제공자 앱 등록, 앱 변수 `EXPO_PUBLIC_AUTH_PROVIDERS`([소셜 로그인](SOCIAL_AUTH.md) 외부 설정 순서, 승인 필요) |
| 로그인 연결 | manual linking 꺼짐(기본) | SET-003 '로그인 방법'의 연결하기를 쓰려면 켠다 |
| 동의 기록 | 앱이 가입 때(소셜은 가입 마무리에서) 두 동의를 받고 시각만 계정 메타데이터 `zipmori_terms_agreed_at`에 남김. 문서 버전은 없음 | 약관·개인정보 문서와 함께 보관 방식 결정(임시 가정) |

- 유출 비밀번호 보호를 켜면, Auth가 알려진 비밀번호를 `weak_password`(이유 `pwned`)로 거절한다. 지금 앱은 가입에서 이 오류를 '10~128자로 입력해 주세요'로 안내해 이유와 맞지 않는다. 켜기 전에 가입·복구 안내를 이유에 맞게 고친다.
- 최소 길이 10은 가입과 비밀번호 변경에만 적용된다. 이전 규칙(6자)으로 만든 계정도 로그인할 수 있어야 한다(앱도 로그인에서는 길이를 묻지 않는다. 실제 로그인으로는 확인하지 않았다).

## 5. 앱 빌드와 푸시

- 필요한 외부 준비: Expo(EAS) 프로젝트 ID, iOS 배포 인증서·APNs 키, Android FCM 설정, 앱 식별자, 아이콘·스플래시, 스토어 계정. 모두 사용자 계정이 필요하다.
- 권한 문구: 사진 보관함·카메라는 `app.json`의 `expo-image-picker` 설정에 있다. 마이크는 쓰지 않는다. 알림 권한은 사용자가 알림 설정에서 푸시를 켤 때만 묻고, 앱 시작 때는 묻지 않는다(S17). 위치·연락처는 쓰지 않는다.
- **빌드 프로필**(`eas.json`): `preview`(내부 배포)와 `production`(스토어) 두 개다.
  - 빌드 번호는 EAS가 관리한다(`appVersionSource: remote`, 운영은 `autoIncrement`). 사용자에게 보이는 버전은 `app.json`의 `version`이다.
  - development build 프로필은 없다. `expo-dev-client`를 설치하면 `npm start`가 Expo Go 대신 development build로 열린다(Expo Go는 `--go`). 그래서 설치 여부는 기기 검증 방식과 함께 정한다. 실기기 확인은 `preview` 빌드로도 할 수 있다.
- **SecureStore**: `expo-secure-store` 플러그인을 `faceIDPermission: false`로 넣었다.
  - 생체 인증을 쓰지 않으므로 iOS Face ID 문구가 없다.
  - Android 자동 백업에서 SecureStore 값(로그인 세션, 고른 가구, 푸시 토큰, 달력 점 색)을 뺀다. 다른 기기로 복원된 암호화 값은 풀 수 없기 때문이다. 복원한 기기에서는 다시 로그인한다.
- **Android 권한**(2026-12-14 `expo config --type introspect`의 앱 manifest 기준):
  - INTERNET, VIBRATE, READ/WRITE_EXTERNAL_STORAGE(Android 12 이하), SYSTEM_ALERT_WINDOW가 있다. RECORD_AUDIO는 제거 표시(`tools:node="remove"`)다.
  - 라이브러리 manifest(알림 권한 등)는 빌드 때 합쳐진다. 최종 목록은 빌드 결과에서 확인한다.
  - SYSTEM_ALERT_WINDOW는 Expo 기본 템플릿에서 오며 앱은 쓰지 않는다. 스토어 제출 전에 `preview` 빌드로 `android.blockedPermissions`로 막을지 확인한다.
- **오픈소스 고지**(S21-P): 계정 설정의 '오픈소스 라이선스'. 의존성을 바꾸면 `npm.cmd run notices`로 다시 만든다(안 하면 `check` 실패). 고지만 요구하는 허용형이 아닌 라이선스(GPL·LGPL·AGPL·MPL 등)가 들어오면 `check`가 실패한다. 결정 기록 S21-Q대로 의무를 확인하고 정한다. CocoaPods·Gradle이 더하는 네이티브 라이브러리는 이 목록에 없으므로, 설치할 빌드를 만들 때 iOS·Android 빌드 결과의 의존성 목록에서 확인해 더한다.
- 빌드 전 로컬 확인: `npm.cmd run check`와 `npm.cmd run export:all`이 종료 코드 0이어야 한다([개발 하네스](DEVELOPMENT_HARNESS.md)). export는 JS 번들만 만들므로 설치 가능한 빌드의 확인을 대신하지 않는다.
- 설치 후보 확인(S20 완료 조건): 로그인, 초대, 소모품 교체, 비공개 만료일, 푸시 수신과 열기, 비밀번호 복구. [QA seed](QA_SEED.md)의 실기기 표로 확인하고 결과를 [QA 보고서](QA_REPORT.md)에 남긴다.

## 6. 백업과 복원

- 데이터베이스: 백업은 **프로젝트 플랜의 기본 자동 백업**을 쓴다(사용자 확정 2026-12-15, 나중에 바꿀 수 있음). Supabase 문서 기준 일일 백업은 Pro 7일·Team 14일·Enterprise 최대 30일이고, Free 플랜은 자동 백업이 없다. 시점 복구(PITR, 7·14·28일)를 켜면 일일 백업 대신 그 기간이 된다. 운영 프로젝트는 지금 **Free 플랜**(서버 지역 뭄바이)이라 자동 백업이 없다(사용자 확인 2026-12-15). 출시 전에 플랜을 다시 정하고, 바꾸면 이 절과 처리방침을 고친다. 플랜이나 PITR을 바꾸면 개인정보 처리방침의 백업 기간도 함께 고친다. 복원은 같은 프로젝트의 DB 전체를 덮는다. 지금 데이터를 남기려면 새 프로젝트에 먼저 복원한다. 마이그레이션을 적용하기 전에는 수동 덤프를 받아 둔다(예: `supabase db dump`로 스키마·데이터를 따로, 접속 정보는 명령줄 기록에 남기지 않는다).
- Storage: 비공개 버킷의 파일(물건·장소 사진 `item-photos`, 프로필 사진 `profile-photos`, 가족 공간 대표 사진 `household-photos`)은 DB 덤프에 들어 있지 않다. 파일 백업 방식을 따로 정한다.
- 복원 연습: 운영 전에 베타 백업을 새 프로젝트에 복원하고 2절의 점검 SQL 전체, [QA seed](QA_SEED.md) 확인 SQL, 로그인·목록 조회로 확인한다. 결과는 이 절에 적는다(아직 하지 않음).
- 탈퇴(D-08, S18-D): 요청 30일 뒤 `account-purge`가 계정과 그 계정만의 데이터·파일을 지운다. 이미 받은 DB 백업에는 플랜의 백업 보관 기간 동안 남는다. Supabase 백업에는 Storage 파일이 없어 지운 사진은 복원해도 돌아오지 않는다(따로 파일 백업을 두면 그 기간 동안 남는다). 실제 보관 기간과 이 사실을 개인정보 처리방침에 적는다([처리방침 초안](PRIVACY_POLICY_DRAFT.md) 3절. 지금은 Free 플랜이라 '자동 백업을 두지 않음'으로 적었다). 백업을 복원하면 Auth를 포함한 DB가 백업 시점으로 돌아가 그 뒤의 탈퇴 요청·복구·삭제가 사라진다. 그래서 탈퇴 단계마다 계정 ID와 시각만 담은 **탈퇴 처리 기록**을 35일 남기고, 복원 전에 내려받아 복원 뒤 다시 적용한다(S18-E, 사용자 확정 2026-12-15). 절차와 규칙은 [탈퇴 계약](ACCOUNT_DELETION.md)의 '탈퇴 처리 기록과 백업 복원'을 따른다. 복원 시점과 범위, 재적용 결과(개수)는 운영 기록에 적는다.

## 7. 알림 장애 대응

1. 상태 보기: SQL Editor에서 `select public.notification_queue_status();`. 밀린 예약 수, 가장 오래된 예약 시각, 임대가 끝난 푸시 수, 최근 하루 실패 수, 마지막 실행 시각과 오류가 나온다.
2. 실행 기록: `zipmori_private.notification_runs`의 최근 행(건수와 오류만, 토큰·제목·사람 없음).
3. 멈춤: `select cron.unschedule('notification-worker');`. 다시 켤 때는 [알림 계약](NOTIFICATION_DB.md)의 예약 명령을 쓴다.
4. 복구 동작: 멈췄다 돌아오면 임대가 끝난 작업을 최대 5번까지 다시 보낸다. 가구 날짜가 지난 예약은 `EXPIRED`, 하루 지난 푸시는 `STALE`로 버린다. 지난 알림을 몰아서 보내지 않는다.
5. 푸시만 실패할 때: Expo 상태와 `EXPO_ACCESS_TOKEN`(보안 푸시를 켰을 때)을 확인한다. 알림함 행은 푸시와 상관없이 남는다.

## 8. 로그와 오류 수집

- 앱: 콘솔 로그와 오류 수집 도구가 없다. 오류는 화면 안내로만 보인다. 오류 수집 도구(서비스와 계정)는 **사용자 확인 필요**다. 도입하면 이메일, 토큰, 초대 링크, 물건·할 일 제목을 보내지 않도록 걸러야 한다(D-12).
- 서버: Edge Function 로그는 Supabase 대시보드에서 본다. worker 실행 기록은 7절, 사진 정리 결과는 함수 응답의 건수로 본다.
- 데이터베이스 오류 코드는 계약 문서에 있다(`22023`, `42501`, `PT404`, `PT409` 등).

## 9. 릴리스 체크리스트

| 단계 | 확인 | 상태 |
| --- | --- | --- |
| 코드 | `check`·`export:all` 종료 코드 0, 열린 PR 병합(사용자) | 로컬 통과(PROJECT_STATE 기준), 병합은 사용자 |
| 서버 | 2절 6~23 적용과 점검 true, 3절 함수·비밀·예약, 4절 Auth | 6~23 적용·점검, 함수 4개 배포, 세 함수 비밀·예약, 최소 길이 10(모두 2026-12-15). `naver-oauth` 비밀과 유출 비밀번호 보호(Pro 필요)는 남음 |
| 데이터 | 베타에 QA seed와 확인 16행 ok, 정리 | 미실행 |
| 앱 | 환경별 이름·식별자 규칙·빌드 프로필(1·5절), 식별자 값·아이콘·EAS 프로젝트·푸시 자격 증명, 설치 후보 빌드 | 설정·검사 로컬 준비(S20-B). 값·계정·빌드는 미준비(사용자 확인·계정 필요) |
| 실기기 | QA seed 실기기 표 전체, Android·iOS 각각 | 미실행 |
| 문서 | 약관·개인정보 주소(`EXPO_PUBLIC_TERMS_URL`·`EXPO_PUBLIC_PRIVACY_URL`), 동의 기록 방식. 처리방침은 [초안](PRIVACY_POLICY_DRAFT.md)의 빈칸을 채워 게시한다(S18-F). 이용약관도 [초안](TERMS_DRAFT.md)의 빈칸을 채워 게시한다(S18-H). 변경 공지는 게시 페이지, 불리한 변경은 등록한 이메일과 앱 안 공지(2026-12-21 확정) | 게시할 쪽을 만드는 스크립트와 손으로 실행하는 Pages 배포는 준비(S18-M, 11절). 빈칸 26개 중 20개를 채웠다(2026-12-21). 남은 6개(시행일 2, Resend 발송 지역, 3절 ④, 9절 2)를 채우고, Resend 메일 전환(4절)과 앱 안 공지(S18-N)를 마친 뒤 게시 승인을 받는다 |
| 오픈소스 고지 | 앱에 들어가는 npm 패키지의 저작권 표시·라이선스 전문(S21-P), 빌드에 더해지는 네이티브 라이브러리 | npm 패키지 112개 로컬 완료, 모두 허용형 라이선스(S21-Q, 2026-12-21). 네이티브 라이브러리는 빌드 뒤 확인 |
| 만 14세 미만 | 아동도 가입하는 가족 앱(사용자 확정 2026-12-15). 법정대리인 동의 절차(확인 방법은 시행령 제17조의2) | 방식 A(가구 안 보호자 승인) 구현(S18-L-A~C), 31·32번 서버 적용(2026-12-21). 실제 아이 계정 흐름·7일 정리·법률 검토는 미검증 |
| 스토어 | 계정 삭제(D-08 확정, S18-D 로컬 구현), 소셜 로그인(D-03 확정, S18-C 로컬 구현), 개인정보 표기, 심사용 계정 | `account-purge`는 2026-12-15부터 매일 돈다. 실제 30일 정리는 대상이 없어 미검증. 제출 전 각 스토어의 최신 공식 요구사항으로 다시 확인 |

## 10. 알려진 한계 (2026-12-14)

- 앱 안 탈퇴(S18-D)는 로컬 테스트만 했다(22·23번 마이그레이션은 2026-12-15 서버에 적용·점검). `account-purge`의 배포·비밀·예약은 2026-12-15에 했지만, 실제 재로그인·삭제, 백업 복원 뒤 탈퇴 기록 재적용(S18-E)은 미검증이다. 계정을 만드는 앱은 스토어 심사에서 앱 안 계정 삭제를 요구받을 수 있으므로, 이것들을 확인하기 전에는 스토어 제출을 하지 않는다.
- 웹에서는 소셜 로그인만 있는 계정이 탈퇴 화면에서 다시 로그인할 수 없다. 로그아웃 뒤 다시 로그인하고 10분 안에 탈퇴하도록 안내한다([탈퇴 계약](ACCOUNT_DELETION.md)).
- 소셜 로그인(S18-C)은 로컬 테스트만 했다. 제공자 설정·`naver-oauth` 배포·실제 왕복은 미검증이다. 네이버는 Supabase 사용자 지정 도메인을 쓰면 함수 수정이 필요하다([소셜 로그인](SOCIAL_AUTH.md)).
- 실제 서버에서 세 함수가 예약대로 돈다(2026-12-15). 다만 처리할 대상이 아직 없어(푸시 토큰·탈퇴 대기·지운 사진 0) 실제 발송·삭제는 확인하지 않았다. `naver-oauth`는 비밀이 없어 503이다. Android·iOS 실기기, 실제 JWT, 별도 세션 경쟁, 푸시 실발송을 확인하지 않았다([QA 보고서](QA_REPORT.md) 미검증).
- 오류 수집 도구가 없다(8절).
- 환경마다 scheme이 같다(`zipmori`).
  - 개발·베타·운영 앱을 한 기기에 함께 설치하면 초대·복구 링크를 어느 앱이 열지 OS가 정한다.
  - 베타 초대 링크를 운영 앱이 열면 서버가 달라 참여할 수 없다.
  - 환경별 scheme이 필요하면 초대 링크 생성·해석(`src/features/household/inviteLinks.ts`)과 Auth redirect 허용 목록을 함께 바꾼다.

## 11. 약관·처리방침 게시 (GitHub Pages, S18-M)

게시 위치는 GitHub Pages다(사용자 확정 2026-12-21). 게시는 외부 공개라 사용자 승인 뒤에만 한다. 아직 게시하지 않았다.

1. 빈칸 채우기: [처리방침 초안](PRIVACY_POLICY_DRAFT.md)과 [약관 초안](TERMS_DRAFT.md)의 `[채울 것: …]`을 모두 채운다. `npm.cmd run policies`가 남은 빈칸을 파일·줄과 함께 보인다. 하나라도 남으면 아무것도 만들지 않는다.
   - 게시 전 조건: 처리방침 7절과 맞게 Auth 메일을 Resend로 바꾼다(4절). 사용자는 2026-12-22 게시를 승인했고, 도메인을 사서 Resend를 연결한 뒤 게시하기로 했다. 약관 3조 ③의 '앱 안 공지'는 S18-N으로 앱에 있다. 33번 마이그레이션은 2026-12-22 서버에 적용했다([앱 안 공지 계약](APP_NOTICE_DB.md)).
2. 미리보기: `npm.cmd run policies:preview`로 `dist-policies/`를 만들어 연다. 빈칸이 표시되고 모든 쪽에 '게시 전 미리보기' 띠가 붙는다. 이 출력은 게시하지 않는다.
3. 확인: 빈칸을 채운 뒤 `npm.cmd run policies`가 종료 코드 0인지 보고 세 쪽(목록·처리방침·약관)을 읽는다. 법률 검토를 받는다면 이 출력으로 받는다.
4. 사용자 승인 뒤 Pages 켜기: 저장소 Settings → Pages → Build and deployment의 Source를 'GitHub Actions'로 한다. `docs/` 폴더나 브랜치를 출처로 쓰지 않는다(내부 문서가 모두 게시됨).
5. 게시: Actions → `Publish terms and privacy (GitHub Pages)` → Run workflow(`main`). 손으로만 실행된다. 빈칸이 남았으면 빌드 단계에서 멈추고 아무것도 올리지 않는다.
6. 주소 확인: `https://bomimee.github.io/zipmori/privacy/`·`https://bomimee.github.io/zipmori/terms/`가 https로 열리는지 본다.
7. 앱 연결: 두 주소를 환경별 `EXPO_PUBLIC_PRIVACY_URL`·`EXPO_PUBLIC_TERMS_URL`에 넣고 빌드한다. 계정 설정의 '약관과 정책'에서 열리는지 본다.
8. 고칠 때: 초안을 고쳐 병합한 뒤 5를 다시 한다. Pages에는 마지막 판만 남는다. 처리방침은 시행일과 변경 공지(13절)를 함께 고친다.

- 쪽은 스크립트·외부 글꼴·그림 없이 콘텐츠 보안 정책으로 바깥 요청을 막는다. 쿠키도 없다. GitHub는 Pages 방문자의 IP 주소를 보안 목적으로 기록한다.
- 기록: 게시한 날, 실행 번호, 주소, 확인 결과를 이 절에 적는다.
