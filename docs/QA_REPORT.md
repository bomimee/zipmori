# 집모리 QA 보고서 (S19)

S19의 회귀·베타 준비 기록이다. **자동 검사 통과는 로컬 결과이며 실기기·실제 서버 통과가 아니다.** 실제로 확인하지 않은 플랫폼·서버 항목은 아래 '미검증'에 따로 적고 통과로 표시하지 않는다.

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

재현: 저장소를 받은 뒤 `npm ci`, 위 두 명령. 환경 변수·실제 계정은 필요 없다(DB 테스트는 PGlite, 앱 테스트는 가짜 API). 한 TC만 다시 볼 때는 `npx.cmd jest -t "TC-0NN"` 또는 `node --test --test-name-pattern "TC-0NN" scripts/<영역>-db.test.mjs`.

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

## 결함

| ID | 발견 | 내용 | 영향 | 조치 |
| --- | --- | --- | --- | --- |
| QA-01 | S19-A 리뷰 | FAM-002 `구성원 제거`가 확인 없이 바로 제거했다(원본 FAM002_BTN_RemoveMember '확인·권한 철회'). 재시도마다 새 요청 ID를 만들어 응답을 못 받은 뒤 다시 누르면 첫 영수증을 받지 못했다 | 잘못 누르면 구성원의 접근·담당·대기 알림이 바로 사라지고 새 초대가 필요하다(데이터 손상에 가까운 관리 오류) | **수정**: 구성원별 인라인 확인(결과 안내)·`제거 확인`/`제거 취소`, 확인마다 요청 ID 하나를 재시도에 재사용, 버튼 이름에 구성원 표시(`OO님 제거`). 앱 테스트 추가 |

## 미검증 (통과로 표시하지 않음)

- **Android·iOS 실기기**: 실행·키보드·자동 완성·접근성(TalkBack/VoiceOver)·딥링크·카메라/앨범·푸시 권한·푸시 수신과 열기·인앱 브라우저(S02-B, S07-C, S17-C, S18). 현재 확인 범위는 JS 번들 export뿐이다.
- **실제 서버**: S07~S18 마이그레이션(`20261211000200`~`20261211001500`) 미적용, Edge Function(`photo-cleanup`·`notification-worker`) 미배포, 비밀·Cron·EAS projectId·FCM/APNs 미설정. 적용은 건마다 사용자 승인 후 각 `supabase/verification/sNN_*_check.sql`로 확인한다.
- **실제 JWT·별도 세션 동시성**: PGlite는 단일 세션이라 진짜 동시 요청·worker 경쟁은 유일 제약·버전 검사로만 확인했다.
- **외부 계정 흐름**: S04-B 새 비밀번호 재로그인, S05-G-C 두 계정 초대·참여.
- **S18-C 탈퇴·소셜 연결**: D-08·D-03 결정 전이라 구현하지 않았다.
