# 집모리 공통 설계

기준일: 2026-11-17 KST · S01 · 구현 전 계약

정책 상태와 수치는 [DECISIONS.md](DECISIONS.md), 범위는 [개발 계획](../DEVELOPMENT_PLAN.md)이 기준이다. 상세 필드는 해당 기능에서 추가한다.

## 기술과 코드 경계

Expo React Native·TypeScript·Expo Router, Supabase Auth·PostgreSQL·비공개 Storage를 채택한다. 일반 조회는 사용자 세션+RLS, 복합 변경은 DB RPC, 외부 발송·계정 관리는 Edge Functions로 처리한다.

```text
app/                         라우트와 화면 조합
src/features/<feature>/      화면·폼·API·타입·기능 테스트
src/shared/ui/               색·글자·간격·공통 입력·상태
src/shared/lib/              날짜·오류 변환·인증 클라이언트
supabase/migrations/         재현 가능한 순차 SQL
supabase/functions/          외부 발송·서버 전용 작업
supabase/tests/              권한·원자성 검증
docs/                       결정·공통 계약
```

폴더는 구현 때 만든다. 인증 영역·가구 참여 영역·5탭 영역으로 라우트를 나누고 S04에서 세션 보호를 연결한다. S02 샘플 UI는 실제 기능 완료로 표시하지 않는다.

화면은 가족이 다음 행동을 고르기 쉽게 구성한다. 홈은 오늘 업무와 임박 기한을 우선하고, 가족 공간 설정·입력 검증 샘플은 온보딩 또는 개발용 경로에 둔다. 물건 등록은 이름·위치만 필수이며 연결 화면에서는 원본 ID와 이미 선택한 값을 재사용한다. 가족 간 변경은 우선 앱 복귀·수동 새로고침·관련 조회 캐시 무효화로 반영한다. 실시간 구독은 실제 필요가 확인된 기능에만 추가한다.

공개 환경변수 후보는 EXPO_PUBLIC_SUPABASE_URL, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY. 공개 키는 RLS를 대신하지 않는다. 서버 키·DB 비밀번호·푸시 자격증명은 앱·문서·Git에 넣지 않는다. 인증 토큰 저장 어댑터는 S04에서 선택하고 토큰을 로그에 출력하지 않는다. 사용자/가구 변경 시 이전 캐시를 제거한다.

## 핵심 관계

| 묶음 | 관계와 불변 조건 | 도입 |
| --- | --- | --- |
| 계정·가구 | Auth User→Profile, User↔Household는 Membership. 활성 멤버십 유일, ADMIN/MEMBER, 가구 timezone | S03 |
| 초대 | Household→Invite. 토큰 해시·만료·소비·취소. 가구+관리자 멤버십 동시 생성 | S03·S05 |
| 장소·물건 | Location.parent_id, Item.location_id. 같은 가구·순환 방지, 경로는 계층에서 도출 | S06~S08 |
| 작업 | TaskTemplate→TaskOccurrence→SubTask, 복수 Assignee. 단일 작업도 회차, 반복 규칙 nullable | S09~S11 |
| 소모품 | Consumable→Item, ReplacementHistory·일정 버전. 이력+새 예정일 동시 저장 | S12 |
| 만료일 | Deadline→RenewalHistory/ACL. owner·visibility·허용 멤버. 준비 작업 ACL 상속 | S13 |
| 활동·알림 | Activity/Outbox는 업무 변경과 동시 저장. Notification 수신자별, Job·DeviceToken 서버 경계 | 골격 S03·worker S16 |

업무 레코드는 UUID·household_id·작성자·생성/수정 시각·version·deleted_at를 기본 후보로 한다. 이력·교차 테이블에는 목적에 맞게 적용한다. 같은 가구 참조는 복합 FK 또는 서버 검증·제약으로 강제한다. 이력은 앱 직접 수정 불가다.

## 권한 매트릭스

가구 작업은 활성 멤버십이 전제다. 제거된 멤버의 오래된 JWT도 현재 DB 멤버십 검사를 통과하지 못한다. 관리자는 민감 자료의 자동 열람 권한이 없다.

| 대상/행동 | 관리자 | 일반 활성 멤버 | 비구성원·제거됨 |
| --- | --- | --- | --- |
| 공유 물건·장소·작업 CRUD | 허용 | 허용(P-02) | 거절 |
| 가구명·초대·역할·제거·관리자 이전 | 허용, 마지막 관리자 보호 | 거절 | 거절 |
| 내 프로필·기기·알림 | 본인만 | 본인만 | 계정 본인 영역만, 가구 알림 거절 |
| HOUSEHOLD 만료일 읽기·일반 편집 | 허용 | 허용 | 거절 |
| PRIVATE 읽기·편집 | 소유자만 | 소유자만 | 거절 |
| SELECTED 읽기 | 소유자/지정 멤버 | 소유자/지정 멤버 | 거절 |
| SELECTED 편집·민감 ACL 변경 | 소유자만 | 소유자만 | 거절 |
| HOUSEHOLD 항목 ACL·소유자 변경 | 소유자만 | 소유자만 | 거절 |
| 이력·활동 읽기 | 원본 권한 이내 | 원본 권한 이내 | 거절 |

민감 원본에서 파생된 준비 작업은 원본 ACL과 작업 접근 범위의 교집합으로 읽는다. 원본 소유자와 그 범위 안의 현재 작업 담당자는 작업 시작·완료를 할 수 있다. 이 권한은 원본 만료일의 내용·공개 범위 편집 권한을 부여하지 않는다(D-11). 원본 ACL 철회나 멤버 제거는 담당자 지정 여부보다 우선하며 상태 변경 명령도 거절한다. 두 객체의 읽기·편집·상태 변경을 하나의 `canEdit`로 합치지 않는다.

RLS는 SELECT/INSERT/UPDATE/DELETE 각각 검사한다. UPDATE는 기존 행과 새 가구·owner를 모두 검사한다. 클라이언트 입력으로 역할·소유자를 승격하지 못한다. RPC는 호출자와 연결 대상 권한을 재검증한다. 권한 우회 함수는 최소 권한·고정 search_path·실행 권한 제한을 적용하고 뷰·집계는 호출자 권한을 보존한다.

Storage는 비공개 버킷과 가구/대상 경로로 업로드·다운로드·삭제를 검사한다. 민감 자료에 장기 공개 URL을 제공하지 않는다. 짧은 서명 URL도 만료까지 유효할 수 있으므로 TTL과 철회 한계를 구현 시 기록한다. 검색·달력·활동·푸시는 민감 제목을 공개 사본으로 남기지 않는다. 연결 작업은 원본 ACL을 따르고 삭제 시 자동 공유로 바뀌지 않는다.

## 조회와 변경 명령 계약

조회는 안정적인 정렬 커서·최대 50건 페이지가 기본이다. 서버가 권한 필터 후 집계한다. 삭제/권한 없는 상세는 공통 NOT_FOUND로 존재 여부 노출을 줄인다.

명령 입력은 request_id(UUID), household_id, expected_version(수정 시), 기능별 payload. 사용자 ID는 세션에서 얻는다. 날짜는 YYYY-MM-DD, 시각은 UTC ISO 8601. 성공은 대상 ID·새 version·결과, 실패는 code·안전한 message·field_errors·request_id로 정규화한다. Supabase·SQL 오류는 API 경계에서 변환한다.

| code | 앱 처리 |
| --- | --- |
| UNAUTHENTICATED | 입력 보존·재로그인 |
| FORBIDDEN / NOT_FOUND | 권한 또는 항목 없음, 관련 캐시 제거 |
| VALIDATION_ERROR | 필드 수정, 자동 재시도 없음 |
| CONFLICT | 최신 조회·충돌 안내, 자동 덮어쓰기 금지 |
| RATE_LIMITED | 서버 retry_after 적용 |
| TEMPORARY_UNAVAILABLE | 같은 request_id로 제한적 재시도 |

멱등 기록은 사용자·명령 종류·request_id로 유일하게 하고 payload 해시를 비교한다. 동일 요청은 기존 결과 반환, 동일 키의 다른 내용은 충돌. 업무 회차에도 완료/교체/갱신 유일 제약을 둔다. version 확인·상태 변경·이력·Activity·Outbox를 한 트랜잭션에 저장한다. 일괄 50건은 전부 성공하거나 롤백한다.

첫 명령은 가구 생성·참여, 이후 장소 이동·일괄 등록·작업 완료·교체·갱신이다. 상세 함수명·필드는 해당 세션에서 고정한다. 역할 변경·계정 삭제는 일반 CRUD로 노출하지 않는다.

## 날짜와 반복

- D-day는 가구 시간대의 오늘과 DATE 사이 달력 일수. 날짜만 있는 값과 시각을 구분한다.
- 월 반복은 원래 앵커 일자를 유지하며 월말 보정, 주 반복은 가구 달력 요일, 종료일 포함.
- 회차 키는 template_id+규칙 버전+예정 날짜/시각. worker·조회가 같은 함수를 호출해 중복 없이 생성한다.
- 현재 수정은 회차 예외, 미래 수정은 규칙 버전 전환과 미완료 미래 재계산. 완료 회차 ID·이력은 유지한다.
- 상태 READY/IN_PROGRESS/DONE. OVERDUE는 기한·미완료로 계산한다. 완료 취소로 새 회차를 만들지 않는다.
- 하위 단계가 남으면 상위 완료 차단. 소모품 실제 교체일 계산과 작업 고정 달력 반복을 혼용하지 않는다.

## 알림과 탈퇴 경계

Outbox→수신자별 Job/Notification→외부 푸시 순서. 키는 원본/회차·수신자·시점·일정 버전으로 유일하다. worker는 잠금/lease 선점·제한적 지수 재시도·영수증 확인·무효 토큰 정리를 처리한다. 전송 직후 장애는 중복 푸시 가능성이 있어 정확히 1회 전달을 보장하지 않는다.

발송 직전에 원본 상태·활성 멤버십·ACL·개인 설정 확인. 완료·갱신·삭제는 이전 버전을 무효화한다. 방해금지는 자정 초과 구간을 처리하고 해제 시 다시 검증한다. 읽음·미루기는 수신자만 수정, 바로 완료는 최신 원본 명령을 호출한다.

제거 시 멤버십 비활성·알림 취소·공유 업무 미배정을 일관되게 처리한다. 마지막 관리자는 이전 없이 나갈 수 없다. PRIVATE 자료를 관리자에게 자동 공개하지 않는다. 계정 삭제는 재인증 후 서버 실행이며 D-08의 파일·개인/공유 이력·백업 정책 확정 전 실제 삭제를 공개하지 않는다.

## S02에 넘길 환경과 검증

Windows PowerShell, Node v24.20.0 확인. npm.ps1 실행 정책 차단이 있으므로 npm.cmd/npx.cmd를 사용하고 시스템 실행 정책은 변경하지 않는다. adb·docker는 PATH에서 확인되지 않았고 Java 명령 존재, SDK·실기기·계정은 미확인. S02에서 선택 SDK의 Node 호환성을 확인한다.

S02는 5탭·공통 폼·로딩/빈/오류 예제·실행 명령을 만든다. Android 실행 미확인은 정적 검사와 구분한다. iOS는 클라우드 development build 또는 Mac과 실기기 검증 경로를 마련한다. S01에서는 설치·앱 생성·런타임 테스트를 수행하지 않았다.

S02-A의 앱·검사 환경이 준비되면 S02-B 실기기 확인을 대기하면서 S03의 마이그레이션·RLS·트랜잭션을 진행할 수 있다. 실기기 미검증은 상태 파일에 유지하며 네이티브 기능 완료와 베타 판단 때 해소한다. S03에서는 공통 이벤트 형식·outbox 저장 골격만 두고, S12의 첫 교체 시나리오에서 S16 알림 worker를 구현한다. 초기부터 범용 이벤트 플랫폼이나 전체 도메인 스키마를 만들지 않는다.

권한 검증은 두 가구·관리자·일반·제거됨 및 PRIVATE/SELECTED/공유의 읽기·쓰기·집계를 포함한다. 동시 완료·재시도·월말·윤년·ACL 철회·오래된 알림 링크는 해당 기능과 함께 검증한다.

## 공식 참고

2026-11-17 확인. 기술 채택은 설계 판단이며 아래는 구현·설정 근거다.

- [Expo Supabase 연동](https://docs.expo.dev/guides/using-supabase/): 클라이언트 조회와 RLS 경계.
- [Supabase Expo 시작](https://supabase.com/docs/guides/getting-started/quickstarts/expo-react-native): 계정·데이터 연동.
- [Expo 푸시 설정](https://docs.expo.dev/push-notifications/push-notifications-setup/): development build·플랫폼 자격증명.
- [iOS 클라우드 기기 빌드](https://docs.expo.dev/tutorial/eas/ios-development-build-for-devices/): iOS 검증 경로.

정확한 버전·토큰 저장·플랫폼 설정은 실제 구현 때 필요한 공식 부분만 재확인한다.

## UI 기반 구현

T-07에 따라 React Native Reusables의 기본 요소는 src/components/ui/, 앱 공통 조합은 src/shared/ui/에 둔다. NativeWind 4·Tailwind CSS 3, 루트 CSS·PortalHost, JSX 변환 설정을 사용한다. 설치·재빌드·테스트 경계는 [UI_COMPONENTS.md](UI_COMPONENTS.md)에 기록한다.
