# 집모리 개발 하네스

집모리는 iOS·Android 가족 생활 관리 앱이다. 빠른 로컬 검사와 모바일 번들·실기기 검증을 구분한다. Node 24 LTS에서 `npm.cmd ci`로 lockfile 그대로 설치한다. 다른 OS에서는 npm/npx를 사용한다. 현재 검사는 외부 키 없이 실행되며 서버 연결 변수는 `.env.example`에 이름만 둔다.

| 명령 | 검증 범위 |
| --- | --- |
| npm.cmd run check | 타입·린트·앱·하네스·DB 테스트, 하나라도 실패하면 종료 코드 1 |
| npm.cmd run typecheck | 앱·공통 UI·테스트 TypeScript |
| npm.cmd run lint | 소스·설정·검사 스크립트 ESLint, 경고도 실패 |
| npm.cmd test / run test:watch | jest-expo·React Native Testing Library |
| npm.cmd run test:harness | 검사 실패·중단·오래된 보고서·타임아웃 검증 |
| npm.cmd run test:db | 빈 PostgreSQL 엔진에 마이그레이션 적용 후 가구 권한·초대·롤백, 장소 계층·권한·롤백, 물건 권한·버전·필터·롤백 확인(공통 준비 `scripts/db-harness.mjs`) |
| npm.cmd run check:deps | 공식 Expo SDK 의존성 호환 확인, 네트워크 필요 |
| npm.cmd run export:all | Android·iOS·웹 배포용 JS/에셋 번들, worker 2개 |
| npm.cmd run export:web | 웹 미리보기 번들만 생성 |
| npm.cmd run web / android | 개발 서버·플랫폼 실행 |

S05-G 실제 서비스 검증의 사전 점검 결과·서버 적용 대기 파일·후속 계정/기기 조건은 [서비스 검증 기록](S05_SERVICE_VERIFICATION.md)을 따른다. [사전 점검 SQL](../supabase/verification/s05_service_preflight.sql)은 서버 객체·권한·익명 통계를 읽기 전용으로 확인하며 JWT·경쟁 검증을 대신하지 않는다. 외부 키가 없는 기본 `check`에는 원격 서비스 조회를 추가하지 않는다.

## 결과를 믿을 수 있는 조건

`check`는 시작하자마자 이전 통과 결과를 무효화하고, 각 단계가 바뀔 때 `reports/check.json`을 갱신한다. 보고서는 전체 status와 단계별 status/passed/exitCode/durationMs를 가진다. `running`, `pending`, `interrupted`, `timed_out`은 통과가 아니다. 최종 status가 passed이고 실행한 모든 단계가 passed여야 한다. 보고서에는 키·토큰·명령 출력 원문을 저장하지 않는다.

단계당 기본 제한은 10분이다. 필요하면 `CHECK_TIMEOUT_MS`에 양의 정수 밀리초를 지정한다. 시간 초과·중단은 실행 중인 npm 하위 작업까지 종료하며 실패로 남긴다. 일반 검사 실패 후에도 나머지 검사는 실행해 실패 위치를 함께 보여준다. tests는 빈 모음을 통과 처리하지 않는다. 보고서·coverage·번들·캐시·환경변수 파일은 Git에서 제외한다.

## 제품 방향에 맞는 검사

### UI 컴포넌트 선택과 설치

React Native Reusables + NativeWind 4를 사용한다. 설치된 요소·경로·공식 CLI와 Windows 대체 명령·테마·PortalHost·Jest 설정은 [UI 컴포넌트 안내](UI_COMPONENTS.md)를 따른다. 기존 공통 UI는 설치된 기본 요소를 조합한다. 새 요소를 직접 만들기 전에 공식 레지스트리를 확인한다.

앱 테스트는 홈에 개발용 입력 폼이나 가짜 집계가 섞이지 않는지, 입력 오류 보존·복구, 비활성 버튼·재시도, 상태 접근성과 개발 갤러리의 운영 접근 차단을 확인한다. 상세 목록과 실제 실행 결과는 `PROJECT_STATE.md` 및 테스트 파일을 따른다. 테스트는 기능 옆 `__tests__`에 둔다.

후속 단계에서는 일반 UI 검사만 늘리지 않고 실제 업무 규칙을 검증한다.

- S03: 두 가구 격리·관리자/일반/제거됨·초대·DB 원자성은 PGlite에서 검사한다. 실제 Supabase API·Storage·별도 세션 동시성 검증은 연결 환경에서 진행한다. [가구 데이터 계약](HOUSEHOLD_DB.md)
- S04 인증 수정: 로그인/가입 비밀번호의 기본 마스킹·눈 아이콘 전환·값 보존·모드 전환 시 재마스킹, 가입 성공 안내→로그인 전환과 복구 메일 안내를 실제 Reusables로 검사한다. Android가 거절하는 `accessibilityRole="status"`가 성공 안내에 전달되지 않는지 확인한다. Auth API 경계 대체 테스트는 실제 메일 전달·JWT·기기 검증과 구분한다.
- S04-B: 실제 Expo Router·AuthProvider·Reusables로 복구 토큰/PKCE·중복 query/fragment·URL 제거·비밀번호 확인·중복 저장·실패 재시도·계정/링크 변경·늦은 초기 세션·로그인 복귀를 검사한다. 저장 성공 후 이 기기의 세션 종료·시작 경로의 재로그인 요구·종료 실패 시 저장 없는 재시도·서버 로그아웃 실패에도 로컬 제거 확인을 검사한다. URL 제거 뒤 자격증명 없는 Linking 알림은 폼을 유지하고, 명시적 오류·빈 토큰을 가진 새 콜백은 닫는 회귀도 확인한다. HTTP 저장 요청은 캡처한 세션 토큰으로 대상을 고정한다. Auth/HTTP·OS URL 경계 대체 검사는 실제 메일·서비스 비밀번호 변경·기기 검증과 구분한다. [복구 계약과 재개 조건](AUTH_RECOVERY.md)
- S05-C: 관리자 이전의 권한·자기 이전·타 가구/제거된 대상·버전 충돌·과거 영수증 재시도·역할/초대/활동 롤백을 DB에서 검사한다. 화면에서는 명시적 확인·중복 탭·응답 유실 재시도·권한 재조회·가구 전환 중 지연 응답을 확인한다. 기본 UI는 실제 Reusables를 사용하고 API 경계만 대체한다. 해당 화면 통합 모음의 개별 테스트 제한은 Windows 첫 렌더링을 고려해 30초다.
- S05-D: 앱 링크/토큰 파싱, 복사 실패·공유 취소·중복 탭·72시간 만료 경계, 로그인 전 초대→이메일 로그인→명시적 참여→가구 선택, URL 토큰 제거, 같은 UUID 재시도와 초대/계정 변경 중 지연 응답을 검사한다. 실제 Expo Router·AuthProvider·Reusables를 사용하며 Supabase API와 Clipboard/OS Share 경계는 대체한다. 모바일 scheme 등록·클립보드·공유 창 검증은 실기기에서 별도로 진행한다. [링크 계약과 재개 체크리스트](HOUSEHOLD_DB.md#초대-링크와-참여-진입-s05-d)
- S05-E: 실제 인증/가구 Provider·Expo Router·Reusables로 탭 직접 접근의 로그인 보호, 세션 복구 대기, 가구 0/1/여러 개 진입, 생성·참여 후 서버 목록 검증과 홈 연결, 명시적 선택·계정별 마지막 선택 복원, 제거된 선택 폐기, 조회 실패/재시도·앱 복귀·계정 전환·조회 응답 역전·저장소 실패를 검사한다. 생성 응답 유실은 같은 입력·UUID로 재시도한다. Supabase와 저장소 경계 대체 검사는 실제 JWT·SecureStore·모바일 수명주기를 통과한 것으로 기록하지 않는다. [선택 계약과 재개 절차](HOUSEHOLD_DB.md#가구-없는-세션과-선택-s05-e)
- S05-F: 코드/링크의 같은 초대 소비, 코드 정규화·권한·만료/취소/이전, 실패 시도 커밋·UUID/코드 변경 제한·15분 창·성공 영수증 재시도, 활성 19→20→추가 거절·제거 후 참여, 코드 충돌·outbox 롤백을 PGlite에서 확인한다. 앱은 실제 Reusables로 코드 표시/복사 실패·만료 숨김·취소 폐기·제한 안내·입력/UUID 보존·중복 탭·정원 오류를 검사하며 API/Clipboard 경계만 대체한다. HTTP 200 오류 결과의 실제 PostgREST 커밋과 별도 세션 경쟁·여러 계정/IP 악용 방어는 서비스 환경에서 별도로 확인한다. [안전성 계약과 재개 절차](HOUSEHOLD_DB.md#수동-코드서버-시도-제한정원-s05-f)
- 가족 화면의 기본·오류·성공 상태에서 실제 native `View`의 children을 검사해 빈 문자열을 포함한 원시 텍스트가 전달되지 않도록 한다. RN Web은 빈 문자열도 `Unexpected text node`로 보고하므로 문자열 상태의 조건부 표시는 boolean으로 판단한다. 가족·초대·초대 공유의 오류/성공 안내에 같은 기준을 적용한다.
- S06: PGlite에서 두 가구·anon·제거된 구성원의 조회/쓰기 거절, 다른 가구 부모 참조(RPC와 복합 FK), TC-005 자기·자손 아래 이동, 6단계 초과 생성·이동, 버전 충돌·영수증 재시도, 하위 장소가 있는 삭제 거절, 검색 경로·커서, 영수증 저장 실패 롤백을 확인한다. 앱은 실제 Expo Router·Reusables로 탐색·상위 이동·검색, 선택 모드의 이동 대상/하위/6단계 차단, 실패 재시도·늦은 응답 무시·더 보기, 폼 검증·같은 입력 UUID 재사용·상위 선택 중 입력 보존·폐기 확인·충돌 후 재조회, 상세 이동·삭제·사라진 장소, 탭→장소 경로와 로그인 보호를 검사한다. 서버 적용과 카탈로그 점검은 마쳤다. 별도 세션 동시 이동과 실제 JWT는 아직 확인하지 않았다. [장소 계약](LOCATION_DB.md)
- S07-A/B: PGlite에서 다음을 확인한다. 두 가구·anon·제거된 구성원 거절, 다른 가구 장소 참조(RPC와 복합 FK), TC-003 이름+장소 저장과 기본값, TC-004 장소 없음·필드 경계 거절, 버전 충돌·영수증 재시도, 같은 버전의 두 번째 이동 거절, 바뀐 장소의 위치 확인 거절, 확인 후 수정 허용, TC-007 상자 이동 후 내용물 경로·물건 수, 물건이 있는 장소 삭제 거절, 검색·필터·두 정렬 커서·전체 수, 영수증 실패 롤백이다. 물건 삭제 차단·위치 확인·이동 버전 검사를 일부러 망가뜨리면 해당 테스트가 실패하는지 확인했다. 앱은 목록 검색·필터·정렬·더 보기·선택 모드, 이름+장소만 저장·다음 물건 이어 등록·같은 입력 UUID 재사용, 같은 이름 경고·장소 선택 중 새 장소 추가·삭제된 장소 해제, 수정 충돌 후 재조회, 상세의 최신 위치 재조회 후 확인·이동 충돌·삭제를 검사한다. 경로는 탭→등록→상세→수정, LOC-003 물건 목록→장소 지정 등록, 로그인 보호를 검사한다. 별도 세션 경쟁·실제 JWT·서버 적용은 미검증이다. [물건 계약](ITEM_DB.md)
- S07~S08: 이름+위치 빠른 등록, 다른 가족이 변경된 위치 조회, 일괄 저장 재시도 중복 차단.
- S11~S13: 월말·윤년·회차, 동시 교체/갱신, 비공개 원본→준비 작업의 ACL과 담당자 완료 권한.
- S16~S17: 알림→원본→완료 흐름, 예약 무효화·재시도·권한 철회, 실제 푸시와 오래된 링크.

UI mock 통과로 서버 권한·동시성 검증을 대신하지 않는다. 커버리지 숫자보다 위 사용자 흐름과 실패 경계가 실행됐는지를 본다.

## 모바일·CI 검증

GitHub Actions는 `npm ci → check → check:deps → export:all`을 수행하고 검사 보고서를 보관한다. job 제한은 30분이다. 설정은 로컬 작성 상태이며 원격 CI는 아직 실행하지 않았다. Android·iOS JS 번들 검사는 웹 전용 라이브러리나 플랫폼 import 문제를 일찍 찾기 위한 것으로, APK/IPA 네이티브 빌드·설치 검증과 다르다.

Android 실행에는 SDK/adb·기기 또는 호환 Expo Go가 필요하다. iOS 로컬 시뮬레이터는 Mac, 클라우드 development build는 관련 계정·기기가 필요하다. 카메라·인증 딥링크·푸시는 해당 기기에서 검증한다. S02-B 기기가 없어도 독립적인 S03 DB 작업은 진행하며 기기 검증은 미완료로 남긴다.

### Expo Go QR 접속 직후 HTTP 500

배포용 `export:all` 통과는 실행 중인 개발 서버의 QR 응답을 검증하지 않는다. 의존성을 추가한 뒤 기존 개발 서버가 계속 켜져 있으면 해당 서버를 종료하고 다음 명령으로 캐시를 초기화해 LAN 서버를 다시 연다. 다른 프로젝트의 Node 프로세스를 일괄 종료하지 않는다.

```powershell
npm.cmd start -- --clear --lan --port 8081 --max-workers 2
```

먼저 `/status`의 `packager-status:running`과 Expo manifest(`/`, `Accept: application/expo+json`, `Expo-Platform: android` 또는 `ios`) 응답을 구분해 확인한다. manifest가 200이어도 그 안의 `launchAsset.url` 개발 번들이 500이면 QR 진입은 실패한다. 해당 URL도 직접 요청해 HTTP 200을 확인하며 번들 본문·환경변수·인증 토큰은 로그나 보고서에 저장하지 않는다. 첫 캐시 재생성은 시간이 걸릴 수 있다.

2026-11-23 진단에서는 manifest 생성 중 Expo CLI의 `currentUserAsync → getUserAsync` 계정 조회가 `UnexpectedServerError`로 실패해 500을 반환했다. 제한된 실행 환경의 Expo API 접근에서 `EACCES`도 확인했다. 이런 경우 앱의 Supabase 키/RLS를 바꾸기 전에 개발 서버를 네트워크 접근이 허용된 환경에서 실행한다. 디버그가 필요하면 해당 서버 실행에만 `EXPO_DEBUG=1`을 설정하고 민감한 원문 로그를 공유하지 않는다.

Expo 계정 조회를 사용할 수 없는 환경에서는 CLI의 `--offline`을 사용하는 로컬 실행도 가능하다. 이 옵션은 자체적으로 LAN을 선택하므로 `--lan`과 같이 지정하지 않는다. 이 세션에서는 네트워크 접근을 허용한 일반 LAN 실행으로 복구했으며 offline 실행은 검증하지 않았다. 서버 응답 복구와 휴대폰의 실제 화면/로그인 확인은 별도로 기록한다.

S05-C에서 SDK 호환 `expo-crypto`를 추가했다. 기존 development build는 네이티브 모듈을 포함하도록 재빌드해야 한다. 보안 난수·UUID의 실제 모바일 동작은 번들 또는 API 대체 테스트만으로 통과 처리하지 않는다.

S05-D에서 SDK 호환 `expo-clipboard`를 추가했다. 기존 development build는 해당 모듈도 포함하도록 재빌드해야 한다. `zipmori` scheme의 cold/warm 진입과 OS 공유는 번들 검사로 실기기 통과 처리하지 않는다. 초대 토큰과 원문 공유 URL은 테스트 보고서나 수동 검증 기록에 넣지 않는다.

`/ui-preview`는 개발 전용 갤러리이며 운영에서는 접근을 차단한다. 제품 홈에는 개발 안내·샘플 폼을 섞지 않는다.

## 의존성 검토

2026-11-17 온라인 SDK 호환 검사는 통과했다. 같은 날 npm audit은 moderate 22건(high/critical 0)을 보고했다. minimatch/glob와 Jest·Expo fingerprint 등 전이 도구 체인이 관련되며 자동 제안에는 Expo 52·Jest 29로의 변경도 포함됐다. 현재 SDK 조합을 깨는 강제 수정은 하지 않았다. 베타·배포 준비 때 수정 버전과 실제 사용 경로를 다시 확인한다. SDK 호환 통과는 취약점이 없다는 뜻이 아니다.

2026-11-19 S05-C 온라인 `check:deps`는 종료 코드 1이다. 추가한 `expo-crypto ~58.0.8`는 불일치 목록에 없고, 기존 `expo 58.0.25 → ~58.0.26`, `expo-router 58.0.31 → ~58.0.32`, `jest-expo 58.0.14 → ~58.0.15`가 새 권장 패치로 보고됐다. 이번 기능 작업에서 기존 패키지 버전을 임의 갱신하지 않았다. 초기 제한 환경에서는 EACCES로 실패해 네트워크 허용 후 재검사한 실제 결과다. 설치 시 audit은 moderate 22건을 계속 보고했다. 후속 호환 패치 정리 때 검사와 번들을 다시 실행한다.

설정 근거: [Expo Jest](https://docs.expo.dev/develop/unit-testing/), [Expo ESLint](https://docs.expo.dev/guides/using-eslint/), [Expo export 옵션](https://docs.expo.dev/more/expo-cli/). 버전은 공식 SDK 58 조합과 lockfile을 따른다.

S02의 코드 수준 탭 이동 검증·실제 실행 시도·미완료 원인·기기 준비 후 체크리스트는 [S02 검증 결과](S02_VERIFICATION.md)를 따른다.
