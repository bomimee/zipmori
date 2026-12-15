# 집모리 QA 보고서 (S19)

S19의 회귀·베타 준비 기록이다. **자동 검사 통과는 로컬 결과이며 실기기·실제 서버 통과가 아니다.** 실제로 확인하지 않은 플랫폼·서버 항목은 아래 '미검증'에 따로 적고 통과로 표시하지 않는다. 원본 30화면·204필드·170이벤트의 구현 상태는 [화면·필드·이벤트 추적표](QA_TRACE.md)(S19-B)에 있다.

## 실행 환경 (S19-A, 2026-12-11)

| 항목 | 값 |
| --- | --- |
| 실행일 | 2026-12-11 (KST) |
| 기기 | Windows 11 Pro 개발 PC 한 대. Android·iOS 실기기·에뮬레이터 없음 |
| 런타임 | Node 24.20.0, Expo SDK 58 (`expo ~58.0.25`), React Native 0.88.1, React 19.3.0, TypeScript ~6.0.3 |
| 앱 테스트 | Jest ~30.5.2 + jest-expo ~58.0.14 + React Native Testing Library ^14.1.0. 실제 React Native Reusables 요소를 렌더하고 Supabase API·기기 모듈만 가짜로 바꾼다 |
| DB 테스트 | PGlite 0.3.15(PostgreSQL 17)에 `supabase/migrations` 전체와 테스트 스텁(`supabase/fixtures`)을 적용하고 `node --test`로 실행한다. 사용자는 합성 UUID 네 명(owner·outsider·member·guest), 가구·데이터는 테스트마다 새로 만든다 |
| 번들 | `npm.cmd run export:all`(web·iOS·Android JS 번들). 네이티브 빌드·설치가 아니다 |
| 서버 | 실제 Supabase에는 S05(000100~000400)와 S06(`20261211000100`)만 적용되어 있다. 이 보고서의 S07 이후 결과는 로컬 PGlite 결과다 |

### 실행 명령과 결과

| 명령 | 결과 |
| --- | --- |
| `npm.cmd run check` (typecheck·lint·test·test:harness·test:db) | 2026-12-11 22:24~22:26 KST 종료 코드 0: typecheck·lint 통과, 앱 59 suites/312 tests, 하네스 4, DB 103 (S19-A 기준) |
| `npm.cmd run export:all` | 종료 코드 0: web 43·Android 1·iOS 1 번들 (JS 번들만) |
| `npm.cmd run check` (S19-B) | 2026-12-11 22:50~22:53 KST 종료 코드 0: typecheck·lint 통과, 앱 59 suites/319 tests, 하네스 7(추적표 검사 3 포함), DB 103 |
| `npm.cmd run export:all` (S19-B) | 종료 코드 0: web 43·Android 1·iOS 1 번들 (JS 번들만) |
| `npm.cmd run check` (S19-C) | 2026-12-11 23:02~23:05 KST 종료 코드 0: typecheck·lint 통과, 앱 59 suites/319 tests, 하네스 7, DB 107(QA seed 4 포함). 앱 코드 변경이 없어 export는 S19-B 결과를 쓴다 |
| `npm.cmd run check` (S19-D) | 2026-12-11 23:17~23:20 KST 종료 코드 0: typecheck·lint 통과, 앱 60 suites/324 tests, 하네스 7, DB 110(연관 할 일 3 포함) |
| `npm.cmd run export:all` (S19-D) | 2026-12-11 23:20~23:21 KST 종료 코드 0: web 43·Android 1·iOS 1 번들 (JS 번들만) |

재현: 저장소를 받은 뒤 `npm ci`, 위 두 명령. 환경 변수·실제 계정은 필요 없다(DB 테스트는 PGlite, 앱 테스트는 가짜 API). 실기기·개발 서버 QA에 쓸 같은 데이터는 [QA seed](QA_SEED.md)(S19-C)로 만들고 확인·정리한다. 한 TC만 다시 볼 때는 `npx.cmd jest -t "TC-0NN"` 또는 `node --test --test-name-pattern "TC-0NN" scripts/<영역>-db.test.mjs`.

## 기본 TC-001~020

| TC | 화면 | 시나리오 → 기대 | 자동 검증(로컬) | 결과 | 실제 환경 |
| --- | --- | --- | --- | --- | --- |
| TC-001 | COM-001 | 정상 로그인 → 홈 진입 | 앱 경로 `household-entry`(로그인→가구 확인→홈), `AuthScreen` | 통과 | 2026-11-23 실제 Auth 로그인 HTTP 200(API). 실기기 앱 로그인 미검증 |
| TC-002 | COM-002 | 유효 초대 코드 참여 → 멤버십 생성 | DB `household-db`(코드 참여·활성 멤버십 1개·재시도 영수증), 앱 `FamilyScreen`(코드 참여·제한 후 재시도), `invite-route`, `household-entry` | 통과 | 서버에 적용됨(S05-G). 실제 두 계정 참여(S05-G-C) 미검증 |
| TC-003 | ITM-002 | 이름·장소만 물건 등록 → 저장 | DB `item-db`, 앱 `ItemScreens` | 통과 | 서버 미적용 |
| TC-004 | ITM-002 | 장소 없이 저장 → 필수값 오류 | DB `item-db`, 앱 `items`·`ItemScreens` | 통과 | 서버 미적용 |
| TC-005 | LOC-002 | 자손을 상위 장소로 → 순환 차단 | DB `location-db` | 통과 | 서버 적용·점검 SQL true(S06). 실제 JWT 미검증 |
| TC-006 | ITM-004 | 10개 일괄 저장 → 같은 상자에 10건 | DB `batch-db`, `scenario-db` 3, 앱 `BoxBatch` | 통과 | 서버 미적용 |
| TC-007 | LOC-003 | 상자 이동 → 물건 경로 자동 변경 | DB `item-db`, `batch-db`, `scenario-db` 3 | 통과 | 서버 미적용 |
| TC-008 | CNS-002 | 3개월 주기 → 다음 날짜 계산 | DB `consumable-db`, `scenario-db` 1, 앱 `consumables`·`ConsumableScreens` | 통과 | 서버 미적용 |
| TC-009 | CNS-003 | 교체 완료 → 이력+다음 예정일 | DB `consumable-db`, `scenario-db` 1 | 통과 | 서버 미적용 |
| TC-010 | CNS-003 | 동시 완료 요청 → 이력 중복 방지 | DB `consumable-db`(같은 회차 두 번째 거절, 유일 제약) | 통과(단일 세션) | 별도 세션 동시 요청 미검증 |
| TC-011 | TSK-002 | 담당자 2명 → 두 구성원 연결 | DB `task-db` | 통과 | 서버 미적용 |
| TC-012 | TSK-004 | 세부 단계 완료 → 진행률 갱신 | DB `step-db`, 앱 `tasks`·`TaskScreens`·`TaskSteps` | 통과 | 서버 미적용 |
| TC-013 | TSK-005 | 월요일 매주 반복 → 예정 회차 | DB `repeat-db` | 통과 | 서버 미적용·서버 시계 미검증 |
| TC-014 | CAL-001 | 같은 날 다중 유형 → 각 이벤트 표시 | DB `home-calendar-db`, 앱 `CalendarView` | 통과 | 서버 미적용 |
| TC-015 | EXP-002 | 과거 만료일 → 만료됨으로 저장 | DB `deadline-db` | 통과 | 서버 미적용 |
| TC-016 | EXP-003 | 기한 갱신 → 이력과 새 기한 | DB `deadline-db`, `scenario-db` 2 | 통과 | 서버 미적용 |
| TC-017 | FAM-002 | 일반 사용자 관리 접근 → 권한 차단 | DB `household-db`(이름·초대 취소·제거 `42501`), 앱 `FamilyScreen`(관리 버튼 없음·비활성) | 통과 | 서버에 적용됨. 실제 JWT 미검증 |
| TC-018 | COM-003 | 타 그룹 물건 검색 → 결과에서 제외 | DB `search-db`, `scenario-db` 3 | 통과 | 서버 미적용 |
| TC-019 | COM-004 | 완료된 작업의 알림 열기 → 최신 상태 | DB `notification-inbox-db`, `scenario-db` 2, 앱 `notifications`·`NotificationInbox`·`notification-routes`·`devicePush` | 통과 | 서버 미적용, 실제 푸시 미검증 |
| TC-020 | SET-002 | OS 푸시 거부 → 기기 설정 안내 | 앱 `NotificationSettingsView`(거절 상태·설정 이동) | 통과(가짜 기기 모듈) | 실제 OS 권한 창·거절 미검증(development build 필요) |

## 연결 시나리오 (원본 6절)

`scripts/scenario-db.test.mjs`가 화면이 부르는 명령을 순서대로 실행한다.

| 시나리오 | 흐름 | 결과 |
| --- | --- | --- |
| 공기청정기 필터 | 물건·장소 등록 → 3개월 주기 소모품(교체 임박, 홈 교체 예정 1) → 상세(물건·장소·담당·알림 받는 사람) → 관련 물건 담당 할 일 → 담당자가 교체·할 일 완료 → 이력 1건·다음 교체일·홈 0·알림이 다음 교체일로 이동 | 통과 |
| 전월세 계약 | 만료일(담당·2년 반복·알림 30/7/0일) → 지난 30일 알림 제외 → 7일 전 알림이 담당자에게만 → 상세 임박 → 준비 할 일 → 갱신(이력·새 만료일·회차 2) → 알림함은 `DONE` → 새 만료일 알림 | 통과 |
| 정리·이사 | 방 두 개·상자 → 10개 일괄 등록 → 상자 내용물 경로 → 상자를 새 방으로 이동 → 경로가 따라감 → 다른 구성원 검색에 새 위치, 다른 가구 검색에는 없음 | 통과 |

## 추가 위험 영역 (AGENTS.md)

| 영역 | 자동 검증 위치 |
| --- | --- |
| 가구 권한 | `household-db`(두 가구 격리·관리 명령·정원·초대), 각 기능 DB 테스트의 외부인·제거된 구성원 거절, `profile-db`(나가기) |
| 민감 항목 공개 범위 | `deadline-db`(PRIVATE·SELECTED, 관리자 예외 없음), `home-calendar-db`·`search-db`·`activity-db`·`notification-db`(건수·검색·활동·알림에서 제외) |
| 날짜 경계 | `consumable-db`(월말·윤년), `repeat-db`(월말·요일·종료일), `deadline-db`(-1/0/30/31일), `notification-db`(가구 날짜·방해금지 경계) |
| 반복 회차 | `repeat-db`, `home-calendar-db`(회차 채우기) |
| 동시 완료 | `consumable-db`·`deadline-db`·`task-db`(회차·버전·유일 제약, 단일 세션) |
| 알림 중복 | `notification-db`(같은 이벤트 재처리·재시도·임대), `notification-inbox-db`(미루기) |

## 화면·필드·이벤트 추적 (S19-B)

[추적표](QA_TRACE.md)에 원본 ID 374개(필드 204·이벤트 170)마다 구현·변경·미완료와 근거 파일을 적었다. `scripts/qa-trace.test.mjs`(`test:harness`)가 행 수·ID 중복·상태·근거 파일 존재·요약 수를 검사한다.

| 구분 | 구현 | 변경 | 미완료 |
| --- | --- | --- | --- |
| 필드 204 | 182 | 20 | 2 |
| 이벤트 170 | 146 | 24 | 0 |

- **미완료 2**: 약관·개인정보 주소 2(문서 외부 준비). 탈퇴(SET003_BTN_Withdraw)는 S18-D에서 30일 유예 후 삭제로 구현해 변경으로 바꿨다(원본은 즉시 탈퇴, D-08 확정에 따라 유예·복구 추가. 로컬 PGlite·앱 테스트만, 실제 서버·함수·실기기 미검증). 소셜 로그인(COM001_BTN_Social)은 S18-C에서 Google·카카오·네이버로 구현했다(로컬 테스트만, 실제 제공자 왕복 미검증). 가구 사진(COM002_GroupImage)은 S19-E에서 구현했다(로컬 PGlite·화면 테스트, 실제 서버·실기기 미검증). 물건 상세의 연관 할 일(QA-02)은 S19-D에서 구현해 구현으로 바꿨다.
- **변경 44**: 모두 비고에 차이와 근거(DECISIONS 절·계약 문서)를 적었다. 예: 알림함·최근 검색어는 지금 가구 범위(S15·S17), 초대 72시간·1회(D-02), 사진은 저장 뒤 상세에서 추가(S07-C), 역할 변경은 관리자 이전으로만(S19).
- 추적 중 찾은 앱 결함 QA-03~05는 S19-B에서, DB 변경이 필요한 QA-02는 S19-D에서 고쳤다.

## QA seed와 실기기 확인 절차 (S19-C)

[QA seed](QA_SEED.md)는 'QA 테스트 가족'(계정 3·장소 5·물건 13·소모품 2·할 일 7·만료일 4)을 앱의 공개 명령으로 만들고(`supabase/seed/qa_seed.sql`), 계정마다 공개 범위·상태·건수 16가지(S19-D 물건 연관 할 일 포함)를 확인하고(`qa_seed_check.sql`), 나가기로 정리한다(`qa_seed_cleanup.sql`). 로컬에서는 `scripts/qa-seed-db.test.mjs`(test:db)가 넣기·확인·거절·실패 시 원상태·확인의 실패 감지·정리 후 다시 넣기를 검사한다. 개발 서버 적용과 실기기 확인 표(TC-001·006·007·009·010·012·013·016·017·019·020, 가입 규칙, 민감 만료일, 구성원 목록, 사진, 초대 링크)는 아직 실행하지 않았다(미검증, 서버 마이그레이션 적용·사용자 승인 필요).

## 결함

| ID | 발견 | 내용 | 영향 | 조치 |
| --- | --- | --- | --- | --- |
| QA-01 | S19-A 리뷰 | FAM-002 `구성원 제거`가 확인 없이 바로 제거했다(원본 FAM002_BTN_RemoveMember '확인·권한 철회'). 재시도마다 새 요청 ID를 만들어 응답을 못 받은 뒤 다시 누르면 첫 영수증을 받지 못했다 | 잘못 누르면 구성원의 접근·담당·대기 알림이 바로 사라지고 새 초대가 필요하다(데이터 손상에 가까운 관리 오류) | **수정**: 구성원별 인라인 확인(결과 안내)·`제거 확인`/`제거 취소`, 확인마다 요청 ID 하나를 재시도에 재사용, 버튼 이름에 구성원 표시(`OO님 제거`). 앱 테스트 추가 |
| QA-02 | S19-B 추적 | ITM003_LinkedTasks(연관 할 일 목록)가 없다. 할 일에 `item_id`는 저장되지만 `list_tasks`에 물건 조건이 없고 물건 상세에는 `이 물건 관련 할 일 추가` 버튼만 있다(DECISIONS S07은 S09·S12에서 연결한다고 적었으나 빠짐) | 물건에서 관련 할 일을 찾으려면 할 일 탭을 뒤져야 한다. 데이터 손상·권한 문제는 아님 | **수정(S19-D)**: 마이그레이션 `20261211001600_item_tasks.sql`의 `list_item_tasks`(할 일마다 한 줄, 미완료 먼저, 만료일 공개 범위 유지)와 물건 상세 `연관 할 일` 카드(행을 누르면 TSK-003). DB 3·앱 5 테스트와 경로 테스트, seed 확인 16번 추가. 서버 적용은 미검증 |
| QA-03 | S19-B 추적 | COM-001 가입이 원본 필드 규칙과 달랐다: 비밀번호 6자 이상만(원본 가입 10~128자), 비밀번호 확인·개인정보 동의 없음, 이메일은 `@`만 확인(원본 254자·형식), 닉네임 길이 미검사. 이메일 칸이 비어 있으면 다른 입력의 오류도 이메일 아래에 겹쳐 보였다 | 약한 비밀번호로 가입할 수 있고 개인정보 동의를 따로 받지 않았다 | **수정**: 이메일 254자·형식, 가입·복구 새 비밀번호 10~128자, 비밀번호 확인, 닉네임 1~30자, 이용약관·개인정보 동의 각각 필수, 오류는 해당 입력 아래 한 번. 로그인은 기존 계정을 위해 길이를 묻지 않음. 서버 최소 길이 설정은 미적용(아래 미검증) |
| QA-04 | S19-B 추적 | S16·S17로 알림을 보내게 된 뒤에도 할 일·반복·소모품·만료일 화면 7곳이 '알림 보내기는 준비 중'이라고 안내했다. 알림 없는 소모품·만료일 상세는 '알림 없음 오전 9시'로 보였다 | 사용자가 알림이 오지 않는다고 오해한다 | **수정**: 보내는 시각·받는 사람 안내로 바꾸고 알림이 없으면 '알림: 없음' |
| QA-05 | S19-B 추적 | FAM-001 구성원 목록에 인원·사진·가입일이 없고 구성원을 골라 활동을 볼 수 없었다(FAM001_MemberCount·ProfileImage·JoinDate·EVT_SelectMember) | 원본 화면 정보 누락. 권한 문제는 아님 | **수정**: `구성원 N명`, 지금 프로필 사진(S18 공유 범위), 가입일, 구성원별 `활동 보기`(FAM-003 구성원 조건) |

## 미검증 (통과로 표시하지 않음)

- **Android·iOS 실기기**: 실행·키보드·자동 완성·접근성(TalkBack/VoiceOver)·딥링크·카메라/앨범·푸시 권한·푸시 수신과 열기·인앱 브라우저(S02-B, S07-C, S17-C, S18). 현재 확인 범위는 JS 번들 export뿐이다.
- **실제 서버**: S07~S19 마이그레이션(`20261211000200`~`20261211001600`) 미적용, Edge Function(`photo-cleanup`·`notification-worker`) 미배포, 비밀·Cron·EAS projectId·FCM/APNs 미설정. 적용은 건마다 사용자 승인 후 각 `supabase/verification/sNN_*_check.sql`로 확인한다.
- **실제 JWT·별도 세션 동시성**: PGlite는 단일 세션이라 진짜 동시 요청·worker 경쟁은 유일 제약·버전 검사로만 확인했다.
- **외부 계정 흐름**: S04-B 새 비밀번호 재로그인, S05-G-C 두 계정 초대·참여.
- **S18-C 소셜 로그인·연결**: Google·카카오·네이버 앱 흐름과 네이버 변환 함수(`naver-oauth`)는 로컬 테스트만 통과했다. 제공자 앱 등록·Supabase 제공자 설정·함수 배포·실제 로그인 왕복(취소·처음 가입·연결·해제)·Android 브라우저 복귀는 외부 설정 뒤라 미검증이다([소셜 로그인](SOCIAL_AUTH.md)).
- **S18-D 탈퇴**: 탈퇴 요청·복구·30일 뒤 정리 명령(`20261214000200`)과 정리 함수(`account-purge`)는 로컬 PGlite·함수 하네스·앱 테스트만 통과했다. 서버 적용·`s18d_account_deletion_check.sql` 확인, 함수 배포·`ACCOUNT_PURGE_SECRET`·Cron, 실제 JWT의 최근 로그인 시각(`amr`)·Storage 파일 삭제·Auth 사용자 삭제, 실기기 소셜 재인증은 미검증이다([탈퇴](ACCOUNT_DELETION.md)).
- **S18-E 백업 복원 뒤 탈퇴 재적용**: 탈퇴 처리 기록(`20261215000100`)과 재적용은 로컬 PGlite 스냅숏 복원과 함수 하네스만 통과했다. 서버 적용·`s18e_account_deletion_log_check.sql` 확인, 실제 Supabase 백업 복원 뒤 재적용, 실제 `cron.job` 거절은 미검증이다.
- **S18-G 가입 동의 안내**: 이메일 가입·소셜 '가입 마무리'의 개인정보 수집·이용 안내는 앱 테스트만 통과했다. 실기기·웹에서 줄바꿈·글자 크기·스크롤과 스크린 리더 읽기 순서는 미검증이다.
- **가입 규칙의 서버 적용**: 앱은 가입·복구 새 비밀번호를 10~128자로 검사하지만 Supabase Auth의 최소 길이 설정(기본 6)은 바꾸지 않았다(운영 설정, 건별 승인 후 S20). 동의 기록(시각·문서 버전) 보관 방식은 약관·개인정보 문서와 함께 정한다(임시 가정).
- **S19-D 연관 할 일(QA-02)**: 로컬 PGlite·앱 테스트만 통과했다. 서버 적용(`20261211001600`, 승인 필요)·`s19_item_task_check.sql` 확인, 실기기에서 카드 표시·TSK-003 이동은 하지 않았다.
- **QA seed의 개발 서버 적용·실기기 확인 표**: 서버에 S07~S19 마이그레이션이 없어 넣을 수 없고, 적용은 건마다 승인이 필요하다([QA seed](QA_SEED.md)).
