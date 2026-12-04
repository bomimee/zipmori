# S05 실제 서비스 통합 검증

기준일: 2026-11-24 KST. 대상: Supabase 프로젝트 `myknoctsdppsmjmmkzij`.

**S05-G-A 사전 점검·S05-G-B 서버 스키마 준비 완료. S05-G 전체와 부모 S04·S05는 미완료다.** 사용자 확인 후 세 마이그레이션을 서버에 적용했다. 계정 생성·메일 발송·앱 배포는 수행하지 않았다.

## S05-G-A 사전 점검 결과 (적용 전)

| 항목 | 실행 결과 | 의미 |
| --- | --- | --- |
| MCP 연결 | 프로젝트 URL·SQL·마이그레이션 이력·로그·advisors 조회 성공 | 기존 상태 문서의 MCP 연결 미검증 상태를 해소 |
| 앱 설정 | 로컬 `.env`의 URL·Publishable Key 존재, MCP 대상과 URL 일치 | 값은 출력·복사하지 않음 |
| PostgreSQL | 17.12 | 실제 서비스 DB 조회 |
| 마이그레이션 이력 | 빈 목록 | SQL Editor로 적용한 기반 객체는 존재하므로 이력만으로 전체 미적용이라고 판단하지 않음 |
| 기반 RPC | 생성·링크 초대 발급·링크 참여 3개 존재 | 정확한 인자 형식, authenticated 실행 허용·anon 실행 차단, SECURITY DEFINER·빈 search_path 확인 |
| 관리·이전·안전성 RPC | 아래 6개 없음 | 현재 앱의 새 코드 발급·코드 참여·관리 작업은 서버 준비 전 사용 불가 |
| 테이블 | 기존 public 4개·비공개 3개 모두 RLS 활성 | 비공개 테이블은 anon/authenticated 데이터 접근 권한 없음 |
| 초대 안전성 | `invite_policy`·`invite_code_attempts`·`household_invites.code_hash` 없음 | 계정별 코드 제한·정원 검사 마이그레이션 미적용 |
| Auth 공개 설정 | 실제 `GET /auth/v1/settings` HTTP 200 | 이메일 사용·가입 허용, 이메일 확인 필요, 익명/Google/Kakao 비활성 |
| 인증 사용자 | 전체 0명·확인된 이메일 0명 | 실제 사용자 JWT로 실행할 통합 검증 계정 없음 |

[읽기 전용 사전 점검 SQL](../supabase/verification/s05_service_preflight.sql)을 실제 DB에서 실행했다. 결과는 `catalog_prerequisites_met=false`이며 정상적인 준비 미충족 판정이다. 이 값은 객체·권한의 사전 조건이며 함수 본문 일치나 실제 JWT·경쟁·기기 검증의 통과를 뜻하지 않는다. 실행 시각은 2026-11-20 10:11 KST다.

Auth 공개 설정 조회는 제한 환경에서 `EACCES`로 실패했고, 네트워크 허용 후 재실행하여 HTTP 200을 확인했다. 공개 설정만으로 SMTP 전달·비밀번호 복구 redirect 허용 목록·가입/로그인 제한·여러 계정/IP 방어를 검증할 수 없다. 키·원문 응답·사용자 식별자는 기록하지 않았다.

## 서버 변경 파일 (S05-G-B 적용 완료)

| 순서 | 기존 마이그레이션 | 사전 점검 당시 미존재 RPC·추가 내용 |
| --- | --- | --- |
| 1 | [관리 명령](../supabase/migrations/20261119000200_household_management.sql) | `rename_household`, `revoke_household_invite`, `remove_household_member` |
| 2 | [관리자 이전](../supabase/migrations/20261119000300_household_admin_transfer.sql) | `transfer_household_admin`, 활동 종류 제약 확장 |
| 3 | [초대 안전성](../supabase/migrations/20261119000400_household_invite_safety.sql) | `issue_household_invite_with_code`, `join_household_code`, 기존 링크 RPC 보강, 비공개 정책·시도 테이블·코드 해시 |

세 파일을 위 순서로 적용했다. 새 마이그레이션 파일을 중복 생성하지 않았고 기반 SQL도 재적용하지 않았다. 기존 파일은 무조건 재실행 가능한 형태가 아니므로 다시 실행하지 않는다. 다음 새 서버 변경부터 실제 객체·이력을 확인하고 MCP `apply_migration` 또는 정상 연결된 CLI를 우선 사용한다. 이번 SQL Editor 대체 적용 방법과 이력은 아래 기록을 따른다.

S05-G-A에서는 [AGENTS 규칙](../AGENTS.md)의 외부 반영 경계에 따라 읽기 전용 점검만 수행했다. 이후 사용자가 서버에 세 파일을 적용하는 선택을 확인하여 S05-G-B를 실행했다. 이 확인을 새 제품 정책 확정이나 계정 생성·메일 발송 승인으로 확대하지 않았다.

## S05-G-B 실제 서버 적용 결과

2026-11-20 사용자 확인 후 Supabase 프로젝트 `myknoctsdppsmjmmkzij`의 main/Production DB에 적용했다. 이 턴에서는 Supabase MCP 도구가 연결 목록에 없었고 CLI도 없었다. Windows Computer Use는 native pipe 연결 실패였다. 통합 브라우저에서는 로그인된 프로젝트가 확인돼 SQL Editor를 이용했다. 사용자 인증 입력은 자동화하지 않았다.

- 각 파일의 SQL과 적용 이력을 같은 트랜잭션에서 저장했다. 동일 버전이 이미 있으면 오류로 중단하도록 했고 lock timeout 5초·statement timeout 60초를 적용했다. 세 파일 모두 성공 결과를 확인한 후 다음 파일로 진행했다.
- 없었던 `supabase_migrations.schema_migrations`를 표준 `version`·`name`·`statements` 형식으로 준비하고 RLS를 켰다. anon/authenticated의 스키마·테이블 접근을 차단했다. 각 버전에 실제 실행 SQL 1개 batch를 저장했다. 원본 로컬 마이그레이션은 변경하지 않았다.
- SQL Editor 자동 들여쓰기로 저장된 SQL은 원본 파일과 바이트 단위로 일치하지 않는다. 세 버전 모두 공백 제거 후 MD5와 문자 수를 로컬 파일에 대조해 일치를 확인했다(`matches_local_without_whitespace=true` 3건). 원문 그대로의 비교 실패와 공백 정규화 비교 성공을 구분한다.
- 기존 기반 `20261119000100`은 이번에 실행하거나 적용 이력으로 표시하지 않았다. 이후 CLI 배포 전에 실제 기반 정의를 대조하고 과거 수동 적용 이력을 복구해야 한다. 그 전에는 자동 `db push`를 실행하지 않는다. [공식 이력 관리·repair 기준](https://supabase.com/docs/guides/deployment/database-migrations#diagnosing-and-fixing-sync-errors)

| 적용 버전 | 이름 | 이력·SQL 대조 |
| --- | --- | --- |
| `20261119000200` | `household_management` | 이력 1건, 공백 정규화 후 로컬과 일치 |
| `20261119000300` | `household_admin_transfer` | 이력 1건, 공백 정규화 후 로컬과 일치 |
| `20261119000400` | `household_invite_safety` | 이력 1건, 공백 정규화 후 로컬과 일치 |

적용 후 2026-11-20 **11:14 KST** 실제 카탈로그 조회 결과:

- `catalog_prerequisites_met=true`. public RPC 9개 모두 정확한 인자 형식으로 존재하고 authenticated만 실행 가능하며 SECURITY DEFINER·빈 search_path를 유지한다.
- 관련 테이블 9개 모두 존재하고 RLS 활성. 비공개 5개 테이블의 anon/authenticated 데이터 접근 차단, `code_hash` 열 존재를 확인했다.
- 정책: `max_members=20`, `code_attempt_limit=5`, `code_window_seconds=900`.
- 내부 helper 3개(`invite_code_digest`, `issue_invite`, `accept_invite`)는 anon/authenticated 실행 불가다. 이력 테이블도 RLS 활성·직접 데이터 접근 차단 상태다.
- 인증 사용자/확인된 이메일은 여전히 0명이다. 실제 JWT·PostgREST의 실패 집계 커밋, 계정·가구 흐름, 별도 세션 경쟁·메일·기기는 실행하지 않았다.
- 적용 후 Dashboard Advisor: Security 오류 0·WARN 9·INFO 5, Health 오류/경고/INFO 0, Performance 오류/경고 0·INFO 6. Security WARN 9개는 인증 사용자용 SECURITY DEFINER RPC 9개에 대한 기존 유형이다. 권한 설정을 확인했지만 실제 사용자 우회 거절 검증까지 통과한 것은 아니다.

앱·UI·패키지·로컬 마이그레이션 코드를 변경하지 않아 로컬 검사와 번들은 재실행하지 않았다. 마지막 로컬 `check` 결과는 아래 S05-G-A 기록을 유지한다. 이 단계의 새 검증 근거는 실제 서버 적용 성공·이력·카탈로그·권한·정책·Advisor 조회다.

## 추가로 확인한 인증 구현 공백

2026-11-20 점검 당시에는 메일 요청만 있었고 복구 콜백·새 비밀번호 저장이 없었다. 2026-11-23 S04-B에서 전용 경로·토큰/코드 교환·새 비밀번호 저장과 로컬 검사를 추가했다. 현재 계약과 서버 redirect/메일/기기 재개 조건은 [비밀번호 복구](AUTH_RECOVERY.md), 최종 검사 결과는 [상태 파일](../PROJECT_STATE.md)을 따른다. 실제 메일 전달·서비스 비밀번호 변경·모바일 복구 링크는 미검증이며 서버 적용만으로 S04 전체를 완료하지 않는다.

2026-11-24에는 비어 있던 Auth redirect 허용 목록에 웹 검증용 `http://localhost:8081/reset-password` 한 건을 추가하고 새로고침 후 유지됨을 확인했다. Site URL은 기존 `http://localhost:3000`이며 native/Expo Go 주소는 추가하지 않았다. 사용자 지정 SMTP 비활성·기본 복구 템플릿의 `{{ .ConfirmationURL }}` 링크도 읽기 전용으로 확인했다. 수신 가능한 테스트 계정 지정 전이므로 메일 발송·비밀번호 변경·새 계정/가구 생성은 실행하지 않았다. 이 작업은 S05-G-C의 실제 JWT·다중 계정·경쟁 검증 통과가 아니다.

이후 같은 날 **10:50 KST**, 사용자가 지정한 계정으로 앱에서 복구 메일을 한 번 요청해 Auth `/auth/v1/recover` HTTP **200**·앱 성공 안내를 확인했다. 메일 주소·원문 링크·자격증명은 기록하지 않았다. 실제 수신·링크 진입·비밀번호 저장·재로그인은 사용자 진행 대기다. 이 요청 접수만으로 S04 또는 S05-G-C를 완료하지 않는다.

이후 사용자가 메일 수신·앱 복구 화면의 만료 안내를 제보했다. URL 정리 뒤 Linking 알림이 유효한 폼을 닫는 오류를 재현/수정하고 전체 로컬 검사·플랫폼 번들·합성 세션의 웹 회귀를 통과했다. 검증 뒤 같은 계정에 새 복구 메일을 1회 요청해 HTTP **200**을 확인했다. 실제 유효한 폼·비밀번호 저장/재로그인은 계속 사용자 진행 대기이며 [상세 진단](AUTH_RECOVERY.md)을 따른다. 서버 설정·DB·계정 비밀번호는 변경하지 않았다.

## 로그와 서비스 진단

최근 24시간 로그는 상태·오류 코드만 집계했다. HTTP 401·404와 PostgreSQL `42501`·`42P01`이 존재한다. 요청 본문·URL query·사용자·JWT·IP를 읽거나 저장하지 않았고, 집계만으로 특정 앱 요청의 원인을 확정하지 않았다.

- 보안 advisor: 인증 사용자 실행 가능한 SECURITY DEFINER RPC 3개 WARN. 현재 설계는 인증 사용자에게만 제한된 RPC를 제공하고 내부에서 `auth.uid()`·권한을 검사한다. 임의로 INVOKER로 바꾸지 않는다. 실제 JWT에서 우회 거절 검증은 남아 있다. [진단 기준](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable)
- 비공개 테이블 RLS 정책 없음 INFO 3개. 직접 읽기를 허용하지 않는 설계이며 anon/authenticated 테이블 권한 차단을 함께 확인했다. 공개 조회 정책을 추가하지 않는다. [진단 기준](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy)
- 성능 advisor: FK 인덱스 없음 INFO 4개(`household_activity.actor_id`, `households.created_by`, 초대의 `issued_by`·`consumed_by`), 미사용 인덱스 INFO 2개. 후속 성능 검토 항목으로 유지한다. [FK 기준](https://supabase.com/docs/guides/database/database-linter?lint=0001_unindexed_foreign_keys), [미사용 기준](https://supabase.com/docs/guides/database/database-linter?lint=0005_unused_index)
- 상태 advisor: 알림 없음. 애플리케이션 흐름 통과를 뜻하지 않는다.

## 로컬 검증

- 사전 점검 SQL을 PGlite에서도 실행했다. 기반만 적용하면 준비 미충족, 네 마이그레이션을 모두 적용하면 준비 충족, 익명 RPC 실행 권한 부여·RLS 해제·비공개 테이블 조회 권한 부여 시 각각 준비 미충족을 확인했다(5개 시나리오 통과). Auth 통계 열은 이 일회성 로컬 검사에서만 보충했으며 서버나 기존 픽스처는 바꾸지 않았다.
- `npm.cmd run check`: **통과**, 종료 코드 0. 타입·린트, Jest **12 suites/47 tests**, 하네스 **4 tests**, DB **10 tests** 통과. `reports/check.json`의 전체 및 다섯 단계가 모두 `passed`다(2026-11-20 10:13 KST 종료). 앱·UI·패키지 변경이 없어 이번 단계에서는 플랫폼 번들·의존성 호환 검사를 다시 실행하지 않았다. 기존 SDK 권장 패치 불일치 3건은 후속 항목으로 유지한다.

## 재개 순서와 미실행 항목

1. **S05-G-B 서버 스키마 준비 완료**: 세 파일 재적용·재승인은 필요 없다. S04-B 복구 콜백·새 비밀번호 저장의 로컬 구현은 추가됐으며, 실제 복구 링크·메일·서비스 저장 검증과 S05-G-C를 재개한다. [복구 재개 조건](AUTH_RECOVERY.md)을 따른다. 기존 기반 수동 적용 이력은 이후 CLI 배포 전 별도 대조·복구한다.
2. **S05-G-C 실제 JWT 검증**: 앱에서 메일 확인을 마친 테스트 계정을 준비한다. 비밀번호·JWT를 채팅/문서로 공유하지 않는다. 관리자/참여자 기본 흐름에는 2계정, 동일 초대 경쟁에는 관리자+서로 다른 참여자 3계정이 필요하다. 가구 생성/선택·목록 RLS·초대 발급/코드·링크 교차 소비·재시도·취소·제거·관리자 이전과 이전 직후 권한 철회를 실제 사용자 세션으로 확인한다. 서버에 남을 테스트 데이터의 범위를 정하고 실제 가족 데이터를 사용하지 않는다.
3. 코드 실패 5회 후 6번째 거절, 다른 UUID·코드에서도 동일 창 제한, 15분 경과 후 재시도와 **HTTP 200 오류 결과의 실제 시도 횟수 커밋**을 확인한다. 요청 원문·JWT를 저장하지 않는다.
4. **별도 세션 경쟁**: 마지막 정원 자리의 링크/코드 동시 참여, 재발급/취소/제거/이전과 참여 경합을 확인한다. PGlite·단일 SQL 세션 검사를 경쟁 통과로 기록하지 않는다. Auth 가입/로그인 제한·여러 계정/IP 방어는 관리 설정과 함께 별도로 확인한다.
5. **S04 복구 후속 작업**: 복구 콜백·비밀번호 변경 구현과 메일 확인·복구 링크의 실제 전달/만료/재사용·앱 재시작 세션을 검증한다. D-03 소셜 제공자 선택은 계속 사용자 확인 필요다.
6. **S02-B 기기 검증**: Android/iOS의 cold/warm 초대 진입, Clipboard/OS Share, SecureStore 선택 복원·앱 복귀·서버 제거 후 권한 재조회. 실제 기기 미준비 상태를 유지한다.

위 검증 전에는 S05-G와 부모 S02·S04·S05를 완료 처리하거나 S06 완료 선행으로 간주하지 않는다.
