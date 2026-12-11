# 집모리 현재 작업 상태

기준일: 2026-12-11 KST

Git 반영 요청(2026-12-04): 사용자가 기존 원격 `bomimee/zipmori`의 `main`에 현재 프로젝트를 올리도록 요청했다. 앱·테스트·마이그레이션·설계/검증 문서·원본 기획 자료를 반영 대상으로 정리했고, `.env`·의존성·개발 캐시·검사 로그·빌드 결과물은 기존 ignore 규칙으로 제외한다. 텍스트 후보 99개 파일의 비밀키/토큰 패턴 검사에서 발견 사항은 없었다. README 말미의 혼합 인코딩 조각도 정리해 UTF-8 텍스트로 읽히도록 했다. 이번에는 앱 코드를 추가 변경하지 않아 직전 16:39 KST 전체 check와 전 플랫폼 export 통과 결과를 재사용한다. 아래 과거 기록의 ‘커밋 없음’은 해당 작업 당시의 상태다. 앱 외부 배포·DB 반영은 이번 요청 범위에 없다.

## 다음 작업

- **최신 작업(2026-12-11): S15-A/B 통합 검색과 가족 활동 로컬 구현·검증**. S14를 `feat/s14-home-calendar`에 커밋(`435901f`)·푸시하고 `develop` 대상 PR #1을 연 뒤 자동 진행했다. 이 계획은 `feat/s15-search-activity`(S14 브랜치에서 분기)에 커밋해 PR을 연다(병합은 사용자). 새 마이그레이션 `20261211001100_search.sql`·`20261211001200_activity.sql`(**로컬 PGlite만, 실제 서버 미적용**)에는 통합 검색 `search_household`(INVOKER라 물건·장소·할 일·만료일 행 정책이 결과·제목·건수를 모두 거름, TC-018), 최근 검색어 테이블·조회·지우기(본인만, 최신 10개, 구성원 제거 시 삭제), 물건 이력 `item_events`(트리거·기존 물건 백필), 가족 활동 `list_family_activity`(DEFINER, 삭제된 원본 기록은 남기고 표시, 민감 만료일 갱신·준비 할 일 기록은 `deadline_readable`, 유형·구성원·기간·커서·전체 건수)가 들어 있다. 홈 `검색`→COM-003(`/search`), 가족 탭 `가족 활동 보기`→FAM-003(`/activity`)을 연결했다. 최종 `check` **19:02 KST 전체 통과**(앱 **46 suites/250 tests**, 하네스 **4**, DB **77**, 타입·린트), 전 플랫폼 export 통과. 상세는 하단 **S15-A/B** 기록을 따른다. TC-018 로컬 목표는 달성했지만 부모 S15는 서버 적용·실제 계정의 민감 항목 격리·서버 시계 검증 전까지 **미완료**다.
- **이전 작업(2026-12-11): S14-A/B 홈과 통합 캘린더 로컬 구현·검증**. S13을 `develop`에 커밋(`fe03763`)한 뒤 자동 진행했다. 사용자 지시("지금 계획 마무리 후 커밋하고 PR까지", "매 계획이 끝나면 커밋하고 PR까지")에 따라 계획마다 기능 브랜치(`feat/sNN-…`)에 커밋해 원격에 올리고 `develop` 대상 PR을 연다(병합은 사용자). 새 마이그레이션 `20261211001000_home_calendar.sql`(**로컬 PGlite만, 실제 서버 미적용**)에는 새 테이블 없이 홈 집계(`get_home_summary`), 내 할 일·공동 작업 카드(`list_home_tasks`), 캘린더 일정(`list_calendar_events`, 최대 42일·유형·담당자 필터) 조회가 들어 있다. 세 조회는 모두 INVOKER라 행 정책이 그대로 적용되어 볼 수 없는 민감 만료일·준비 할 일은 목록에도 건수에도 들어가지 않는다(P-05·D-10). 홈 탭(HOM-001)과 일정 탭(CAL-001 월/주 달력·선택일 목록·원본 상세 이동·선택일로 할 일/만료 등록), EXP-001 `달력으로 보기`를 연결했다. 최종 `check` **17:29 KST 전체 통과**(앱 **41 suites/235 tests**, 하네스 **4**, DB **64**, 타입·린트), 전 플랫폼 export 통과. 상세는 하단 **S14-A/B** 기록을 따른다. TC-014 로컬 목표는 달성했지만 부모 S14는 서버 적용·실제 계정의 민감 항목 건수 격리·서버 시계 검증 전까지 **미완료**다.
- **이전 작업(2026-12-11): S13-A/B 만료일과 공개 범위 로컬 구현·검증**. S12를 `develop`에 커밋(`1c6d6ef`)한 뒤 자동 진행했다. 새 마이그레이션 `20261211000900_deadlines.sql`(**로컬 PGlite만, 실제 서버 미적용**)에는 만료일·선택 구성원·갱신 이력 테이블, 등록·수정·갱신·삭제·준비 할 일 만들기 명령과 목록·상세·이력·준비 할 일 조회, P-05 공개 범위(가족 전체·나만 보기·선택한 가족만, 관리자 예외 없음), D-11 편집 권한(가족 전체는 모두 수정, 민감 항목과 공개 범위는 등록한 사람만), D-10 준비 할 일(`task_visible`을 좁혀 만료일 범위를 그대로 따름, 담당은 읽을 수 있는 사람만, 범위를 좁히면 담당 해제), 회차로 중복 갱신 차단(TC-016), 지난 날짜 저장(TC-015), 민감 항목 이름을 넘기지 않는 알림 예약(S16 연계)이 들어 있다. EXP-001~003 화면(`/deadlines/*`), 일정 탭 진입, 준비 할 일 등록(`/tasks/new?deadline=`)을 연결했다. 최종 `check` **16:36 KST 전체 통과**(앱 **37 suites/218 tests**, 하네스 **4**, DB **59**, 타입·린트), 전 플랫폼 export 통과. 상세는 하단 **S13-A/B** 기록을 따른다. TC-015·016 로컬 목표는 달성했지만 부모 S13은 서버 적용·실제 계정의 민감 항목 격리·별도 세션 동시 갱신·실제 발송(S16) 검증 전까지 **미완료**다.
- **이전 작업(2026-12-11): S12-A/B 소모품 교체 관리 로컬 구현·검증**. S11-B를 `develop`에 커밋(`36b435e`)한 뒤 자동 진행했다. 새 마이그레이션 `20261211000800_consumables.sql`(**로컬 PGlite만, 실제 서버 미적용**)에는 소모품·교체 이력·알림 예약(아웃박스) 테이블, 등록·수정·교체·삭제 명령과 목록·상세·이력 조회, 회차 유일 제약으로 중복 완료 차단(TC-010), 교체 시 이력+다음 교체일+예약 교체의 한 트랜잭션(TC-009), 달력 월 계산(TC-008), service_role 전용 예약 가져가기(S16 첫 흐름), P-04 받는 사람, 소모품 있는 물건 삭제 거절이 들어 있다. CNS-001~003 화면(`/consumables/*`)과 물건 탭·물건 저장 후·물건 상세 진입, 물건 상세의 연결 소모품을 연결했다. 작업 중 S12-A 초안의 받는 사람(없으면 가족 전체)이 기존 **P-04**와 충돌하는 것을 찾아 담당자→등록한 사람→없음(재지정 필요 표시)으로 바로잡았다. 최종 `check` **15:20 KST 전체 통과**(앱 **34 suites/197 tests**, 하네스 **4**, DB **53**, 타입·린트), 전 플랫폼 export 통과. 상세는 하단 **S12-A/B** 기록을 따른다. TC-008~010 로컬 목표는 달성했지만 부모 S12는 서버 적용·실제 계정·별도 세션 동시 완료·실제 발송(S16) 검증 전까지 **미완료**다.
- **이전 작업(2026-12-11): S11-B 반복 설정 화면 로컬 구현·검증**. S11-A를 `develop`에 커밋(`611f771`)한 뒤 자동 진행했다. TSK-005 화면(`/tasks/repeat?id=`)에서 반복 사용·유형·간격·요일·일자·종료일·미리 알림을 정하고 서버 미리보기 5회를 본다. 상세의 `반복:` 표시·`반복 설정`·반복 회차 단위 삭제 안내, 등록의 `저장 후 반복 설정`(기한 필수), 할 일 탭의 `반복 할 일 추가`, 반복 회차 수정 범위 안내, 목록 첫 쪽 전 회차 보충 호출을 연결했다. 마이그레이션 변경 없음. 최종 `check` **14:22 KST 전체 통과**(앱 **31 suites/177 tests**, 하네스 **4**, DB **47**, 타입·린트), 전 플랫폼 export 통과. 상세는 하단 **S11-B** 기록을 따른다. TC-013 로컬 목표는 달성했지만 부모 S11은 서버 적용·실제 서버 시계·별도 세션 동시 보충 검증 전까지 **미완료**다.
- **이전 작업(2026-12-11): S11-A 반복 규칙·회차 생성 데이터/명령 로컬 구현·검증**. S10을 `develop`에 커밋(`f9871d8`)한 뒤 자동 진행했다. S11을 A(데이터·명령·생성)·B(TSK-005 화면·등록/수정 연결)로 나눴다. 새 마이그레이션 `20261211000700_task_repeat.sql`(**로컬 PGlite만, 실제 서버 미적용**)에는 규칙 버전 테이블, (규칙, 날짜) 유일 슬롯, 미리보기와 생성이 함께 쓰는 날짜 함수(월말·윤년·간격·요일), 저장/중지(`set_task_repeat`)·미리보기·보충 명령, 미래 변경 시 손대지 않은 회차만 교체, 반복 회차 단위 삭제, 전체 기간 목록의 반복 표시 제한, 구성원 제거 반영이 들어 있다. 앱 API `src/features/tasks/repeat.ts`를 추가했다. 최종 `check` **13:55 KST 전체 통과**(앱 **30 suites/159 tests**, 하네스 **4**, DB **47**, 타입·린트). 상세는 하단 **S11-A** 기록을 따른다. 화면(S11-B) 전이라 부모 S11은 **미완료**다.
- **이전 작업(2026-12-11): S10 세부 단계·진행률 로컬 구현·검증**. S09-B를 `develop`에 커밋(`9c17f11`)한 뒤 자동 진행했다. 새 마이그레이션 `20261211000600_task_steps.sql`(**로컬 PGlite만, 실제 서버 미적용**)에는 회차별 단계 테이블(최대 50개), 단계 추가·수정·완료/완료 취소·삭제·순서 변경 명령과 조회, 미완료 단계가 남은 할 일의 완료 거절(P-03), 첫 단계 완료 시 자동 시작, 완료된 할 일의 단계 잠금, 단계 이력, 구성원 제거 시 단계 담당 해제가 들어 있다. TSK-004 화면(`/tasks/steps?id=`)과 상세·목록의 진행률·완료 제한을 연결했다. 최종 `check` **13:28 KST 전체 통과**(앱 **29 suites/154 tests**, 하네스 **4**, DB **42**, 타입·린트), 전 플랫폼 export 통과. 상세는 하단 **S10** 기록을 따른다. TC-012 로컬 목표는 달성했지만 부모 S10은 서버 적용·실제 JWT·별도 세션 동시 단계 변경 검증 전까지 **미완료**다.
- **이전 작업(2026-12-11): S09-B 할 일 화면 로컬 구현·검증**. S09-A를 `develop`에 커밋(`9de47d0`)한 뒤 이어서 진행했다. 할 일 탭(TSK-001 목록·필터·검색·바로 완료), TSK-002 등록·수정(담당자 여러 명·기한·우선순위·관련 물건·알림), TSK-003 상세(시작·완료·완료 취소·담당 변경·이력·삭제)와 `/tasks/*` 경로, 물건 상세의 `이 물건 관련 할 일 추가`를 연결했다. 최종 `check` **13:03 KST 전체 통과**(앱 **28 suites/143 tests**, 하네스 **4**, DB **38**, 타입·린트), 전 플랫폼 export 통과. 상세는 하단 **S09-B** 기록을 따른다. S09 로컬 목표(TC-011 포함)는 달성했지만 부모 S09는 서버 적용·실제 JWT·별도 세션 동시 완료 검증 전까지 **미완료**다.
- **이전 작업(2026-12-11): S09-A 할 일 데이터·명령 로컬 구현·검증**. S08을 `develop`에 커밋(`64d3de8`)한 뒤 자동 진행했다. S09를 A(DB/API)·B(화면)로 나눴다. 새 마이그레이션 `20261211000500_tasks.sql`(**로컬 PGlite만, 실제 서버 미적용**)에는 원본·회차·담당자·이력 테이블, 공개 범위 함수 하나(`task_visible`), 등록·수정·상태 변경·삭제 명령과 목록·상세·이력 조회, 구성원 제거 시 미완료 담당 해제 트리거가 들어 있다. 앱 API `src/features/tasks/tasks.ts`와 공통 날짜 `src/shared/dates.ts`를 추가했다. 최종 `check` **12:43 KST 전체 통과**(앱 **26 suites/129 tests**, 하네스 **4**, DB **37**, 타입·린트). 상세는 하단 **S09-A** 기록을 따른다. 화면(S09-B) 전이라 부모 S09는 **미완료**다.
- **이전 작업(2026-12-11): S08 상자 일괄 등록 로컬 구현·검증**. S07-C를 `develop`에 커밋(`4940439`)한 뒤 자동 진행했다. 새 마이그레이션 `20261211000400_item_batches.sql`(**로컬 PGlite만, 실제 서버 미적용**)의 `create_items_in_box`가 상자(BOX)에 이름 최대 50개를 한 명령으로 저장한다(한 행 오류 시 전체 거절, 재시도 1회 저장). ITM-004 화면 `/items/batch`, 물건 탭·상자 상세 진입, 상자만 고르는 장소 선택·새 상자 생성을 추가했다. 최종 `check` **12:13 KST 전체 통과**(앱 **25 suites/123 tests**, 하네스 **4**, DB **30**, 타입·린트). 상세는 하단 **S08** 기록을 따른다. 부모 S08은 서버 적용·실제 JWT 검증 전까지 **미완료**다(TC-006은 로컬 통과).
- **이전 작업(2026-12-11): S07-C 물건·장소 사진 로컬 구현·검증**. S07-A/B를 `develop`에 커밋(`d8a92c9`)한 뒤 자동 진행했다. 새 마이그레이션 `20261211000300_photos.sql`(**로컬 PGlite만, 실제 서버 미적용**)에는 비공개 버킷 `item-photos`(10MB·JPG/PNG/WEBP), 예약→업로드→완료 사진 행, 자기 예약에만 업로드하는 Storage 정책, 물건·장소별 5장 제한, 삭제 트리거, service_role 전용 정리 함수가 들어 있다. 정리 Edge Function 코드(`supabase/functions/photo-cleanup`, **미배포**), `expo-image-picker`, 물건·장소 상세 사진 영역도 추가했다. 최종 `check` **11:49 KST 전체 통과**(앱 **24 suites/114 tests**, 하네스 **4**, DB **26**, 타입·린트). 상세는 하단 **S07-C** 기록을 따른다. 부모 S07은 서버 적용·정리 함수 배포·실제 JWT·실기기 사진 선택 검증 전까지 **미완료**다.
- **이전 작업(2026-12-11): S07-A/B 물건 등록·조회 로컬 구현·검증**. 사용자 지시 "커밋하고 이어서 진행"·"계획이 끝나면 다음 계획 자동 진행"에 따라 S06을 `develop` 브랜치에 커밋(`a15716c`)했다. 이어 S07을 A(DB/API)·B(화면)·C(사진)로 나눠 A/B를 마쳤다. 새 마이그레이션 `20261211000200_items.sql`(**로컬 PGlite만, 실제 서버 미적용**)에는 물건 RPC 7개와 장소 조회 물건 수, 물건 있는 장소 삭제 거절이 들어 있다. ITM-001~003 화면, `/items/*` 경로, LOC-003 물건 목록도 추가했다. 최종 `check` **11:07 KST 전체 통과**(앱 **22 suites/102 tests**, 하네스 **4**, DB **21**, 타입·린트). 전 플랫폼 export도 통과했다. 상세는 하단 **S07-A/B** 기록을 따른다. 부모 S07은 S07-C 사진·서버 적용·실제 JWT 검증 전까지 **미완료**다.
- **이전 작업(2026-12-11): S06 보관 장소 계층 로컬 구현·검증 (S06-A DB/API, S06-B 화면)**. 남은 S04-B 재로그인·S05-G-C·S02-B는 사용자 계정·메일·실기기가 필요한 외부 검증이라 미검증으로 유지했다. 독립적으로 진행 가능한 S06은 로컬에서 진행했다. 새 마이그레이션 `20261211000100_locations.sql`(로컬 PGlite 검증 후 **사용자 승인으로 실제 서버 적용, 10:25 KST 사후 점검 `s06_catalog_ok=true`**), 장소 RPC 5개, LOC-001~003 화면과 `/locations` 경로, 물건 탭 진입을 추가했다. 최종 `check` **09:23 KST 전체 통과**(앱 **19 suites/86 tests**, 하네스 **4**, DB **15**, 타입·린트). 번들 결과와 상세는 하단 **S06 보관 장소 계층** 기록을 따른다. 부모 S06은 실제 JWT 두 가구 격리·별도 세션 동시 이동 검증 전까지 **미완료**다.
- **이전 수정(2026-12-04): 기존 비밀번호 재사용 안내 보완**. 저장 API가 구형 응답의 `error_code`도 읽도록 고쳤다. `same_password`이면 **기존 비밀번호와 같아요. 다른 비밀번호를 입력해 주세요.**를 표시하며 입력값·복구 세션을 유지한다. 관련 **2 suites/19 tests**, 최종 `check` **16:39 KST 전체 통과**(앱 **16 suites/72 tests**, 하네스 **4**, DB **10**, 타입·린트 포함). Android·iOS Hermes·웹 export도 **종료 코드 0**으로 통과했다. 개발 웹 페이지·번들 **HTTP 200**과 새 문구 포함도 확인했다. 사용자는 다른 비밀번호 저장은 정상이라고 확인했으며, 이번에 실제 계정 비밀번호를 다시 변경하지 않았다. 실제 새 비밀번호 재로그인·기기·S05-G-C는 계속 별도 확인 대상이다.
- **이전 장애 진단(2026-12-04 14:23 KST): Supabase 프로젝트 주소 DNS 실패**. 당시 복구 메일 요청이 `ERR_NAME_NOT_RESOLVED`·DNS **NXDOMAIN**으로 실패했다. 사용자 후속 제보는 복구 폼 진입과 다른 비밀번호 저장 정상이다. 따라서 이전 DNS 오류를 현재도 모든 인증 요청을 막는 상태로 단정하지 않는다. 프로젝트 중지 여부·DNS 복구 경위는 직접 확인하지 못했으며 재발 시 하단 진단 절차를 따른다. 이번 코드 수정에서 계정·복구 메일·DB·프로젝트 설정은 변경하지 않았다.
- **최신 실행 확인(2026-12-04 14:13 KST): 개발 서버 재시작·실제 로그인 화면 준비**. 사용자 요청으로 8081 LAN 서버를 시작했고 `/status` **HTTP 200**·`packager-status:running`, 공유된 브라우저의 **집모리 시작하기 로그인 폼**을 확인했다. 현재 직접 테스트할 수 있다. 실행 방식과 범위는 하단 기록을 따른다. 실제 비밀번호 입력·로그인·복구 요청은 실행하지 않았다. 다음 기능 검증은 S04-B 실제 새 비밀번호 재로그인 확인이며 S05-G-C·S06은 시작하지 않았다.
- **이전 재개 점검(2026-12-02): 개발 서버 재시작·전체 검사 통과**. 당시 `/status`·웹 페이지·개발 entry 번들 **HTTP 200**, 최종 `check` **16:55 KST 전체 통과**(앱 **16 suites/70 tests**, 하네스 **4**, DB **10**, 타입·린트 포함). **후속 연결 진단(17:00 KST): 브라우저 도구는 빈 페이지 열기에 성공했지만 8081 서버는 종료된 상태**였다. 실제 포트 리스너 없음·브라우저 `ERR_CONNECTION_REFUSED`·이전 실행 세션 `Unknown process id`를 확인했다. 종료 원인은 미확인이다. 2026-12-04 재시작 결과는 위 최신 실행 확인을 따른다.
- **직전 코드 작업(2026-11-27): 사용자 제보 오류 2건 코드 수정·로컬 검증 완료**. 복구 저장 뒤 이 기기의 세션을 종료하고 새 비밀번호 로그인 폼을 표시하도록 수정했다. 가족·초대·초대 공유 화면의 빈 문자열 조건도 boolean으로 바꿨다. 수정 전 두 문제의 회귀 실패를 확인했고 수정 후 관련 **26 tests**가 통과했다. 당시 최종 `check`는 **08:57 KST 전체 통과**(앱 **16 suites/70 tests**, 하네스 **4**, DB **10**, 타입·린트 포함), Android·iOS Hermes·웹 export도 통과했다. 공유 웹의 가족 진입 화면을 새로고침해 텍스트 콘솔 오류 **0건**을 확인했다. 실제 사용자의 비밀번호를 다시 변경하거나 새 비밀번호 로그인을 대신 실행하지 않았다. 상세는 하단 기록을 따른다.
- **S04-B 복구 콜백·새 비밀번호 저장 구현**. 메일 요청→복구 링크 확인→마스킹된 새 비밀번호/확인→명시적 저장→이 기기의 복구 세션 종료→새 비밀번호 재로그인 흐름이다. 저장 후 `계속하기`로 바로 인증 후 화면에 진입하던 동작은 2026-11-27 사용자 요청으로 교체했다. 토큰·PKCE 교환, URL 제거, 입력 검증, 중복 탭, 만료/실패 재시도, 계정·링크 변경과 늦은 세션 복원 검증은 유지한다. 상세는 하단 S04-B 기록과 [복구 계약](docs/AUTH_RECOVERY.md)을 따른다.
- **S04-B 웹 redirect 준비·인증 UI 보완 완료(2026-11-24)**: 비어 있던 Supabase 허용 목록에 `http://localhost:8081/reset-password` 한 건을 추가하고 새로고침 후 저장을 확인했다. 사용자 지정 SMTP 비활성·기본 복구 메일 템플릿도 확인했다. 개발 웹에서 발견한 빈 텍스트 렌더링·아이콘의 웹 속성 경고를 보정했고 아래 새 기록을 따른다.
- **S04-B 복구 화면 오인 무효화 수정·새 메일 재접수(2026-11-24)**: 첫 복구 요청은 10:50 KST HTTP **200**이었다. 이후 사용자가 메일 링크의 지연과 앱의 만료 안내를 제보했다. URL 정리 후 Linking의 빈 주소 알림이 유효한 폼을 닫는 오류를 재현/수정했고 합성 세션으로 실제 웹에서도 확인했다. 최종 검사 뒤 같은 계정에 새 복구 메일을 1회 요청해 HTTP **200**을 확인했다. 메일 주소·원문 링크·자격증명은 기록하지 않는다.
- 기본 다음 작업(2026-12-11 S15 후 갱신): ① 로컬 작업 **S16 서버 알림 예약과 재시도**(S16-A 교체 알림부터, S16-B 만료일 연계, 서버 작업만)를 자동 진행하고 끝나면 커밋·푸시·PR. ② 사용자 승인 후 **물건(`…000200`)→사진(`…000300`)→일괄 등록(`…000400`)→할 일(`…000500`)→단계(`…000600`)→반복(`…000700`)→소모품(`…000800`)→만료일(`…000900`)→홈 캘린더(`…001000`)→검색(`…001100`)→활동(`…001200`) 마이그레이션 서버 적용**(건마다 승인)과, 별도 승인으로 **사진 정리 Edge Function 배포·비밀·예약 실행**. 적용할 SQL은 LF 줄바꿈 원문이어야 점검 SQL의 해시와 맞는다(저장소에 줄바꿈 규칙 파일이 없어 `core.autocrlf=true` 새 체크아웃은 CRLF가 될 수 있다). ③ 외부 확인은 아래 이전 기준과 같다. 이전 기준(S14 후): ① S15, ② 000200→…→001000 적용. 이전 기준(S13 후): ① S14, ② 000200→…→000900 적용. 이전 기준(S12 후): ① S13, ② 000200→…→000800 적용. 이전 기준(2026-12-11 S09-B 후): ① 로컬 작업 **S10 하위 단계와 진행률**(TSK-004, TC-012)을 자동 진행한다. ② 사용자 승인 후 **물건(`…000200`)→사진(`…000300`)→일괄 등록(`…000400`)→할 일(`…000500`) 마이그레이션 서버 적용**을 진행하고, 별도 승인으로 **사진 정리 Edge Function 배포·비밀·예약 실행**을 진행한다. 그 전까지 연결된 앱의 물건 화면·사진 영역·할 일 기능은 서버 준비 안내를 표시한다. 이전 기준(S08 후): ① S09, ② 물건→사진→일괄 등록 서버 적용. 이전 기준(S07-C 후): ① S08, ② S07 마이그레이션 서버 적용. 이전 기준(S07-A/B 후): ① S07-C→S08, ② S07 물건 마이그레이션 서버 적용. ③ 외부 확인: 실제 JWT·별도 세션 경쟁(S05-G-C·S06·S07 공통), **S04-B 실제 새 비밀번호 재로그인·기기 검증**. 이전 기준(2026-12-11 S06 직후): ① S06 서버 적용(완료), ② S04-B·S05-G-C, ③ S07. 이전 기준: **S04-B 수정한 흐름의 실제 새 비밀번호 재로그인·기기 검증**, 이어서 **S05-G-C 가족 생성/참여 전체·다중 계정 격리·별도 세션 경쟁**. 2026-11-27 사용자가 비밀번호 변경 후 인증 진입을 제보했지만 실제 기존 비밀번호 거절·새 비밀번호 로그인은 아직 별도로 확인하지 않았다. 웹 redirect 한 건은 설정했으며 native/Expo Go 주소는 아직 추가/검증하지 않았다. 부모 S04·S05와 S05-G 전체는 미완료다. S06은 선행 S05 정리 후 진행한다.
- **다음 단계 재개 점검(2026-11-24 11:17 KST)**: 공유 앱은 로그인 화면이며 웹 복구 redirect 한 건도 Dashboard에 유지되어 있다. 최신 메일의 비밀번호 저장·재로그인 결과는 아직 확인되지 않아 사용자에게 진행 상태만 요청했다. 새 메일 요청·비밀번호 변경·가구 생성은 실행하지 않았다. 아래 재개 점검 기록을 따른다.
- **S05-G-A/B 서버 사전 점검·스키마 준비 완료**: 이미 승인된 `20261119000200`→`20261119000300`→`20261119000400`을 적용했고 RPC 9개·관련 테이블 9개·코드 해시·권한·정책의 `catalog_prerequisites_met=true`와 이력 3건을 확인했다. 세 파일을 재적용·재승인 요청하지 않는다. 기반의 과거 수동 적용 이력 대조/복구 전 자동 `db push` 금지. [서비스 검증 기록](docs/S05_SERVICE_VERIFICATION.md)
- 이전 사용자 요청 완료: 이메일 확인을 마친 테스트 계정 1개 생성·비밀번호 로그인(Auth HTTP 200)·JWT/PostgREST 빈 가구 목록(HTTP 200)·검증 세션 로그아웃(HTTP 204). 자격증명은 저장하지 않는다. 가입 이메일 중복 안내는 SDK의 모호한 응답을 구분하지 못하는 기존 한계가 남아 있으며 하단 기록을 따른다.
- 코드 구현·로컬 검증 완료: S01·S02-A, React Native Reusables 설정, S02-B 코드 수준 탭 검증, S03 DB 기반, S04-A 이메일 인증, S04-B 복구 구현, S05-A/B 가족 생성·참여·관리, S05-C 관리자 이전, S05-D 초대 링크/OS 공유·참여 진입, S05-E 가구 없는 세션·선택, S05-F 수동 8자리 코드·계정별 시도 제한·정원 경계, S06-A/B 보관 장소 계층(서버 적용·카탈로그 확인, 실제 JWT 미검증), S07-A/B 물건 등록·조회(서버 미적용), S07-C 물건·장소 사진(서버 미적용·정리 함수 미배포·실기기 미검증), S08 상자 일괄 등록(서버 미적용), S09-A/B 할 일 데이터·명령·화면(서버 미적용), S10 세부 단계·진행률(서버 미적용), S11-A/B 반복 규칙·회차 생성·반복 설정 화면(서버 미적용), S12-A/B 소모품 교체 관리(서버 미적용·실제 발송 S16), S13-A/B 만료일과 공개 범위(서버 미적용·실제 JWT 격리 미검증·실제 발송 S16), S14-A/B 홈과 통합 캘린더(서버 미적용·실제 JWT 건수 격리·서버 시계 미검증), S15-A/B 통합 검색과 가족 활동(서버 미적용·실제 JWT 격리·서버 시계 미검증). 실제 서비스·기기 완료와 구분한다.
- 별도 미완료: **S02-B Android/iOS 실기기 실행·키보드/자동 완성·접근성·인증 딥링크**. QR 서버의 이전 manifest/개발 번들 HTTP 200 기록은 기기 통과가 아니다. 2026-11-24에는 기존 8081 `/status`·웹 개발 번들 HTTP 200과 실제 로그인·복구 메일 폼을 확인했고 서버를 재시작하지 않았다. 웹 개발 번들 로딩 약 69초 사례를 기록하며 바로 준비된 상태로 가정하지 않는다. [S02 검증](docs/S02_VERIFICATION.md)
- UI: React Native Reusables 우선, NativeWind 4.2.7·Tailwind CSS 3.4.17·보라색 테마 유지. 기본 요소는 `src/components/ui/`, 조합은 `src/shared/ui/`. 복구 화면도 기존 PasswordField·Button·Card·StatusMessage를 재사용한다. S07-C에서 `expo-image-picker`(SDK 58 호환 58.0.10)를 `npx expo install`로 추가했고 그 외 새 패키지는 없다.
- 제품 P/D 임시 가정 유지. **D-03 소셜 제공자·D-08 계정 삭제/보존**은 해당 외부 구현 전에 확인한다. 마지막 의존성 호환 검사에서 나온 기존 SDK 권장 패치 불일치 3건과 audit 후속 항목은 그대로 남아 있다.

## 다음 읽을 파일

1. 이 파일과 [AGENTS.md](AGENTS.md).
2. **S16 서버 알림 예약과 재시도(다음 로컬 작업)**: DEVELOPMENT_PLAN의 S16 절, DECISIONS의 P-04·D-06·D-07·D-12와 S12·S13 절(받는 사람·알림 예약 아웃박스·`claim_due_reminders`·민감 알림 제목 숨김), [소모품 계약](docs/CONSUMABLE_DB.md)·[만료일 계약](docs/DEADLINE_DB.md)의 알림 예약 절, 반복 회차 보충([할 일 계약](docs/TASK_DB.md)의 `fill_task_occurrences`), Edge Function 형식은 `supabase/functions/photo-cleanup` 참고. S14·S15는 선행 조건이 아니다. 서버 적용 때는 각 계약 문서의 서버 적용 조건과 `supabase/verification/{s07_item_check,s07c_photo_check,s08_batch_check,s09_task_check,s10_step_check,s11_repeat_check,s12_consumable_check,s13_deadline_check,s14_home_calendar_check,s15_search_activity_check}.sql`을 따른다.
3. S04/S05 외부 검증 재개 시: 하단 **2026-12-04 기존 비밀번호 재사용 안내 수정** 기록과 [복구 계약·외부 재개 조건](docs/AUTH_RECOVERY.md), [서비스 검증 기록](docs/S05_SERVICE_VERIFICATION.md), [개발 하네스](docs/DEVELOPMENT_HARNESS.md). 네트워크 오류가 재발하면 같은 날 **복구 메일 요청의 DNS 오류 진단** 기록을 읽는다.
4. S04 복구 검증에는 `app/reset-password.tsx`, `src/features/auth/{auth,AuthProvider,AuthScreen,ResetPasswordScreen,recoveryLinks,passwordApi}`와 인접 테스트, `src/lib/supabase.ts`를 필요한 범위만 읽는다. DEVELOPMENT_PLAN.md는 S04~S05 절, DECISIONS.md는 D-03과 S04-B 구현 기록만 읽는다.
5. S05-G-C 재개 때만 읽기 전용 사전 점검 SQL·HOUSEHOLD_DB.md의 관련 절·가구 기능/테스트를 읽는다. 이미 적용한 SQL을 다시 실행하지 않는다. 환경 변수는 이름만 확인하고 비밀값을 출력하지 않는다.

S04-B 로컬 구현과 웹 redirect 준비는 완료했다. 실제 복구 메일/서비스 저장·OS 진입·소셜과 S05-G-C는 미검증으로 유지한다. 기존 테스트 계정의 비밀번호를 임의로 바꾸지 않으며 원문 링크·JWT·비밀번호를 문서/보고서에 남기지 않는다.


## 실행과 검사

```powershell
npm.cmd ci
npm.cmd start -- --clear
npm.cmd run check
npm.cmd run check:deps
npm.cmd run export:all
```

- Node 24 LTS, PowerShell npm.cmd/npx.cmd. 시스템 실행 정책 변경 없음
- check = 타입·린트·앱·하네스·DB 테스트. DB만 실행하려면 npm.cmd run test:db. reports/check.json은 단계별 갱신
- export:all은 Android/iOS Hermes·웹 번들, 네이티브 설치·실기기 검증과 다름
- 현재 UI·검사는 외부 키 없이 실행. Metro/Babel 변경 후 서버 캐시 초기화 필요
- Reanimated/Worklets·Expo Crypto·Expo Clipboard·React Native SVG 네이티브 의존성이 추가돼 해당 모듈이 없는 기존 development build는 재빌드 필요

## 이번 UI 설정과 검증

- 설치: 공식 Reusables 레지스트리 Button·Text·Input·Card, NativeWind·Expo 호환 Reanimated/Worklets·RN Primitives
- 설정: components.json, Babel·Metro·Tailwind·global.css, nativewind-env.d.ts, src/lib/utils.ts, 루트 CSS·PortalHost
- Jest: Expo preset에 RN Primitives/NativeWind/CSS interop JSX 변환 허용. 기본 UI를 mock으로 교체하지 않음
- npm.cmd run check: **통과**, 타입·린트 0, 앱 5개 모음/7건 + 하네스 4건
- npm.cmd run check:deps: **온라인 호환 검사 통과**
- npm.cmd run export:all: **Android·iOS Hermes + 웹/CSS 번들 통과**
- 수정 과정에서 CSS 부수 효과 import 선언과 RN Primitives JSX 변환 문제를 해결했고 최종 검사에서 통과 확인
- Windows Reusables CLI 0.7.1 내부 npx 호출 실패로 동일 공식 네이티브 레지스트리를 shadcn 엔진으로 설치. 재현 명령은 docs/UI_COMPONENTS.md
- 갱신: AGENTS.md, README.md, UI 안내·하네스·결정·설계 문서, package.json·lockfile·tsconfig.json
- 원본 기획 자료·30화면 MVP 범위 보존, 커밋·외부 배포 없음

## 남은 검증

- Android 실행을 실제 시도했으나 SDK 경로 없음·adb 명령 없음으로 종료 코드 1. 기본 SDK/Studio 경로·ANDROID_HOME/ANDROID_SDK_ROOT 없음. 기기 설치·실행·시각/키보드/애니메이션 확인은 미완료
- 새 기본 요소와 PortalHost는 번들에 포함됐지만 실제 기기 검증을 통과한 것으로 간주하지 않음
- 카메라·인증 딥링크·푸시는 해당 기능과 베타 전 실기기 확인 필요
- 원격 GitHub Actions 미실행. 로컬 SQL 검증 통과. 실제 Supabase JWT·PostgREST·Storage 합동 검증과 별도 세션 동시 실행 확인은 남아 있다.
- 이전 npm audit moderate 22건은 하네스 문서에 기록. 이번 설치 로그도 22건 보고했으며 강제 SDK 변경은 하지 않음

종료 전 완료·실제 검증·미실행·다음 행동·읽을 파일을 짧게 갱신한다.
## S02 미완료 항목 확인 결과

- src/navigation/__tests__/tabs.test.tsx 추가: 실제 5탭 레이아웃 버튼 왕복과 경로·제목 확인 통과
- 최종 npm.cmd run check: 타입·린트·앱 7건·하네스 4건 모두 통과
- npm.cmd run android -- --host localhost --port 8082 --max-workers 2: SDK/adb 부재로 실패
- 웹 개발 서버는 시작됐지만 브라우저 host/native pipe 연결 불가로 화면 검증 실패. 서버 종료
- docs/S02_VERIFICATION.md에 정확한 완료/미완료·환경 증거·재개 체크리스트 기록
- 이번 앱 구현 변경 없음. 테스트 추가와 Expo 자동 tsconfig include 정리 후 전체 검사. 기존 번들은 재실행 안 함
- 기기 실행 환경 준비와 시각 검증은 계속 미완료로 유지

## S03 완료와 남은 통합 검증

- `supabase/migrations/20261119000100_household_foundation.sql`에 프로필·가구·멤버십·초대, 생성/발급/참여 RPC, 가구 격리 RLS, 비공개 대표 사진, 활동·outbox 추가.
- `supabase/fixtures/`의 합성 사용자와 `scripts/household-db.test.mjs`로 빈 PGlite DB 재적용을 검사한다. `package.json`·lockfile·하네스에 DB 검사 연결. API 계약은 [가구 데이터 계약](docs/HOUSEHOLD_DB.md).
- `npm.cmd run check` 통과. 타입·린트와 앱 7건·하네스 4건·DB 3건 통과. 두 가구 격리, 초대 만료·재발급·중복 처리, 가구 생성과 초대 참여 롤백 확인.
- 현재 Docker·Supabase CLI와 연결된 테스트 프로젝트를 확인하지 못했다. Supabase 호스팅 또는 로컬 컨테이너 마이그레이션, 실제 토큰·파일, 별도 세션 경쟁은 미검증이다. UI 변경이 없어 번들은 재실행하지 않았다.

## Supabase MCP 설정 요청 확인 (2026-11-19)

- 사용자 요청: `supabase` MCP에 프로젝트 `myknoctsdppsmjmmkzij`와 docs·account·database·debugging·development·functions·branching·feedback·notebooks 기능을 지정한다.
- 전역 `C:\Users\USER\.codex\config.toml`에 기존 `supabase` 서버가 있으나, 해당 URL에는 프로젝트와 기능 쿼리 지정이 없다. 등록 여부만 확인했으며 인증·실제 프로젝트 연결은 미검증이다.
- 현재 셸에서 `codex` 명령을 찾지 못했고, 실행 중 프로세스에서 확인한 npm CLI 경로도 호출할 수 없었다. 전역 설정은 세션의 쓰기 허용 범위 밖이므로 변경하지 않았다. 요청한 설정 적용은 미완료다.
- 변경 파일: `PROJECT_STATE.md`만 갱신. 앱 코드 변경이 없어 `npm.cmd run check`는 실행하지 않았다.
- 다음 행동: 사용자 터미널에서 URL 전체를 따옴표로 감싼 `codex mcp add supabase --url "..."` 명령을 실행하고 등록·인증·프로젝트 연결을 확인한다. 이후 S04 진행 전 이 파일과 기존 다음 읽을 파일을 따른다.

## S04-A 이메일 인증 구현 (2026-11-19)

- 완료: Supabase 클라이언트와 SecureStore 세션 저장, 앱 재실행 세션 복구, 이메일 로그인·가입·비밀번호 재설정, 입력 검증·약관 동의·안전한 오류 메시지, 인증 전 진입 화면을 구현했다.
- 그룹 유무별 라우팅은 현재 인증 세션이 있으면 `/(tabs)`, 없으면 인증 화면으로 이동한다. 가구가 없는 세션의 전용 온보딩/가구 선택 라우팅은 S04-B 또는 S05에서 연결한다.
- D-03 소셜 제공자 선택은 사용자 확인 필요 상태를 유지한다. 미확정 소셜 버튼은 노출하지 않았다.
- 변경 파일: `app/index.tsx`, `app/_layout.tsx`, `src/lib/supabase.ts`, `src/features/auth/auth.ts`, `src/features/auth/AuthProvider.tsx`, `src/features/auth/AuthScreen.tsx`, `src/features/auth/__tests__/auth.test.ts`, `package.json`, `package-lock.json`.
- 검증: `npm.cmd run check` 통과(타입체크·린트·Jest 6 suites/8 tests·하네스 4 tests·DB 3 tests), `npm.cmd run export:web` 통과. 실제 Supabase JWT/PostgREST, 메일 발송, 앱 재실행, 복구 딥링크와 실기기 검증은 환경변수·계정·기기 미준비로 미완료다.
- 남은 일: `.env`에 Supabase URL/Publishable Key를 넣고 실제 가입·로그인·복구를 확인한다. 가구가 없는 세션의 가구 생성/초대 진입을 S05와 연결하고, D-03 소셜 제공자 결정을 확인한다.
- 다음 읽을 파일: `DEVELOPMENT_PLAN.md`의 S04~S05, `docs/DECISIONS.md`의 D-03, `docs/HOUSEHOLD_DB.md`, `docs/DEVELOPMENT_HARNESS.md`.

## S05-A 가족 공간 생성·참여 골격 (2026-11-19)

- 완료: 가족 탭을 실제 데이터 화면으로 교체하고, 활성 가구 목록 조회·가구 생성·64자리 초대 토큰 참여 흐름을 연결했다.
- 변경 파일: `src/features/household/household.ts`, `src/features/household/FamilyScreen.tsx`, `app/(tabs)/family.tsx`, `src/navigation/__tests__/tabs.test.tsx`.
- 구현 기준: 기존 `create_household`·`join_household` RPC 사용, 요청 UUID 생성, 이름 1~50자 및 토큰 형식 검증, 입력값 유지, 서버 오류의 안전한 메시지 매핑. 가구 권한·원자성은 S03 SQL/RLS를 재사용한다.
- 검증: `npm.cmd run check` 통과. typecheck·lint·Jest 6 suites/8 tests·harness 4 tests·DB 3 tests 모두 통과.
- 미완료: 실제 Supabase JWT/PostgREST에서 목록·생성·참여, 초대 발급/취소·관리 기능, 별도 세션 동시성은 외부 설정 미준비로 검증하지 않았다. 실기기 검증도 미완료다.
- 다음 읽을 파일: `DEVELOPMENT_PLAN.md`의 S05, `docs/HOUSEHOLD_DB.md`, `docs/DECISIONS.md`의 D-01/D-02, `docs/DEVELOPMENT_HARNESS.md`.

## Supabase 연결 확인 (2026-11-19)

- `.env`의 URL·Publishable Key 설정을 확인했다. 키 값 자체는 출력·기록하지 않았다.
- 실제 Supabase REST 연결은 성공했지만 `GET /rest/v1/households`가 HTTP 404를 반환했다. 대시보드에도 Last migration이 없으므로 `supabase/migrations/20261119000100_household_foundation.sql` 미적용 상태로 판단한다.
- `npm.cmd run check`는 통과했다. Supabase CLI는 현재 셸에서 사용할 수 없다.
- 다음 작업: Supabase SQL Editor에서 해당 마이그레이션을 적용하거나 CLI를 준비한 뒤, 실제 인증·가구 생성·목록 조회·초대 참여를 재검증한다.

## Supabase 마이그레이션 적용 확인 (2026-11-19)

- 사용자가 `20261119000100_household_foundation.sql`을 Supabase SQL Editor에서 적용했다.
- 재확인 결과 `households` REST endpoint와 `create_household` RPC가 모두 HTTP 401을 반환했다. 이는 이전 404와 달리 객체가 존재하며, 현재 요청이 로그인 세션 없이 거절된 상태로 해석한다.
- 다음 작업: 앱에서 이메일 가입·로그인 후 인증 세션으로 가구 목록 조회·생성·초대 참여를 검증한다. 비밀키와 응답 본문은 기록하지 않는다.

## S05-B 가족 관리 명령 (2026-11-19)

- 완료: `supabase/migrations/20261119000200_household_management.sql`에 관리자 전용 가구명 수정·초대 취소·구성원 제거 RPC를 추가했다. 모든 명령은 요청 UUID 재실행을 지원하고, 일반 구성원·타 가구·자기 자신 제거·관리자 제거 우회는 차단한다.
- 변경 파일: `supabase/migrations/20261119000200_household_management.sql`, `scripts/household-db.test.mjs`, `docs/HOUSEHOLD_DB.md`.
- 검증: `npm.cmd run test:db` 통과(4 tests), `npm.cmd run check` 통과(typecheck·lint·Jest 6 suites/8 tests·harness 4 tests·DB 4 tests).
- 미완료: 새 마이그레이션의 실제 Supabase 적용, 앱 화면 연결, 관리자 이전·초대 링크 복사/OS 공유, 실제 JWT 세션 검증.
- 다음 읽을 파일: `src/features/household/FamilyScreen.tsx`, `src/features/household/household.ts`, `docs/DEVELOPMENT_HARNESS.md`.

## S05-B 가족 관리 화면 연결 (2026-11-19)

- 완료: 가족 선택, 활성 구성원·역할 조회, 관리자 전용 가족명 수정·초대 발급/취소·구성원 제거 화면을 연결했다. 초대 토큰은 32바이트 CSPRNG로 생성하고 발급 성공 후 화면 메모리에만 보관한다. 현재 프로필 RLS 계약상 타인 표시 이름은 조회하지 않고 사용자 ID 축약값을 표시한다.
- 변경 파일: `src/features/household/household.ts`, `src/features/household/FamilyScreen.tsx`.
- 검증: `npm.cmd run check` 통과(typecheck·lint·Jest 6 suites/8 tests·harness 4 tests·DB 4 tests). 탭 통합 테스트는 통과했으나 현재 환경에서 Expo 라우터 테스트가 느리게 실행됐다.
- 미완료: 실제 Supabase JWT 세션에서 관리 화면 검증, 운영 Supabase에 S05-B 마이그레이션 적용 확인, 초대 링크 복사/OS 공유, 관리자 이전. 관리자 이전 RPC/데이터 계약이 아직 없어 임의 구현하지 않았다. 실기기 검증도 미완료다.
- 다음 읽을 파일: `docs/DEVELOPMENT_HARNESS.md`, `docs/HOUSEHOLD_DB.md`, `supabase/migrations/20261119000200_household_management.sql`, `DEVELOPMENT_PLAN.md`의 S05~S06.

## S05-C 관리자 이전 구현과 로컬 검증 (2026-11-19)

- 구현: 관리자 이전 RPC와 대상 확인 화면을 연결했다. 같은 가구의 활성 일반 구성원만 대상으로 선택한다. 가구 잠금 아래 대상 승격·본인 강등·가구 버전 증가·본인 발급 미사용 초대 취소·활동/outbox·요청 영수증을 원자적으로 저장한다. 자기 이전·일반 구성원/타 가구 사용자의 조작·제거된 대상은 차단한다. 사용자 확정 정책으로 변경하지 않았으며 D-08 탈퇴 정책도 유지한다.
- 재시도·권한: 확인 시 UUID/대상/버전을 고정하고 네트워크 오류는 같은 요청으로 확인한다. 이미 처리된 요청은 과거 영수증만 반환하며 다시 역할을 바꾸지 않는다. 버전 충돌·권한/대상 오류는 새로고침 후 다시 선택한다. 성공 후 초대 토큰을 지우고 현재 역할을 다시 조회하며, 조회 전에는 관리자 조작을 차단한다. 가구 전환 시 지연된 이전 가구 응답도 무시한다.
- 모바일 보완: SDK 호환 `expo-crypto ~58.0.8`를 추가했다. 요청 ID의 비UUID 대체 문자열을 없애고 `randomUUID()`를 사용하며, 초대는 개발용 비보안 난수 대체가 없는 `getRandomBytesAsync(32)`로 만든다. 기존 development build 재빌드가 필요하다.
- 변경 파일: `supabase/migrations/20261119000300_household_admin_transfer.sql`, `scripts/household-db.test.mjs`, `src/features/household/household.ts`, `src/features/household/FamilyScreen.tsx`, `src/features/household/__tests__/FamilyScreen.test.tsx`, `src/features/household/__tests__/household.test.ts`, `package.json`, `package-lock.json`, `docs/HOUSEHOLD_DB.md`, `docs/DECISIONS.md`, `docs/DEVELOPMENT_HARNESS.md`, 이 상태 파일. 상단의 오래된 S04 다음 작업 안내도 실제 구현과 맞췄다.
- 최종 `npm.cmd run check`: **통과**, 종료 코드 0. 타입·린트, Jest **8 suites/16 tests**, 하네스 **4 tests**, DB **6 tests** 모두 통과했다. `reports/check.json`의 전체/단계별 status가 모두 `passed`임을 확인했다. 편집기 진단도 변경한 앱/테스트 파일 오류 없음이다.
- 검증 경계: DB에서 이전 직후 기존 관리자의 초대·이름 변경·제거·대표 사진 쓰기 거절과 새 관리자 권한, 활성 멤버 조회 유지, 오래된 버전 차단, 역할을 되돌린 뒤 과거 요청 재시도, 제거된 요청자 재시도 차단을 확인했다. outbox 실패를 주입해 역할 두 건·버전·초대 취소·활동·영수증의 전체 롤백도 확인했다. 화면은 확인/닫기·중복 탭·응답 유실·버전 충돌·권한 재조회·가구 간 지연 응답을 실제 Reusables 컴포넌트로 검사했다. API 경계는 테스트 대체이며 실제 JWT 검증은 아니다.
- 최종 `npm.cmd run export:all`: **통과**, 종료 코드 0. 마지막 화면 간격 변경까지 반영한 Android·iOS Hermes·웹/CSS 번들을 재생성했다. APK/IPA 빌드·실기기 실행·시각 검증을 의미하지 않는다.
- 수정 과정: 첫 검사의 BOM 린트 경고와 Supabase 일반 객체 오류의 메시지 분류를 수정했다. 다음 검사에서 화면 첫 렌더링이 기본 5초 제한을 넘어 실패해 해당 통합 모음만 30초로 조정했다. 이후 전체 검사를 다시 실행해 위 최종 통과를 확인했다.
- `npm.cmd run check:deps`: **실패**, 종료 코드 1. 제한 환경 EACCES 후 네트워크 허용 재검사에서 기존 Expo/Router/Jest Expo의 권장 패치 불일치 3건을 확인했다. 현재→권장: `expo 58.0.25 → ~58.0.26`, `expo-router 58.0.31 → ~58.0.32`, `jest-expo 58.0.14 → ~58.0.15`. 추가한 Expo Crypto는 불일치 목록에 없었다. 기존 패키지는 임의 갱신하지 않았으며 후속 호환 패치 정리가 필요하다. 설치 audit 보고는 기존과 같은 moderate 22건이다.
- 미완료: Supabase에 `20261119000200`·`20261119000300` 마이그레이션 적용 확인, 실제 JWT/PostgREST 관리자 이전·메일/세션·복구 링크, 별도 DB 세션의 동시 이전/제거/초대, 모바일 보안 난수·UI 실기기 검증. 이번에는 외부 마이그레이션 적용·배포·커밋을 하지 않았다. S02·S04·S05의 전체 완료로 기록하지 않는다.
- 다음: **S05-D 초대 링크 복사/OS 공유·참여 진입 연결**. 가구가 없는 세션의 생성/참여 라우팅, 수동 짧은 코드·시도 제한·정원 정책, 실제 서버 통합 검증도 남아 있다. 기존 SDK 권장 패치 정리는 별도 후속 항목이다. S06은 S05 선행 범위를 정리한 뒤 진행한다.
- 다음 읽을 파일: `DEVELOPMENT_PLAN.md`의 S05, `docs/HOUSEHOLD_DB.md`, `docs/DECISIONS.md`의 D-01/D-02·S05-C, `src/features/household/household.ts`·`FamilyScreen.tsx`·인접 테스트, `app/_layout.tsx`·`app/index.tsx`·`src/features/auth/AuthProvider.tsx`, `docs/DEVELOPMENT_HARNESS.md`.

## S05-D 초대 링크 복사/OS 공유·참여 진입 (2026-11-19)

- 코드 구현·로컬 검증 완료: 발급한 초대를 `zipmori:///invite?token=<64자리 토큰>`으로 복사/OS 공유한다. 같은 초대를 재사용하며 공유 취소·복사 실패를 성공으로 표시하지 않는다. 만료 경계부터 내보내기를 막고 취소·가구 전환·관리자 이전 시 액션을 제거한다. 토큰 원문을 가족 관리 화면에 표시하지 않는다.
- 초대 경로는 토큰 형식/중복 매개변수를 검사하고 매개변수에서 제거해 화면 메모리에서만 유지한다. 로그인 전이면 기존 이메일 인증 화면을 사용하고, 로그인 후 명시적 참여 확인을 받는다. 앱/화면을 닫으면 원래 링크를 다시 열도록 안내한다. 웹 도메인·Universal Links·미설치 기기 안내 페이지는 이번 범위에 없다. 기존 scheme이 등록된 앱 설치가 필요하다.
- 참여는 기존 `join_household` RPC와 RLS를 재사용하며 새 DB 마이그레이션은 없다. 중복 탭을 막고 네트워크 오류는 동일 UUID로 확인한다. 계정·초대 변경 중 지연 응답은 무시한다. 가족 화면에서도 같은 파서로 링크/64자리 토큰을 붙여 넣고, 새로 생성/참여한 가구를 서버 목록에서 선택한다. 짧은 수동 코드 구현으로 간주하지 않는다.
- 변경 파일: `app/invite.tsx`, `app/(tabs)/family.tsx`, `src/features/auth/AuthScreen.tsx`, `src/features/household/{household.ts,FamilyScreen.tsx,inviteLinks.ts,InviteScreen.tsx,InviteShareActions.tsx}`, 인접 테스트 5개(`FamilyScreen`, `household`, `inviteLinks`, `InviteShareActions`, `invite-route`), `package.json`·lockfile, `docs/{HOUSEHOLD_DB,DECISIONS,DEVELOPMENT_HARNESS}.md`, 이 상태 파일. 원본 기획 자료 보존, 커밋·외부 배포 없음.
- 의존성: SDK 호환 `expo-clipboard ~58.0.4` 추가. 제한 환경 EACCES 후 네트워크 허용 설치 성공. 기존 Expo/Router/Jest Expo 버전은 변경하지 않았다. 설치 audit은 moderate 22건을 보고했다. 기존 development build 재빌드가 필요하다.
- 최종 `npm.cmd run check`: **통과**, 종료 코드 0. 타입·린트, Jest **11 suites/28 tests**, 하네스 **4 tests**, DB **6 tests** 모두 통과했다. 실제 결과 보고서는 `reports/check.json`이다.
- 테스트 경계: 실제 Expo Router·AuthProvider·이메일 폼·Reusables를 통한 앱 scheme 초기 진입→로그인→참여 확인→가구 선택, 토큰 매개변수 제거, 새 초대/계정 전환 중 지연 응답, 중복 탭·동일 UUID 재시도를 검사했다. 공유 취소/실패·복사 실패·72시간 정확한 만료 경계·초대 취소와 관리자 이전 후 액션 제거도 확인했다. Supabase API·Clipboard·OS Share는 테스트 경계 대체이며 실제 JWT·기기 검증이 아니다.
- 최종 `npm.cmd run export:all`: **통과**, 종료 코드 0. Android·iOS Hermes와 웹/CSS 번들을 생성했다. APK/IPA 빌드·실기기 설치·딥링크/OS 공유 동작 확인은 미실행이다.
- `npm.cmd run check:deps`: **실패**, 종료 코드 1. 제한 환경 EACCES 후 온라인 재검사에서도 기존 권장 패치 불일치 3건(`expo 58.0.25 → ~58.0.26`, `expo-router 58.0.31 → ~58.0.32`, `jest-expo 58.0.14 → ~58.0.15`)이 유지됐다. 새 Clipboard는 불일치 목록에 없었다. 후속 호환 패치 정리가 필요하다.
- 수정 과정: 첫 검사에서 테스트용 Share 응답 타입, effect 내 동기 상태 변경, 초기 라우터 호출 실패를 확인했다. 화면 컨텍스트의 매개변수 교체로 주소를 정리하고 현재 입력에서 상태를 갱신하도록 수정했다. 경로의 매개변수 타입 오류까지 고친 뒤 전체 검사·전 플랫폼 번들을 재실행해 위 통과를 확인했다.
- 남은 일: 실제 Supabase 관리/이전 마이그레이션 적용 확인·JWT/PostgREST·메일/복구 링크·별도 DB 세션 경쟁, Android/iOS의 Clipboard/Share와 앱 종료/실행 상태 링크 진입. 가구 없는 세션 전용 진입, 수동 짧은 코드·서버 시도 제한·정원 경계도 남아 있다. S02·S04·S05 부모 세션은 미완료다.
- 다음 목표: **S05-E 가구 없는 세션의 생성/참여·가구 선택 진입 정리**. 먼저 상단 다음 읽을 파일을 읽는다. SDK 권장 패치 정리와 실제 기기 검증은 별도 후속 항목으로 유지한다.

## S05-E 가구 없는 세션·공통 가구 선택 진입 (2026-11-19)

- 코드 구현·로컬 검증 완료: 로그인 세션 복구 뒤 가구 목록을 조회해 0개는 탭 밖 생성/참여 화면, 1개는 해당 가구, 여러 개는 유효한 마지막 선택 또는 명시적 선택으로 연결한다. 선택 후 홈으로 이어지고 가족 탭에서 바꾼 선택도 홈에 반영한다. 홈의 연결 전 고정 문구를 실제 선택한 가구명과 기능 준비 안내로 바꿨다. 기존 Reusables와 가족 생성/참여 폼을 재사용했다.
- 공통 상태·권한: HouseholdProvider가 계정별 목록·선택을 관리한다. 저장된 ID와 생성/참여 응답은 서버 목록에 있을 때만 선택한다. 조회 실패는 빈 목록/생성 화면으로 바꾸지 않으며 오류·재시도를 제공한다. 탭 직접 URL에도 인증/가구 확인을 적용한다. `/start`를 명시적 로그인 진입으로 사용해 루트 `/`와 탭 홈의 중첩으로 인한 반복 이동을 해결했다. 기존 초대 화면은 로그인 전 진입과 명시적 참여를 유지한다.
- 선택 보존: 계정별 마지막 가구 ID만 기존 SecureStore(네이티브)/localStorage(웹)에 저장한다. 가구명·역할·구성원·초대 토큰은 저장하지 않는다. 저장소 실패도 서버 조회를 막지 않는다. 앱 복귀·수동 새로고침에서 목록과 구성원 역할을 재조회하고 그동안 관리자 액션을 차단한다. 제거된 선택, 이전 계정의 폼/권한, 이전 조회의 지연 응답은 반영하지 않는다. 서버 RLS/RPC가 실제 접근권한을 계속 강제한다.
- 명령 보완: 생성 응답 유실도 같은 이름·UUID로 확인하며 중복 탭을 막는다. 생성/참여 결과 ID는 재조회 전 권한 근거로 쓰지 않는다. 초대 링크 참여 뒤 목록 조회가 실패하면 이동하지 않고 같은 요청으로 다시 확인한다. 새 패키지·DB 마이그레이션·사용자 확정 정책은 없다. D-01/D-02는 임시 가정을 유지한다.
- 변경 파일: `app/{index,start,households,_layout,invite}.tsx`, `app/(tabs)/{_layout,index,family}.tsx`, `src/features/household/{HouseholdProvider,HouseholdStatus,FamilyScreen,InviteScreen}.tsx`, `src/features/household/{selectionStorage,household}.ts`, `src/features/home/HomeScreen.tsx`, 인접 `household-entry`·`FamilyScreen`·`invite-route`·`household`·홈·탭 테스트, `docs/{DECISIONS,HOUSEHOLD_DB,DEVELOPMENT_HARNESS}.md`, 이 상태 파일. 원본 기획 자료 보존, 자동 커밋·외부 배포 없음.
- 최종 `npm.cmd run check`: **통과**, 종료 코드 0. 타입·린트, Jest **12 suites/42 tests**, 하네스 **4 tests**, DB **6 tests** 모두 통과했다. `reports/check.json`의 전체/단계별 결과를 종료 전 확인했다. 변경 앱·테스트 파일의 편집기 진단도 오류 없음이다.
- 검사 범위: 실제 Expo Router·AuthProvider·HouseholdProvider·Reusables로 인증 보호, 세션 복구 대기, 0/1/여러 가구 진입, 생성/참여→서버 목록 검증→선택→홈, 가족 탭의 공통 선택, 저장 ID 재검증, 제거 후 앱 복귀, 조회 실패·재시도, 계정 변경·응답 역전·저장소 실패를 확인했다. 기존 관리자 이전·초대 테스트도 유지하며 앱 복귀 시 최신 역할 조회 전 관리자 액션 차단을 추가 확인했다. Supabase·저장소·AppState/OS 경계는 테스트 대체이며 실제 JWT·기기 검증은 아니다.
- 최종 `npm.cmd run export:all`: **통과**, 종료 코드 0. Android·iOS Hermes와 웹/CSS 번들을 생성했다. APK/IPA 빌드·기기 설치·시각/키보드·SecureStore·실제 앱 복귀 검증을 의미하지 않는다.
- 수정 과정: 첫 검사의 가변 memo 객체 린트 오류를 ref 기반 요청 수명주기로 수정했다. 직접 탭 접근 테스트에서 루트/탭 홈 경로 중첩의 반복 이동으로 메모리 초과를 확인해 `/start`를 분리했고 단독 재검사로 해결했다. 다음 전체 검사의 AppState 구독 해제 실패는 기존 테스트의 API 대체 설정을 보완했다. 이후 최종 전체 검사·번들이 모두 통과했다.
- 미완료: 실제 Supabase 관리/이전 마이그레이션 적용 확인·JWT/PostgREST·메일/복구 링크·별도 DB 세션 경쟁, Android/iOS 링크·복사/공유·선택 저장/복원·앱 수명주기 검증. 의존성 변경이 없어 `check:deps`는 이번에 재실행하지 않았고 기존 권장 패치 불일치 3건은 후속 항목으로 유지한다. S02·S04·S05 부모 세션은 미완료다.
- 다음 목표: **S05-F 초대 안전성 보강: 수동 짧은 코드·서버 시도 제한·정원 경계**. 기존 D-02·가구 DB 계약과 초대 RPC부터 확인하고 큰 작업은 하위 작업으로 나눈다. 다음 읽을 파일은 이 문서 상단을 따른다. S06은 S05 선행 범위를 정리한 뒤 진행한다.

## S05-F 수동 코드·서버 시도 제한·정원 경계 (2026-11-19)

- 코드 구현·로컬 검증 완료: 같은 초대에 64자리 링크 토큰과 수동 8자리 코드를 발급한다. 서로 다른 난수 바이트로 생성하고 해시만 DB에 저장하며 코드/링크 중 하나가 참여하면 같은 초대를 소비한다. 코드의 대소문자·가운데 하이픈 정규화, 표시/복사·만료 숨김·취소/가구/계정 전환/관리자 이전 시 폐기, 안전한 제한/정원 오류 안내를 연결했다. 기존 링크 전용 RPC와 기존 초대는 유지한다. 기존 Reusables를 재사용했고 패키지·설치 기본 요소는 변경하지 않았다.
- D-02 임시 운영 기본값: 활성 구성원 **20명(관리자 포함)**, 인증 계정별 코드 참여 **첫 시도부터 15분에 5회**. 비공개 서버 정책 한 행에 모았고 사용자 확정 정책이나 유료 제한으로 기록하지 않았다. 가구 잠금 아래 발급·링크/코드 참여 모두 정원을 검사한다. 기존 활성 멤버·성공 영수증은 추가 자리를 쓰지 않으며 정원 초과는 초대를 소비하지 않는다.
- 시도 제한 구현: 계정별 잠금으로 코드/UUID/기기를 바꿔도 같은 창을 사용한다. 형식 오류·유효하지 않은 초대·정원 오류도 집계한다. 코드 RPC의 예상 실패는 커밋되는 JSON 오류 결과값이며 앱 어댑터가 오류로 변환한다. 성공 영수증의 동일 입력 재조회는 횟수를 쓰지 않고 현재 멤버십을 검사한다. 실패에는 성공 영수증이 없어 같은 UUID로 실패 요청을 반복해도 집계한다. 만료/취소/사용/존재 여부는 같은 오류로 안내한다.
- 변경 파일: `supabase/migrations/20261119000400_household_invite_safety.sql`, `scripts/household-db.test.mjs`, `src/features/household/{household.ts,inviteLinks.ts,FamilyScreen.tsx,InviteShareActions.tsx}`, 인접 `__tests__/{household.test.ts,inviteLinks.test.ts,FamilyScreen.test.tsx,InviteShareActions.test.tsx,household-entry.test.tsx}`, `docs/{DECISIONS,HOUSEHOLD_DB,DEVELOPMENT_HARNESS}.md`, 이 상태 파일. 원본 자료 보존, 커밋·외부 배포·운영 DB 변경 없음.
- `npm.cmd run test:db`: **통과**, 종료 코드 0, **10 tests**. 이어서 최종 `npm.cmd run check`: **통과**, 종료 코드 0. 타입·린트, Jest **12 suites/47 tests**, 하네스 **4 tests**, DB **10 tests** 모두 통과했다. `reports/check.json`의 전체/단계별 상태가 모두 `passed`임을 확인했다. 변경한 앱·DB 테스트 스크립트의 편집기 진단도 오류 없음이다.
- 검증 경계: 코드/링크 교차 소비·동일 영수증·다른 입력 충돌, 익명/일반 구성원의 발급 우회와 비공개 정책/해시/횟수 조회 차단, 재발급·취소·만료·관리자 이전, 실패 집계 유지·같은 UUID 반복/코드 변경·다른 계정의 독립 창·900초 창 경계·제거 후 영수증 거절, 정원 마지막 자리/추가 거절·제거 후 참여·초대 미소비, 코드 충돌과 outbox 실패 롤백을 PGlite에서 검사했다. 앱은 실제 Reusables로 코드 복사 실패/재시도·만료 숨김·취소 폐기·제한 시 입력/UUID 보존·중복 탭·정원 오류를 검사했다. API/Clipboard 대체 테스트는 실제 JWT·기기 검증이 아니다.
- 최종 `npm.cmd run export:all`: **통과**, 종료 코드 0. Android·iOS Hermes와 웹/CSS 번들을 생성했다. APK/IPA 빌드·실기기 난수/Clipboard·키보드·시각 검증은 미실행이다. 의존성 변경이 없어 `check:deps`는 다시 실행하지 않았고 기존 권장 패치 불일치 3건은 남아 있다.
- 미완료: 안전성 마이그레이션의 실제 Supabase 적용과 기존 관리/이전 적용 상태 확인, 실제 JWT/PostgREST의 오류 결과 커밋·세션·가족 흐름, 정원 마지막 자리·재발급/취소/제거/관리자 이전의 별도 DB 세션 경쟁, Supabase Auth 가입/로그인 제한·여러 계정/IP 악용 방어, 메일/복구 링크, 실기기 진입/복사/공유/저장소. 부모 S02·S04·S05는 미완료다.
- 다음 목표: **S05-G 실제 서비스 통합 검증**. 먼저 읽기 전용으로 적용된 마이그레이션과 인증 환경을 확인한다. 운영 마이그레이션·외부 배포는 사용자 지시 범위에서 진행하며, 실행하지 못한 검증은 구체적인 환경 사유와 함께 유지한다. 다음 읽을 파일과 재개 절차는 이 문서 상단 및 `docs/HOUSEHOLD_DB.md`의 S05-F를 따른다. S06은 선행 S05 정리 후 진행한다.

## S05-G-A 실제 서비스 읽기 전용 사전 점검 (2026-11-20)

- 완료: Supabase MCP 연결과 앱 설정의 대상 일치, 실제 PostgreSQL 객체·RPC·실행 권한·RLS, 마이그레이션 이력, Auth 공개 설정·사용자 수, 로그 집계·보안/성능/상태 advisor를 읽기 전용으로 확인했다. 기존 MCP 연결 미검증 기록은 이 결과로 갱신한다. 서버 변경·계정 생성·메일 발송은 수행하지 않았다.
- 실제 결과: 기반 RPC 3개 존재, 관리·이전·안전성 RPC 6개와 안전성 테이블 2개·코드 해시 열 미존재. 마이그레이션 이력은 비어 있어도 기반 객체는 존재한다. 기반 재적용을 피하고 기존 `20261119000200`→`20261119000300`→`20261119000400`만 서버 적용 대기다. 재개 시 실제 객체·이력을 다시 확인한다.
- Auth: 이메일 가입 허용·이메일 확인 필요, 익명/Google/Kakao 비활성. 사용자/확인된 이메일 0명. 로컬 URL과 MCP 프로젝트가 일치하고 공개 설정 GET은 HTTP 200이었다. 첫 네트워크 조회는 제한 환경 EACCES, 허용 후 재실행은 성공했다. 키·JWT·사용자 식별자·요청 원문을 출력·저장하지 않았다.
- 확인한 구현 공백: 비밀번호 복구는 메일 요청까지만 있고 `zipmori://reset-password`를 받을 앱 경로·복구 자격증명 교환·새 비밀번호 저장이 없다. **S04-B 복구 흐름**을 독립 선행 작업으로 남긴다. 실제 복구는 외부 메일 설정만의 문제가 아니다.
- 추가: [읽기 전용 점검 SQL](supabase/verification/s05_service_preflight.sql), [실행 결과·적용 순서·재개 조건](docs/S05_SERVICE_VERIFICATION.md), 누락된 [.env.example](.env.example). 가구 계약 하단과 README의 오래된 구현 상태를 현재 결과로 맞추고 하네스에 실제 서비스 검증 링크를 추가했다. 새 앱/패키지/운영 마이그레이션 변경은 없다.
- 검증: 점검 SQL을 실제 서버에서 실행해 `catalog_prerequisites_met=false`를 확인했다. PGlite 일회성 검사 5개 시나리오(기반만 존재, 전체 적용, 익명 RPC 권한 오부여, RLS 해제, 비공개 조회 권한 오부여) 모두 기대대로 판정했다. 앱 JWT·동시 세션 검증으로 간주하지 않는다.
- 최종 `npm.cmd run check`: **통과**, 종료 코드 0. 타입·린트, Jest **12 suites/47 tests**, 하네스 **4 tests**, DB **10 tests** 모두 통과했다. `reports/check.json`의 전체·다섯 단계 `passed`와 2026-11-20 10:13 KST 종료 시각을 확인했다. 새 SQL/환경변수 예시 파일의 편집기 진단 오류 없음. 앱·UI·의존성 변경이 없어 `export:all`·`check:deps`는 재실행하지 않았다. 기존 SDK 권장 패치 불일치 3건 유지.
- 진단: SECURITY DEFINER 실행 WARN 3개와 비공개 RLS 정책 없음 INFO 3개는 현재 RPC/직접 접근 차단 설계와 대조했다. 실제 권한 우회 검증은 별도다. FK 인덱스 없음 INFO 4개·미사용 인덱스 INFO 2개는 후속 성능 검토 항목으로 기록했다. 상태 advisor 알림 없음. 세부 사항과 공식 진단 링크는 서비스 검증 기록에 있다.
- 변경 파일: `.env.example`, `supabase/verification/s05_service_preflight.sql`, `docs/S05_SERVICE_VERIFICATION.md`, `docs/HOUSEHOLD_DB.md`, `docs/DEVELOPMENT_HARNESS.md`, `README.md`, 이 상태 파일. 원본 자료 보존, 커밋·외부 배포·운영 DB 변경 없음. 현재 폴더에 Git 메타데이터가 없어 Git 차이는 조회할 수 없다.
- 남은 일: **S05-G-B 서버 적용 지시 후 세 마이그레이션 적용·재조회**, **S05-G-C 테스트 계정·실제 JWT/PostgREST·별도 세션 경쟁**, **S04-B 복구 콜백/변경 구현 후 실제 메일/링크**, S02-B 기기 검증. 서버 지시 없이도 S04-B 로컬 구현은 진행할 수 있다. S05-G 전체와 부모 S02·S04·S05는 미완료, S06은 아직 진행하지 않는다. 다음 읽을 파일은 문서 상단을 따른다.

## S05-G-B 승인된 세 마이그레이션 서버 적용 (2026-11-20)

- 사용자 지시: 서버에 관리·관리자 이전·초대 안전성 세 마이그레이션을 적용하는 선택을 설명한 뒤 받은 `확인`에 따라 실행했다. 같은 적용 작업의 승인을 다시 요청하지 않는다. 계정 생성·메일 발송·앱 외부 배포는 수행하지 않았다.
- 적용 완료: `20261119000200_household_management.sql` → `20261119000300_household_admin_transfer.sql` → `20261119000400_household_invite_safety.sql`. 각 성공과 이력 1건을 확인하고 다음 파일로 진행했다. 기반 SQL은 재적용하지 않았다.
- 실행 환경: 이번 턴 Supabase MCP가 도구 목록에 없고 검색으로도 발견되지 않았다. CLI 없음, Windows Computer Use native pipe 연결 실패 후 통합 브라우저의 로그인된 프로젝트 SQL Editor를 사용했다. 로그인 자격증명 입력은 자동화하지 않았다. 이후 MCP가 복구되면 해당 도구를 다시 우선 사용한다.
- 이력: 없었던 `supabase_migrations.schema_migrations`를 표준 version/name/statements 형식으로 준비했다. RLS와 anon/authenticated 직접 접근 차단을 확인했다. 파일별 SQL 실행과 이력 저장은 같은 트랜잭션이며 동일 버전 재적용은 중단한다. SQL Editor의 자동 들여쓰기 때문에 저장 SQL은 바이트 단위 일치가 아니며, 세 건 모두 공백 제거 후 MD5·문자 수가 로컬 파일과 일치함을 재확인했다. 로컬 마이그레이션 파일은 변경하지 않았다.
- 실제 서버 검증: 11:14 KST `catalog_prerequisites_met=true`. public RPC **9개**의 인자·SECURITY DEFINER·빈 search_path·authenticated 실행 허용/anon 거절 확인. 관련 테이블 **9개** RLS 활성, 비공개 **5개** 테이블 직접 접근 차단·코드 해시 열, 내부 helper **3개** 직접 실행 차단 확인. 정책은 활성 **20명**, 코드 시도 **5회/900초**다.
- 진단: 적용 후 Dashboard Security 오류 0·WARN 9·INFO 5, Health 0/0/0, Performance 오류/경고 0·INFO 6. WARN 9개는 인증 사용자용 SECURITY DEFINER RPC에 대한 기존 유형으로, 실제 JWT 권한 검증은 여전히 별도다. 상세와 진단 링크는 [서비스 검증 기록](docs/S05_SERVICE_VERIFICATION.md)에 있다.
- 완료 경계: **S05-G-B 서버 스키마 준비만 완료**다. 인증 사용자/확인된 이메일은 여전히 0명. JWT/PostgREST 실패 집계 커밋·실제 가족 흐름·별도 DB 세션 경쟁·메일·기기는 미실행이다. 부모 S02·S04·S05와 S05-G 전체는 미완료다.
- 남은 이력 정리: 기존 기반 `20261119000100`의 수동 적용 이력은 이번에 표시하지 않았다. 이후 CLI 배포 전 실제 기반 정의와 대조 후 이력을 복구한다. 그 전에는 자동 `db push`를 실행하지 않는다. 이미 적용한 세 파일을 새 타임스탬프로 중복 생성하거나 재실행하지 않는다.
- 변경 파일: 이 상태 파일, `docs/S05_SERVICE_VERIFICATION.md`, `docs/HOUSEHOLD_DB.md`, `README.md`의 현재 상태·실행 기록·다음 작업을 갱신했다. 원본 자료 보존, 커밋·앱 배포 없음. 서버에는 승인된 세 변경과 적용 이력만 반영했다.
- 로컬 검사: 앱·UI·패키지·마이그레이션 코드 변경이 없어 이번 턴에는 `check`·플랫폼 번들을 재실행하지 않았다. 마지막 실제 로컬 `check`는 같은 날 10:13 KST **통과**(Jest 12 suites/47 tests·하네스 4·DB 10)이며 이번 검증과 구분한다.
- 다음 목표: **S04-B 복구 콜백·새 비밀번호 저장 구현/로컬 검증**. 실제 계정이 준비되면 S05-G-C 통합 검증도 재개한다. 다음 읽을 파일은 문서 상단을 따른다. S06은 선행 S05 정리 후 진행한다.

## S04-A 수정: 비밀번호 마스킹·가입 후 Android role 오류 (2026-11-23)

- 사용자 요청: 회원가입 비밀번호를 기본으로 가리고 눈 아이콘으로 표시를 전환한다. 가입 후 role/access 오류로 더 진행하지 못하는 문제를 수정한다.
- 비밀번호: 기존 Reusables Input·Button과 공식 CLI로 추가한 Icon을 조합한 `src/shared/ui/PasswordField.tsx`를 추가했다. 로그인·가입 모두 기본 마스킹, Eye/EyeOff 전환, 48px 버튼·한국어 접근성 이름, 값 보존, 인증 모드 전환 시 재마스킹을 제공한다. 이메일 키보드·자동 대문자/교정 해제와 로그인/가입별 자동완성도 설정했다. 모드 전환 때 지난 오류/안내를 정리하고 요청 처리 중 모드 전환을 막는다.
- role 오류 원인: 가입 성공 후 표시하던 `accessibilityRole="status"`는 설치된 React Native의 Android `AccessibilityRole` enum에 없어 `Invalid accessibility role value: status`를 발생시키는 경로다. TypeScript와 Jest만으로는 이 native 예외가 자동 검출되지 않는다. 공통 `StatusMessage`에서 Android가 지원하는 ARIA `role="status"`와 `accessibilityLiveRegion="polite"`를 사용하도록 수정했다. 복구 메일·가족 생성·초대 복사/공유의 동일한 성공 안내도 공통 요소로 바꿨다. 실제 기기의 오류 원문을 수집한 것은 아니며, 서버 RLS/역할을 변경하지 않았다.
- 설치: 기본 공식 Reusables CLI의 Icon 추가 성공. 레지스트리에서 자동 추가하지 않은 `react-native-svg 15.16.0`·`lucide-react-native ^1.77.0`을 Expo 설치 명령으로 추가했다. Icon의 루트 type import는 유지하며, 런타임은 `icons/eye`·`icons/eye-off` 개별 export만 사용한다. 전체 카탈로그 import 때 약 7.1MB였던 Hermes 번들을 약 4.6~4.7MB로 줄였다. SVG가 없는 기존 development build는 재빌드가 필요하다.
- 최종 `npm.cmd run check`: **통과**, 종료 코드 0. 타입·린트, Jest **13 suites/50 tests**, 하네스 **4 tests**, DB **10 tests** 모두 통과했다. `reports/check.json`의 전체·다섯 단계 `passed`와 **2026-11-23 10:41 KST** 완료 시각을 재확인했다. 수정 앱·테스트·Jest 설정의 편집기 진단 오류 없음이다.
- 회귀 검증: 실제 Reusables로 기본 숨김→표시→숨김·비밀번호 값 보존·로그인/가입/복구 간 재마스킹, 가입 성공 안내→로그인 호출, 복구 메일 성공 안내를 검사했다. 성공 안내에 Android가 거절하는 `accessibilityRole` 값이 전달되지 않는지 확인했다. 기존 가족 진입·초대·권한·DB 테스트도 모두 통과했다. Auth API는 테스트 경계 대체다.
- 검증 중 보완: 첫 `check`는 Lucide의 React Native ESM export를 Jest가 읽지 못해 앱 테스트 단계가 실패했다. Jest에 패키지가 제공하는 실제 CommonJS 빌드와 개별 아이콘 매핑을 설정했으며 아이콘/UI를 mock으로 대체하지 않았다. 인증 테스트의 Windows 첫 렌더링 기본 5초 초과도 기존 화면 모음과 같은 30초 제한으로 맞췄다. 이후 아이콘 import 정리까지 반영한 최종 전체 검사가 위 결과로 통과했다.
- 최종 `npm.cmd run export:all`: **통과**, 종료 코드 0. 개별 아이콘 import까지 반영한 Android·iOS Hermes·웹/CSS 번들을 생성했다. APK/IPA 빌드·설치·기기 실행을 의미하지 않는다.
- 웹 DOM 확인: 최종 export를 loopback 정적 서버에서 열어 390px·1280px 화면의 비밀번호 `password↔text`, 값 보존·가입 화면 전환 시 재마스킹·`new-password` 자동완성을 확인했다. SVG 아이콘 존재·48×48 버튼·입력란 내부 배치·가로 넘침 없음도 확인했다. 실제 가입 제출/메일 발송은 하지 않았고 확인 후 임시 서버는 종료했다. Android/iOS 실기기 키보드·자동완성·스크린리더·가입 동작은 계속 미검증이다.
- `npm.cmd run check:deps`: **실패**, 종료 코드 1. 기존 권장 패치 불일치 **3건**(`expo 58.0.25 → ~58.0.26`, `expo-router 58.0.31 → ~58.0.32`, `jest-expo 58.0.14 → ~58.0.15`)이 유지됐다. 새 SVG/아이콘 패키지는 불일치 목록에 없으며 기존 버전은 임의 갱신하지 않았다. 설치 audit의 moderate 22건도 기존 후속 항목으로 유지한다.
- 변경 파일: `src/features/auth/AuthScreen.tsx`, `src/features/auth/__tests__/AuthScreen.test.tsx`, `src/shared/ui/{components,PasswordField}.tsx`, `src/components/ui/icon.tsx`, `src/features/household/{FamilyScreen,InviteShareActions}.tsx`, `jest.config.js`, `package.json`·`package-lock.json`, `docs/{UI_COMPONENTS,DEVELOPMENT_HARNESS}.md`, 이 상태 파일. 원본 자료 보존, 자동 커밋·외부 앱 배포·운영 DB 변경 없음.
- 남은 일·다음 목표: 이번 두 수정의 코드·로컬/웹 검증은 완료다. 실제 가입·이메일 확인·JWT/PostgREST·기기 검증은 별도로 이어가며, 사용자 제보 이후 서버 사용자 수를 0명으로 단정하지 않는다. 기본 다음 구현은 기존 **S04-B 복구 콜백·새 비밀번호 저장**이다. 부모 S02·S04·S05와 S05-G 전체는 미완료를 유지한다. 다음에는 이 문서 상단의 읽을 파일과 새 PasswordField·StatusMessage를 재사용한다.

## QR 접속 직후 HTTP 500 대응 (2026-11-23 오후)

- 사용자 제보: QR을 스캔한 직후 500 오류로 진입하지 못했다. 당시 휴대폰의 오류 본문·플랫폼은 수집하지 못했으므로 원래 오류의 내부 원인을 단정하지 않는다.
- 최초 확인: 기존 집모리 개발 서버가 8081에서 실행 중이었다. `/status`·Android JSON manifest는 200이었지만 Android 개발 번들 직접 요청은 60초 안에 응답하지 못했다. 이전 배포용 export 통과를 개발 서버/QR 동작 통과로 취급하지 않는다.
- 조치·재현: 집모리 서버임을 manifest의 slug/name으로 확인한 뒤 해당 PID만 종료하고 `npm.cmd start -- --clear --lan --port 8081 --max-workers 2`로 캐시를 초기화했다. 제한 실행 환경에서는 JSON manifest가 Android/iOS 모두 500 `UnexpectedServerError`를 반환했다. 디버그 스택에서 `currentUserAsync → getUserAsync → ExpoGoManifestHandlerMiddleware`의 Expo CLI 계정 조회 실패를 확인했고, Expo API 연결 `EACCES`도 확인했다. 앱 인증 화면 이전에 발생하는 개발 서버 경로다.
- 복구: 네트워크 접근이 허용된 환경에서 같은 LAN 명령으로 재실행한 후 manifest가 200으로 복구됐다. 최종 실행은 디버그 로그를 끈 `npm.cmd start -- --lan --port 8081 --max-workers 2`이며 서버를 **8081에서 계속 실행 중**으로 남겼다. VS Code 작업 실행 도구는 이번 컨텍스트에서 사용할 수 없어 PowerShell로 직접 실행했고 task 파일은 만들지 않았다. 다른 프로젝트의 Node 프로세스를 일괄 종료하지 않았다.
- 실제 검증: **2026-11-23 14:00 KST 전후**, Android/iOS의 JSON manifest 각각 **HTTP 200**, manifest의 정확한 `launchAsset.url` 개발 번들 각각 **HTTP 200**, `application/javascript` 응답을 확인했다. Expo Go가 사용하는 multipart manifest도 양 플랫폼 **HTTP 200**이다. 번들 본문·환경변수·인증 토큰은 문서/보고서에 저장하지 않았다.
- 완료 경계: 개발 서버의 manifest·개발 번들 응답 복구까지 확인했다. 사용자의 실제 휴대폰 재접속·인증 화면/키보드·가입/메일·JWT는 아직 확인 전이다. S02-B와 부모 S02/S04/S05는 미완료를 유지한다. 재접속 때 다른 오류가 있으면 해당 플랫폼과 새 서버의 오류 원문부터 확인한다.
- 변경 파일: `docs/DEVELOPMENT_HARNESS.md`에 QR 500 진단·정상 응답 기준·캐시 초기화와 네트워크 제약을 추가하고 이 상태 파일을 갱신했다. 앱 코드·의존성·Supabase 설정/DB 변경은 없다. 따라서 `check`·배포용 export는 다시 실행하지 않았으며 마지막 실제 `check`는 같은 날 10:41 KST **통과**(앱 50·하네스 4·DB 10)다. 이번 개발용 HTTP 검증과 구분한다. 커밋·외부 배포 없음.
- 다음 행동·읽을 파일: 우선 실행 중인 같은 QR 서버로 Expo Go 재접속을 확인한다. 이어서 기존 S04-B를 진행하며, 재발 시 `docs/DEVELOPMENT_HARNESS.md`의 **Expo Go QR 접속 직후 HTTP 500** 절과 이 기록을 먼저 읽는다. offline CLI 실행은 대체 절차로만 문서화했으며 이번에 실행/검증한 것으로 기록하지 않는다.

## 테스트 계정 요청·이메일 중복 처리 확인 (2026-11-23)

- 사용자 요청: 테스트할 수 있는 실제 사용자 계정을 만들고 회원가입의 이메일 중복 처리 구현 여부를 확인한다. 계정 생성과 생성한 계정의 로그인 검증은 사용자 지시 범위이며 별도 승인을 다시 요구하지 않는다.
- 계정 생성 **완료**: 사용자의 Dashboard 로그인 완료 알림 후 프로젝트가 앱 환경설정의 대상과 일치함을 확인했다. Authentication → Users → Create new user에서 Auto confirm을 선택해 테스트 계정 한 개를 만들었다. 관리자 키를 추출하거나 일반 가입의 이메일 확인 정책을 바꾸지 않았고 확인 메일도 발송하지 않았다. 새 테스트 자격증명은 사용자에게 전달하며 문서·저장소에는 저장하지 않는다.
- 실제 검증: **2026-11-23 15:17 KST 전후**, 앱의 공개 키를 이용한 `/auth/v1/token?grant_type=password` **HTTP 200**, 요청 이메일 일치·`email_confirmed_at` 존재·`role=authenticated`·Access Token 발급을 확인했다. 이어서 그 JWT로 앱과 같은 가구 목록 조건(`id,name,version`, 삭제되지 않은 가구·생성순)을 요청해 **HTTP 200·0개**를 확인했다. 마지막으로 검증 세션만 로그아웃해 **HTTP 204**를 확인했다. 응답 토큰·사용자 식별자·키 원문은 출력/저장하지 않았다. 앱 화면·실기기 로그인 검증이나 가족 생성/참여 완료로 간주하지 않는다.
- 현재 중복 처리: `src/features/auth/auth.ts`의 `authErrorMessage`에 `already registered` 오류를 “이미 가입된 이메일이에요. 로그인해 주세요.”로 바꾸는 코드가 있다. `signUp`은 이메일의 앞뒤 공백만 제거해 Supabase에 전달한다. 별도의 이메일 중복 조회/확인 버튼은 없으며 `AuthScreen`은 `error`가 없으면 가입 확인 메일을 보냈다고 안내한다.
- 한계: 설치된 Supabase SDK의 문서와 [공식 signUp 설명](https://supabase.com/docs/reference/javascript/auth-signup)은 기존 계정 존재 여부를 숨기는 응답이 가능함을 설명한다. 현재 앱은 이런 응답과 신규 가입을 구분하지 않는다. 따라서 중복 오류 안내는 일부 구현됐지만 중복 이메일의 UI 처리를 완성/실제 검증했다고 기록하지 않는다. 새로운 중복 확인 API나 공개 사용자 이메일 조회를 임의로 추가하지 않았다.
- 실제 읽기 전용 조회: `/auth/v1/settings` HTTP **200**, 이메일 사용/가입 활성, `mailer_autoconfirm=false`, `phone_autoconfirm=false`를 확인했다. 첫 요청은 제한 환경 EACCES였고 네트워크 허용 후 재조회했다. 키·환경변수 값·사용자 식별자는 출력하지 않았다. 실제 중복 가입 요청은 아직 실행하지 않았다.
- QR 서버 후속 확인: 이번 조회 시 기존 8081 서버는 연결되지 않아 `npm.cmd start -- --lan --port 8081 --max-workers 2`로 다시 실행했다. `/status` **HTTP 200·running**, Android/iOS manifest **각각 200**, 각 manifest의 정확한 개발용 launchAsset 번들 **각각 200·application/javascript**를 다시 확인했다(Android 9,948,999 bytes / iOS 9,967,045 bytes). 서버는 실행 중으로 남겼다. 휴대폰 재접속·화면은 계속 미검증이며 S02-B는 완료 처리하지 않는다.
- 변경 파일·검증 경계: 이 상태 파일만 갱신했다. 서버에는 요청받은 Auth 테스트 사용자 1개만 추가했고 가족 데이터·DB 스키마·인증 정책·앱 코드는 바꾸지 않았다. `check`·배포용 플랫폼 번들은 다시 실행하지 않았고 마지막 실제 `check`는 같은 날 10:41 KST 통과 결과다. 이번 실제 로그인/가구 조회와 QR 개발 번들 응답 검증을 구분한다. 임시 CLI 검증 프로세스는 정리했다. 커밋·외부 배포 없음.
- 다음 읽을 파일·남은 일: 이 기록, `src/features/auth/auth.ts`·`src/features/auth/AuthScreen.tsx` 및 인접 테스트를 바탕으로 기존 S04-B를 진행한다. 이후 S05-G-C의 가족 생성/참여·다중 계정 권한·별도 세션 경쟁, 메일·실기기 검증을 이어간다. 테스트 계정의 생성/로그인 가능 상태만 완료하며 부모 S02/S04/S05는 미완료로 유지한다.


## S04-B 복구 콜백·새 비밀번호 저장 (2026-11-23)

- 완료 범위: 전용 reset-password 경로, cold/warm 링크의 토큰/PKCE 교환과 서버 사용자 확인, query/fragment·Router params 제거, 새 비밀번호·확인·기본 마스킹, 6자 이상/동일 입력 검증, 명시적 저장·성공 후 값 제거·계속하기를 구현했다. 만료/직접 접근은 메일 재요청 또는 로그인으로 돌아갈 수 있으며 실제 로그인 성공 시 복구 경로를 나간다.
- 경계 처리: 초기 세션 복원이 늦어도 이후 인증 이벤트를 덮어쓰지 않는다. 중복 query/fragment·배열·혼합/잘못된 콜백을 거절한다. 중복 저장은 ref로 차단한다. 실패는 입력을 유지해 명시적으로 재시도하며, 만료·계정 변경은 폼과 비밀번호를 폐기한다. 새 링크에서는 이전 입력/응답을 재사용하지 않는다.
- 저장 대상 고정: SDK의 현재 세션 계정을 다시 확인하고 캡처한 access token을 HTTP Authorization에 고정해 비밀번호를 저장한다. 요청 도중 다른 계정이 로그인돼도 그 계정의 비밀번호를 변경하지 않는다. 전송한 요청의 서버 처리가 취소됐다고 간주하지 않고, 이전 화면의 지연 결과는 완료로 표시하지 않는다. 서버 응답은 안전한 오류 코드/상태만 UI에 매핑한다.
- redirect: 웹은 현재 origin의 /reset-password, 네이티브는 Expo Linking createURL로 앱 scheme/Expo Go URL을 만든다. 실제 Supabase 허용 목록·메일·OS 연결은 변경/검증하지 않았다. PKCE는 원래 요청 클라이언트의 verifier가 있어야 한다.
- 검증 중 보완: 편집 도구 지연 뒤 중복 선언, 네이티브 window.location 부재, React 훅 규칙과 테스트 경계 문제를 발견해 수정했다. 중간 실패/중단 결과를 최종 통과로 사용하지 않았다. 마지막 소스 수정 이후 전체 검사와 모든 플랫폼 번들을 다시 실행했다.
- 최종 npm.cmd run check: **통과, 종료 코드 0**. 타입·린트, 앱 **16 suites/66 tests**, 하네스 **4 tests**, DB **10 tests** 전부 통과. reports/check.json의 전체와 다섯 단계가 passed임을 2026-11-23 16:57 KST에 재확인했다. 최종 검사 이후 앱 소스 변경 없음.
- 최종 npm.cmd run export:all: **통과, 종료 코드 0**, Android·iOS Hermes + 웹/CSS 번들 생성. APK/IPA 빌드·설치·실기기 통과를 뜻하지 않는다. 새 의존성이 없어 check:deps를 재실행하지 않았고 기존 호환 패치 후속 항목을 유지한다.
- 웹 DOM 확인: 최종 export를 별도 loopback 서버에서 열어 390px의 잘못된 링크 안내·재요청 진입과 1280px의 재요청 이메일 폼을 확인했다. 버튼 48px·가로 넘침 없음·이메일 type=email을 확인했다. 메일 버튼은 제출하지 않았다. 기존 Metro의 /status는 HTTP 200이지만 개발 웹 JS 로딩이 대기 중이어서 이 DOM 결과는 배포 번들 기준이다. 임시 서버는 확인 후 종료하고 기존 공유 브라우저를 원래 localhost:8081 경로로 돌렸다.
- 편집기 진단: 복구 경로·인증 서비스·화면·통합 테스트에 오류 없음. 원본 PDF/DOCX/XLSX/UI 이미지, 패키지/lockfile, DB 마이그레이션과 서버 설정은 변경하지 않았다. 이번 읽기 전용 확인에서는 Git 메타데이터가 존재했고 기존 미추적 파일이 다수 있었다. 과거의 Git 없음 기록은 당시 결과이며 현재 상태와 구분한다. 스테이징·커밋·외부 배포 없음.
- 변경 파일: app/reset-password.tsx; src/features/auth/{auth.ts,AuthProvider.tsx,AuthScreen.tsx,ResetPasswordScreen.tsx,recoveryLinks.ts,passwordApi.ts}; src/features/auth/__tests__/{AuthScreen.test.tsx,recoveryLinks.test.ts,recovery-api.test.ts,reset-password-route.test.tsx}; src/lib/supabase.ts; docs/{AUTH_RECOVERY,DEVELOPMENT_HARNESS,S05_SERVICE_VERIFICATION,DECISIONS}.md; README.md; 이 상태 파일.
- 남은 일/다음 읽을 파일: 상단 재개 목록과 docs/AUTH_RECOVERY.md를 따른다. **메일 전달·실제 서비스 비밀번호 변경/로그인 확인·기기 딥링크·S05-G-C는 미완료**이며 부모 S02·S04·S05 및 S05-G 전체를 완료 처리하지 않는다.

## S04-B 웹 복구 검증 준비·인증 UI 보완 (2026-11-24)

- 서버 준비: 공유된 Supabase Dashboard에서 redirect 허용 목록이 비어 있고 Site URL이 `http://localhost:3000`임을 확인했다. 현재 웹의 `http://localhost:8081/reset-password` 한 건을 추가해 새로고침 후 `Total URLs: 1`과 주소가 유지됨을 확인했다. Site URL·SMTP·메일 템플릿·인증 정책은 변경하지 않았다. native/Expo Go redirect는 아직 추가/검증하지 않았다.
- 메일 사전 확인: 사용자 지정 SMTP 비활성·기본 복구 템플릿의 `{{ .ConfirmationURL }}` 링크를 확인했다. 수신 가능한 테스트 계정을 사용자에게 요청했으며 지정 전이므로 실제 메일 발송·비밀번호 변경·기존/새 비밀번호 로그인은 실행하지 않았다. 기존 예제 계정의 메일 수신 가능성을 가정하지 않았고 자격증명·복구 링크를 기록하지 않았다.
- 실제 개발 웹 진단: 기존 8081 `/status`와 웹 개발 번들은 HTTP 200이었다. 브라우저 reload의 10초/20초 대기와 화면 준비 45초 대기가 끝난 시도도 있었지만, 이후 실제 화면이 열리고 `entry.bundle` 로딩 약 69초를 확인했다. 서버를 재시작하거나 다른 프로세스를 종료하지 않았다. 이 지연을 복구 메일·기기 실패로 단정하지 않는다.
- 수정: 인증 화면·초기 가구 상태·공통 필드의 문자열 조건부 렌더링을 boolean으로 바꿔 빈 문자열이 View의 자식으로 전달되지 않도록 했다. 비밀번호 장식 아이콘은 웹에서 SVG `aria-hidden=true`·`focusable=false`, 네이티브에서는 기존 `accessible=false`를 사용한다. Reusables와 기존 스타일·네이티브 접근성 동작을 재사용했다.
- 웹 검증: 현재 개발 서버에서 기본 비밀번호 마스킹·표시/숨기기·복구 폼 전환·빈 이메일 오류를 확인했다. 전환 중 `Unexpected text node`·non-boolean `accessible` 경고가 재현되지 않았다. 390px/1280px 가로 넘침 없음·이메일 `type=email`·장식 아이콘 `aria-hidden=true`를 확인했다. 검증 후 빈 복구 메일 폼을 열어 두었고 메일을 제출하지 않았다.
- 최종 `npm.cmd run check`: **통과, 종료 코드 0**. 마지막 앱 소스 수정 이후 전체 재실행에서 타입·린트, 앱 **16 suites/66 tests**, 하네스 **4 tests**, DB **10 tests** 모두 통과했다. `reports/check.json`의 전체/다섯 단계 `passed`를 확인했다. 변경한 네 소스의 편집기 진단도 오류 없음이다.
- 최종 `npm.cmd run export:all`: **통과, 종료 코드 0**. 마지막 소스 기준 Android·iOS Hermes·웹/CSS 번들을 생성했다. 실제 APK/IPA 설치·기기 실행은 미검증이다. 패키지를 변경하지 않아 `check:deps`는 다시 실행하지 않았고 기존 SDK 권장 패치·audit 후속 항목은 유지한다.
- 변경 파일: `src/features/auth/AuthScreen.tsx`, `src/features/household/HouseholdStatus.tsx`, `src/shared/ui/PasswordField.tsx`, `src/shared/ui/components.tsx`, `docs/AUTH_RECOVERY.md`, `docs/S05_SERVICE_VERIFICATION.md`, 이 상태 파일. 원본 자료·패키지/lockfile·마이그레이션은 보존했으며 커밋·외부 앱 배포·DB 데이터 변경은 없다.
- 남은 일/다음 읽을 파일: 수신/비밀번호 변경 검증에 사용할 테스트 계정 지정 후 [복구 재개 순서](docs/AUTH_RECOVERY.md)를 따른다. localhost 링크는 개발 서버가 실행 중인 같은 PC에서 연다. 실제 메일·기기 검증 다음에 [S05 서비스 검증](docs/S05_SERVICE_VERIFICATION.md)의 S05-G-C를 이어간다. 부모 S02·S04·S05와 S05-G 전체는 미완료로 유지한다.

## S04-B 실제 복구 메일 요청 (2026-11-24 10:50 KST)

- 사용자가 수신 가능한 계정을 지정해 앱의 복구 폼에서 메일 요청을 한 번 제출했다. 브라우저 resource timing의 해당 요청 한 건에서 `/auth/v1/recover` HTTP **200**을 확인했고 앱에 `비밀번호 재설정 메일을 보냈어요.` 상태 안내가 표시됐다. HTTP 상태 관찰 도구의 최초 오류 뒤 재발송하지 않고 이미 완료된 요청의 timing을 확인했다.
- 확인 범위는 Auth 서버의 요청 접수와 앱 성공 안내다. 실제 메일 수신·링크 redirect·새 비밀번호 저장·기존 비밀번호 거절/새 비밀번호 로그인·기기 진입은 아직 미검증이다. 사용자가 개발 서버가 실행 중인 같은 PC에서 메일 링크를 열어 비밀번호를 직접 입력/저장하도록 안내했다. 원문 링크·비밀번호를 채팅이나 문서에 요청하지 않는다.
- 변경 파일: 이 상태 파일과 `docs/AUTH_RECOVERY.md`, `docs/S05_SERVICE_VERIFICATION.md`의 재개 상태만 갱신했다. 앱·패키지·DB·서버 설정은 바꾸지 않았다. 코드 변경이 없어 `check`와 플랫폼 번들은 재실행하지 않았다. 마지막 로컬 검사는 같은 날 **10:38 KST 전체 passed**(앱 66·하네스 4·DB 10)이며 이번 실제 Auth 요청과 구분한다.
- 다음 읽을 파일/작업: [복구 계약](docs/AUTH_RECOVERY.md)과 사용자 저장 결과를 확인한 뒤 새 비밀번호 로그인·로그아웃/세션 복원을 검증한다. 사용자 입력 완료 전에는 임의 비밀번호 변경·복구 메일 재발송·S04/S05 전체 완료 처리를 하지 않는다. 커밋·외부 앱 배포는 없다.

## S04-B 메일 링크 지연·복구 화면 오인 무효화 수정 (2026-11-24)

- 사용자 제보: Google 경유 복구 링크가 오래 로딩된 뒤 `새 비밀번호 설정`의 만료/세션 변경 안내가 떴다. 메일 수신·앱 경로 도달은 사용자 제보로 확인하지만 실제 토큰 만료·Google 경유의 최초 지연 원인은 단정하지 않는다. 원문 링크를 요청·재생하거나 기존 토큰을 소비하지 않았다.
- 진단: 로컬 `/status`·`/reset-password` HTTP 200을 확인했다. 제한 환경의 외부 접근은 차단됐고 네트워크 허용 후 토큰 없는 Supabase health는 인증 없는 요청에 401, Google의 공개 health URL 경유 페이지는 200이었다. 이후 앱 공개 키를 메모리에서 사용한 health 조회는 200이었다. 읽기 전용 Auth audit의 최근 30분 action 집계는 0행이며 이를 특정 사용자 로그인/검증 성공·실패 근거로 사용하지 않는다. DB 설정·데이터는 변경하지 않았다.
- 재현/수정: 설치된 Expo Linking 웹 구현은 window message 때 현재 주소를 알린다. 토큰 정리 후 이 빈 주소가 들어오면 경로가 새 invalid 콜백으로 오인해 유효한 폼을 닫았다. 회귀 테스트를 추가해 수정 전 같은 안내의 실패를 재현했고, 복구 관련 필드가 있는 후속 URL만 콜백을 교체하게 수정했다. 직접 접근은 폼을 열지 않으며 실제 오류·빈 토큰·중복/혼합 필드·다른 계정은 기존처럼 차단한다.
- 웹 확인: 별도 127.0.0.1 origin에서 합성 사용자·토큰을 사용하고 Supabase 요청을 브라우저에서 대체했다. 실제 개발 번들의 복구 폼 표시·자격증명 URL 제거·비밀번호 마스킹·빈 window message 뒤 폼 유지·명시적 `otp_expired` 알림 뒤 폼 닫기를 모두 확인했다. 사용자 확인 요청 2건, 차단된 예상 밖 요청 0건이었다. 합성 세션 저장값을 제거하고 테스트 탭을 빈 페이지로 돌렸다. 실제 사용자 JWT·비밀번호 변경을 검증한 것은 아니다.
- 최종 `npm.cmd run check`: **통과, 종료 코드 0**, 2026-11-24 **11:06 KST**. 타입·린트, 앱 **16 suites/68 tests**, 하네스 **4**, DB **10** 통과. `reports/check.json`의 전체·다섯 단계 `passed`와 checkedAt을 확인했다. 복구 관련 두 모음의 집중 검사 **16 tests**도 통과했고 변경 소스/테스트 편집기 진단은 오류 없음이다.
- 최종 `npm.cmd run export:all`: **통과, 종료 코드 0**, Android·iOS Hermes·웹/CSS 번들 생성. 패키지 변경이 없어 `check:deps`는 다시 실행하지 않았다. 기기 설치·실행과 기존 SDK 권장 패치/audit 후속 항목은 미완료 상태를 유지한다.
- 실제 재요청: 최종 검증 뒤 기존 공유 앱 탭을 찾을 수 없었고 브라우저 재열기도 실패해, 동일 Auth endpoint·정확한 localhost redirect로 지정된 계정에 새 메일을 **1회** 요청했다. 공개 키는 환경 파일에서 메모리로만 읽었다. 제한 환경에서 실패한 것은 읽기 전용 health 요청뿐이며, 네트워크 허용 환경의 실제 `/auth/v1/recover`는 **HTTP 200**·accepted였다. 새 메일 수신·유효한 폼·새 비밀번호 저장/재로그인은 사용자 진행 대기다. 원문 토큰·메일 주소·키·비밀번호를 문서/로그에 저장하지 않는다.
- 변경 파일: `app/reset-password.tsx`, `src/features/auth/recoveryLinks.ts`, `src/features/auth/__tests__/reset-password-route.test.tsx`, `src/features/auth/__tests__/recoveryLinks.test.ts`, `docs/AUTH_RECOVERY.md`, `docs/DEVELOPMENT_HARNESS.md`, `docs/S05_SERVICE_VERIFICATION.md`, 이 상태 파일. 원본 자료·패키지/lockfile·마이그레이션·서버 설정·기존 계정 비밀번호는 변경하지 않았다. 커밋·외부 앱 배포 없음.
- 남은 일/다음 읽을 파일: 사용자가 가장 최근 메일을 같은 PC에서 열어 새 비밀번호를 직접 저장한 결과와 [복구 계약](docs/AUTH_RECOVERY.md)을 먼저 확인한다. 이어 새 비밀번호 로그인·기존 비밀번호 거절·만료/재사용·기기 확인을 검증한 뒤 [S05-G-C](docs/S05_SERVICE_VERIFICATION.md)를 재개한다. 부모 S02·S04·S05와 S05-G 전체는 미완료다.

## 다음 단계 재개 점검 (2026-11-24 11:17 KST)

- 확인: 공유된 `http://localhost:8081/`에서 로그인 화면을 확인했다. Supabase URL Configuration의 Site URL은 기존 `http://localhost:3000`, Redirect URLs는 `http://localhost:8081/reset-password` 한 건으로 유지된다. 설정은 변경하지 않았다.
- 선행 작업: S04-B 실제 복구 결과가 문서에 없어 최신 메일에서 새 비밀번호 저장·재로그인 중 어디까지 진행했는지 사용자에게 상태만 요청했다. 현재 로그인 화면만으로 이전 복구의 성공·실패를 판단하지 않는다. 사용자 비밀번호나 원문 메일 링크를 요청하지 않았다.
- 검증: 기존 `reports/check.json`의 checkedAt은 **2026-11-24 11:06 KST**, 전체와 다섯 단계가 모두 `passed`다. 이번에는 앱 코드 변경이 없어 check·플랫폼 번들을 다시 실행하지 않았다. 기존 결과를 이번에 새로 실행한 검사로 기록하지 않는다.
- 변경 파일: 이 상태 파일만 갱신했다. 계정·메일·비밀번호·DB·서버 설정 변경, 커밋·배포는 없다.
- 남은 일·다음 읽을 파일: 사용자 진행 결과와 [복구 재개 절차](docs/AUTH_RECOVERY.md)를 확인하고 실제 저장·재로그인 검증을 이어간다. 이후 [S05 서비스 검증](docs/S05_SERVICE_VERIFICATION.md)의 S05-G-C를 진행한다. 기기·소셜·별도 세션 경쟁과 부모 S04·S05는 미완료로 유지한다.

## 다음 단계 재개 점검 (2026-11-26)

- 현재 목표: S04-B 실제 복구 저장·재로그인 확인. 이전 메일로 새 비밀번호 저장과 재로그인을 마쳤는지 사용자에게 상태만 요청했으며 이번 기록 시점에는 응답이 없다. 자격증명·원문 메일 링크를 요청하거나 저장하지 않았다.
- 실행 환경: 기존 `http://localhost:8081/status`가 HTTP **200**을 반환했다. 통합 브라우저의 `openBrowserPage`는 실패했고 Windows Computer Use는 `native pipe is unavailable`, 브라우저 제어는 `browser access host is unavailable`이었다. 따라서 현재 앱 화면·세션은 확인하지 못했다. 기존 서버는 재시작하거나 종료하지 않았다.
- 이번 실제 검사: `npm.cmd run check` **종료 코드 0**. 앱 **16 suites/68 tests**, 하네스 **4 tests**, DB **10 tests**, 타입·린트 모두 통과했다. `reports/check.json`의 전체와 다섯 단계 `passed`, `checkedAt=2026-11-26T07:37:43.237Z`(**16:37 KST**)를 확인했다. 로컬 통과를 실제 JWT·서비스 비밀번호 저장·메일·기기·별도 DB 세션 경쟁의 통과로 기록하지 않는다.
- 변경 파일: 이 상태 문서와 검사로 재생성된 비추적 `reports/check.json`. 앱 코드·패키지·DB·서버 설정은 변경하지 않았으며 플랫폼 번들은 재실행하지 않았다. 마지막 번들 통과는 2026-11-24 기록을 유지한다. 커밋·외부 배포 없음.
- 남은 일: 사용자가 같은 PC의 앱에서 실제 복구 저장·재로그인 결과를 확인한다. 새 요청이 필요하면 앱의 복구 메일 폼으로 진행하며, 이전 링크의 현재 유효성을 가정하지 않는다. 해당 결과 확인 뒤 S05-G-C의 테스트 계정·가구 범위를 준비하고 실제 JWT·다중 계정·경쟁 검증을 진행한다. S02-B·S04·S05 및 S05-G는 미완료이며 S06은 선행 S05 정리 후 진행한다.
- 다음 읽을 파일: 이 최신 기록, [복구 계약](docs/AUTH_RECOVERY.md), [S05 서비스 검증](docs/S05_SERVICE_VERIFICATION.md), [개발 하네스](docs/DEVELOPMENT_HARNESS.md). 이미 적용한 마이그레이션을 재적용하지 않는다.

## 다음 단계 재개 점검 (2026-11-27 08:31 KST)

- 현재 목표: 선행 S04-B 실제 비밀번호 복구 저장·재로그인 검증. 사용자에게 저장·새 비밀번호 로그인 성공/저장만 성공/진행 전 또는 오류 중 현재 상태만 요청했다. 이번 기록 시점에는 응답 전이며 로그인 화면만으로 이전 복구 성공 여부를 판단하지 않는다.
- 이번 실제 확인: 통합 브라우저로 공유 앱의 로그인 화면을 확인했고 기존 `/status`는 HTTP **200**이었다. 이전 Metro 연결 해제 경고가 있어 같은 탭을 새로고침했다. 브라우저 도구는 10초 대기 제한을 넘겼지만 이후 페이지 `readyState=complete`, 개발 `entry.bundle` HTTP **200**·약 **40.7초**, DOM 준비 약 **43.8초**와 로그인 폼을 확인했다. 단순 도구 대기 초과를 앱 실패로 기록하지 않는다. 기존 서버는 종료하거나 재시작하지 않았다.
- 검증 준비: DEVELOPMENT_PLAN.md의 S04~S06 선행 조건, 복구 계약·S05-G-C 조건과 기존 검사 보고서를 확인했다. 현재 연결 도구 목록에는 Supabase MCP가 없으며 이번에는 원격 SQL·Auth 설정을 조회하거나 변경하지 않았다. 이미 적용한 세 마이그레이션의 재적용은 필요 없다.
- 변경 파일: 이 상태 문서만 갱신했다. 앱 코드·의존성·DB·계정·메일·비밀번호는 변경하지 않았다. 코드 변경이 없어 `check`·플랫폼 export를 재실행하지 않았다. 마지막 전체 `check`는 **2026-11-26 16:37 KST passed**(앱 **16 suites/68 tests**, 하네스 **4**, DB **10**, 타입·린트 포함), 마지막 플랫폼 export 통과는 **2026-11-24** 기록을 유지한다. 이번 개발 웹 번들 로딩 확인과 구분한다. 커밋·배포 없음.
- 남은 일: 사용자 복구 결과를 확인한다. 진행 전/오류이면 같은 PC의 앱에서 복구 메일 요청→최신 링크→직접 새 비밀번호 입력·저장→새 비밀번호 로그인 순서로 이어간다. 원문 링크·비밀번호·JWT를 채팅이나 문서에 남기지 않는다. 저장·재로그인 확인 후 S05-G-C의 2~3개 테스트 계정·테스트 가구 범위와 다중 계정/별도 세션 검증을 준비한다. S02-B 기기·S04·S05·S05-G 전체는 미완료이며 S06을 시작하지 않았다.
- 다음 읽을 파일: 이 최신 기록과 [복구 재개 조건](docs/AUTH_RECOVERY.md#외부-검증-재개). 복구 결과 확인 후에만 [S05 서비스 검증](docs/S05_SERVICE_VERIFICATION.md#재개-순서와-미실행-항목)과 [가구 데이터 계약](docs/HOUSEHOLD_DB.md)의 관련 부분을 읽는다.

## 복구 후 재로그인·로그인 후 텍스트 오류 수정 (2026-11-27)

- 사용자 제보: 새 비밀번호 변경은 된 것 같지만 변경 후 즉시 로그인되는 동작을 새 비밀번호 재로그인으로 바꾸고, 로그인 후 `Unexpected text node: . A text node cannot be a child of a <View>.` 콘솔 오류도 해결하도록 요청했다. 실제 공유 화면은 `/households`의 인증된 가족 진입 화면이었고 같은 텍스트 오류 2건을 확인했다. 이 제보만으로 실제 기존 비밀번호 거절·새 비밀번호 로그인까지 통과 처리하지 않는다.
- 원인과 수정: 복구 링크 교환이 만든 SDK 세션이 저장 후에도 유지돼 `계속하기`→`/start`에서 자동 진입했다. 저장 성공 후 비밀번호 입력을 지우고, 같은 계정인지 확인한 뒤 `signOut({ scope: 'local' })`로 이 기기의 복구 세션을 종료한다. 로컬 세션 제거를 확인한 후 `새 비밀번호로 다시 로그인해 주세요` 안내와 로그인 폼을 연다. 로그인 성공 뒤에만 기존 진입 경로로 이동한다. 종료 실패 시에는 저장 완료 상태에서 세션 종료만 재시도하며 비밀번호 저장을 반복하지 않는다. 서버 로그아웃이 실패하더라도 로컬 제거가 확인되면 재로그인이 가능하다. 다른 계정으로 바뀐 뒤 이전 저장 응답이 도착하면 종료·이동을 실행하지 않는다.
- 텍스트 오류 원인: 가족 화면의 `{error && ...}`·`{message && ...}`가 빈 문자열을 그대로 layout `View`에 전달했다. RN Web은 이 빈 문자열도 오류로 보고한다. 두 조건과 같은 방식의 초대 확인·초대 공유 오류/성공 안내를 boolean 조건으로 보정했다. 기존 Reusables·테마·접근성 요소를 재사용했으며 새 UI 의존성은 추가하지 않았다.
- 회귀 검증: 수정 전에는 저장 후 로그인 버튼이 나타나지 않는 회귀 실패를 확인했다. 가족 화면 검사에서도 `View`에 빈 문자열 2개가 전달되는 실패를 재현했다. 수정 후 실제 Expo Router·AuthProvider·Reusables 기반 관련 **2 suites/26 tests**가 통과했다. 저장 후 로그아웃·실제 시작 경로의 로그인 요구·인증 실패 뒤 새 비밀번호로 로그인·종료 재시도에서 저장 중복 방지·서버 종료 실패 후 로컬 제거·기존 계정 전환 보호를 검사했다. 가족 화면의 기본/오류/성공 상태에서는 실제 native `View`의 children에 빈 문자열을 포함한 원시 텍스트가 없는지 확인했다. 초기 회귀 작성 때 현재 RNTL에서 제거된 조회 API 사용으로 발생한 테스트 오류는 현재 `container.queryAll` API로 수정한 뒤 원래 렌더링 오류를 재현했다.
- 최종 전체 검사: `npm.cmd run check` **종료 코드 0**, 타입·린트, 앱 **16 suites/70 tests**, 하네스 **4 tests**, DB **10 tests** 모두 통과했다. `reports/check.json` 전체와 다섯 단계 `passed`, `checkedAt=2026-11-26T23:57:21.051Z`(**2026-11-27 08:57 KST**)를 확인했다. 변경한 코드·테스트의 편집기 진단도 오류 0건이다. VS Code 테스트 검색에는 두 파일이 등록되지 않아 저장소의 Jest 명령으로 실제 실행했다.
- 플랫폼·웹 확인: `npm.cmd run export:all` **종료 코드 0**, Android·iOS Hermes와 웹/CSS 번들 생성 통과. 실제 공유 `/households` 탭을 새로고침하고 화면 준비를 기다리는 동안 새 콘솔 오류를 수집해 `Unexpected text node` **0건**, 가족 진입 화면 로딩을 확인했다. 기존 개발 서버와 실제 인증 세션은 유지했으며 가족 생성·참여·초대·DB 변경은 실행하지 않았다. 인증 회귀의 서버 응답은 테스트에서 대체했으며 실제 사용자의 비밀번호 변경·새 비밀번호 로그인·기기 실행을 수행한 것으로 기록하지 않는다.
- 변경 파일: `src/features/auth/{auth.ts,ResetPasswordScreen.tsx,__tests__/reset-password-route.test.tsx}`, `src/features/household/{FamilyScreen.tsx,InviteScreen.tsx,InviteShareActions.tsx,__tests__/FamilyScreen.test.tsx}`, `docs/{AUTH_RECOVERY,DEVELOPMENT_HARNESS,DECISIONS}.md`, 이 상태 파일. 무시된 검사 보고서·번들도 재생성됐다. 기존 다른 작업·원본 자료·패키지/lockfile·DB 마이그레이션은 보존했다. 커밋·외부 배포 없음.
- 남은 일과 다음 읽기: 이번 두 오류의 코드 수정·로컬 검증은 완료했다. 실제 복구 메일→저장→로그인 폼→기존 비밀번호 거절·새 비밀번호 로그인과 앱 재시작 세션은 [복구 재개 조건](docs/AUTH_RECOVERY.md#외부-검증-재개)으로 확인한다. 관련 수정 확인 시 위 인증·가족 화면과 인접 테스트만 읽는다. 이후 [S05-G-C](docs/S05_SERVICE_VERIFICATION.md#재개-순서와-미실행-항목)를 이어간다. S02-B 실기기·소셜 D-03·S04/S05 전체·다중 계정/별도 세션 서비스 경쟁은 미완료로 유지하며 S06은 시작하지 않았다.

## 다음 단계 재개·개발 서버 복구 (2026-12-02)

- 현재 목표: 선행 S04-B 실제 복구 후 새 비밀번호 재로그인 확인. 최근 수정 이후 저장·재로그인 결과만 사용자에게 요청했으며 기록 시점에는 응답 전이다. 비밀번호·메일 링크·JWT는 요청하거나 저장하지 않았다. 이 확인 없이 S05-G-C나 S06으로 진행하지 않았다.
- 실행 환경: 시작 시 기존 `http://localhost:8081/status`에 연결되지 않았다. `createAndRunTask`는 `No invocation context`로 실패했고 작업 파일도 생성되지 않아 하네스의 `npm.cmd start -- --lan --port 8081 --max-workers 2`로 직접 시작했다. 8081 개발 서버는 실행 중으로 남겼다. 최종 `/status` **HTTP 200**, 웹 페이지 **HTTP 200**, 그 페이지가 참조하는 개발 entry 번들 **HTTP 200**·`application/javascript`·응답 약 **26.7초**를 확인했다. 번들 원문은 출력하거나 저장하지 않았다.
- 화면 확인 한계: `openBrowserPage` 실패, Computer Use 초기화 두 차례 시간 초과, 별도 브라우저 연결도 시간 초과였다. 현재 로그인/가구 화면·브라우저 세션·콘솔 오류 유무는 확인하지 못했다. HTTP 응답을 실제 재로그인·기기 검증 통과로 간주하지 않는다. 이번 연결 도구 목록에는 Supabase MCP가 없어 원격 SQL·Auth 설정을 조회하거나 변경하지 않았다.
- 이번 실제 검사: `npm.cmd run check` **종료 코드 0**, 타입·린트, 앱 **16 suites/70 tests**, 하네스 **4 tests**, DB **10 tests** 모두 통과했다. `reports/check.json` 전체와 다섯 단계 `passed`, `checkedAt=2026-12-02T07:55:24.332Z`(**16:55 KST**)를 확인했다. 앱 코드·패키지 변경이 없어 플랫폼 export·의존성 검사는 재실행하지 않았다. 마지막 Android/iOS Hermes·웹 export 통과는 2026-11-27 기록을 유지한다.
- 변경 파일: 이 상태 파일과 무시된 검사 보고서·개발 캐시만 갱신됐다. 앱 코드·패키지/lockfile·원본 자료·마이그레이션은 변경하지 않았다. 계정·메일·비밀번호·가구 데이터·서버 설정 변경, 커밋·외부 배포는 없다.
- 남은 일·다음 읽을 파일: 사용자 실제 재로그인 결과와 [복구 재개 조건](docs/AUTH_RECOVERY.md#외부-검증-재개)을 먼저 확인한다. 미진행/오류이면 실행 중인 같은 PC의 앱에서 복구 흐름을 이어가며 사용자 직접 비밀번호 입력을 유지한다. 확인 후 [S05-G-C 재개 순서](docs/S05_SERVICE_VERIFICATION.md#재개-순서와-미실행-항목)의 2~3개 테스트 계정·테스트 가구 범위를 준비한다. S02-B 기기·소셜 D-03·S04·S05·S05-G 전체와 실제 다중 계정/별도 세션 경쟁은 미완료다.

## 브라우저 연결 오류 원인 구분 (2026-12-02 17:00 KST)

- 사용자 질문에 따라 앱 서버와 브라우저 제어 도구를 따로 확인했다. 이번 `openBrowserPage('about:blank')`는 Page ID를 반환하며 성공했다. 앞선 도구의 실행 컨텍스트/초기화 실패가 이번 호출에서도 지속된다고 단정하지 않는다.
- 실제 앱 주소로 이동하면 `net::ERR_CONNECTION_REFUSED`가 발생했고, 셸 HTTP 조회도 연결 실패·8081 LISTEN 없음이었다. 이전 개발 서버 실행 세션 조회도 `Unknown process id 61789`였다. **현재 앱 접속 실패의 직접 원인은 8081 서버 미실행**이며, 프로세스가 종료된 구체 원인은 종료 로그가 없어 확인하지 못했다. 이전 기록의 실행 중 안내는 당시 HTTP 200 확인 시점의 상태이며 지속 실행을 보장하지 않는다.
- 앞선 `No invocation context`와 Computer Use 초기화 시간 초과는 도구 측 실패로 구분한다. 그 근본 원인이나 확장 충돌을 입증할 로그는 확인하지 못했으므로 가설로 확정하지 않는다. 브라우저 도구 실패를 앱 코드·Supabase 인증 실패로 간주하지 않는다.
- 변경 파일: 이 상태 파일만 현재 실행 상태에 맞게 보정했다. 앱·서버·DB 설정 변경과 서버 재시작은 없으며 코드 변경이 없어 검사·번들을 반복하지 않았다. 직전 16:55 KST 전체 검사 통과는 유지한다. 다음 앱 검증 전 [개발 하네스](docs/DEVELOPMENT_HARNESS.md)의 실행 명령으로 서버를 시작하고, HTTP 응답과 실제 화면을 각각 확인한다.

## 개발 서버 재실행·로그인 화면 확인 (2026-12-04 14:13 KST)

- 사용자 요청: 개발 서버를 다시 실행해 직접 테스트할 수 있도록 준비한다. 시작 시 8081 LISTEN 없음·공유 브라우저 오류 페이지 상태였다. 기존 의존성과 환경 파일의 존재만 확인했으며 비밀값은 출력하지 않았다.
- 실행: `createAndRunTask`는 이번에도 `No invocation context`로 실패했고 작업 파일은 생성되지 않았다. 설치된 Node로 기존 Expo CLI를 `start --lan --port 8081 --max-workers 2` 인자와 함께 별도 백그라운드 프로세스로 시작했다(`Start-Process`, 숨김 창, PID 24736). 이는 하네스의 npm start 스크립트가 실행하는 같은 CLI다. 기존 프로세스 일괄 종료·의존성 설치·캐시 삭제는 하지 않았다. 표준 출력/오류는 Git 무시된 `reports/dev-server.stdout.log`·`reports/dev-server.stderr.log`에 남기며 원문 키·토큰은 기록하지 않는다.
- 실제 확인: `/status` **HTTP 200**·`packager-status:running`을 확인했다. 기존 공유 브라우저에서 `http://localhost:8081/`를 열었고 제목 **집모리**, **집모리 시작하기** 제목과 이메일·비밀번호 입력란, 비밀번호 표시·로그인·가입·복구 버튼이 나타났다. 개발 웹 번들은 **7.7초/1032 modules**로 생성됐다. 브라우저 제어와 실제 로그인 화면 진입이 모두 성공했다. 사용자 입력·메일 발송·계정/가구 변경은 실행하지 않았다.
- 변경·검증 범위: 이 상태 파일과 무시된 개발 로그/캐시만 갱신했다. 앱 코드·패키지·마이그레이션 변경이 없어 전체 check·플랫폼 export를 반복하지 않았다. 마지막 전체 check는 **2026-12-02 16:55 KST passed**(앱 70·하네스 4·DB 10, 타입·린트 포함), 마지막 export는 2026-11-27 통과 기록을 유지한다. 현재 서버 응답·화면 확인을 향후 턴/호스트 재시작 이후의 지속 실행 보장으로 간주하지 않는다. 커밋·외부 배포 없음.
- 남은 일·다음 읽기: 사용자가 열린 로그인 화면에서 직접 테스트한다. 실제 새 비밀번호 로그인 결과는 [복구 재개 조건](docs/AUTH_RECOVERY.md#외부-검증-재개)에 따라 확인한다. 그 뒤 [S05-G-C](docs/S05_SERVICE_VERIFICATION.md#재개-순서와-미실행-항목)를 이어간다. S02-B 기기·소셜 D-03·S04·S05·S05-G 전체의 미완료 상태는 유지한다.

## 복구 메일 요청의 DNS 오류 진단 (2026-12-04 14:23 KST)

- 사용자 제보: `네트워크를 확인하고 다시 시도해 주세요.` 안내가 표시됐다. 초기에는 로그인 오류로 가정했으나, 브라우저의 실제 요청과 화면으로 **비밀번호 복구 메일 요청** 오류임을 확인했다. `/auth/v1/recover` 2건은 각각 약 32ms·30ms 후 `net::ERR_NAME_NOT_RESOLVED`로 실패했고 HTTP 응답은 없었다. 메일 접수 성공으로 기록하지 않는다. 사용자가 입력한 이메일·비밀번호·원문 링크·키·토큰은 이 문서에 남기지 않는다.
- 앱/설정: 기존 개발 서버 `/status` **HTTP 200**, 브라우저 `navigator.onLine=true`였다. 환경 파일의 프로젝트 URL은 기존 검증 프로젝트와 일치하고 Publishable Key가 존재함만 확인했다. 값은 출력하지 않았다. 환경 파일·앱 코드는 변경하지 않았다.
- DNS: 시스템 기본 DNS·Cloudflare `1.1.1.1`·Google `8.8.8.8` 모두 프로젝트 호스트에 `DNS_ERROR_RCODE_NAME_ERROR`(**NXDOMAIN**)를 반환했다. `supabase.com`의 A 레코드는 정상 조회됐다. DNS/방화벽/보안 설정과 호스트 파일은 변경하지 않았다. [공식 NXDOMAIN 안내](https://supabase.com/kb/troubleshooting/nxdomain-error-connecting-to-a-supabase-project)는 프로젝트 주소 불일치·일시 중지·삭제·네트워크별 DNS 문제를 가능한 원인으로 설명한다. 이번 증거만으로 프로젝트가 중지/삭제됐다고 확정하지 않는다.
- 외부 상태 확인 한계: 현재 연결 도구에 Supabase MCP가 없다. 브라우저로 해당 프로젝트 Dashboard를 열었지만 로그인 화면으로 이동했다. 사용자에게 직접 로그인 완료 여부 또는 Paused/프로젝트 없음 상태만 요청했다. 인증 입력 자동화·계정 생성·복구 메일 재요청·프로젝트 재개·DB 변경은 실행하지 않았다.
- 변경·검증: 이 상태 파일만 최신 장애에 맞게 갱신했다. 앱 코드 변경이 없어 전체 check·플랫폼 export는 반복하지 않았다. 마지막 check는 **2026-12-02 16:55 KST 전체 통과** 기록을 유지하며, 이 로컬 통과를 현재 원격 인증 정상 동작으로 간주하지 않는다. 커밋·외부 배포 없음.
- 남은 일·다음 읽기: 로그인된 Dashboard에서 기존 프로젝트의 상태와 URL을 확인한다. Paused라면 기존 프로젝트 재개 절차와 결과를 확인하고, Active인데 DNS가 없거나 프로젝트가 보이지 않으면 원인을 추가 확인한다. DNS 복구 뒤 읽기 전용 Auth health/API 응답을 확인한 다음 사용자가 복구 메일을 다시 요청한다. 실제 서비스 접속과 [복구 재개 조건](docs/AUTH_RECOVERY.md#외부-검증-재개)을 확인하기 전에는 S04·S05 완료 또는 S06 진행으로 기록하지 않는다.

## 기존 비밀번호 재사용 안내 수정 (2026-12-04)

- 사용자 제보: 복구 폼에서 기존 비밀번호와 같은 값을 저장할 때 일반 저장 실패 안내가 나오며 다른 비밀번호는 정상 저장된다. 동일 비밀번호에는 다른 값을 입력하라는 전용 안내를 요청했다. 첨부 화면의 일반 오류를 확인했으며 실제 계정 비밀번호·원문 링크·토큰은 요청/재생하지 않았다. 다른 비밀번호의 서비스 저장 정상은 사용자 확인으로 기록하고, 실제 새 비밀번호 재로그인·기기 검증까지 확인한 것으로 확대하지 않는다.
- 원인/수정: 저장 API가 문자열 `code`만 읽어 숫자 `code`와 별도 `error_code`를 포함하는 구형 Auth 오류 응답에서 오류 종류를 잃었다. 설치된 Supabase SDK의 구형 응답 처리도 대조했다. 두 형식을 공통 `code`로 보존하며 `same_password` 안내를 **기존 비밀번호와 같아요. 다른 비밀번호를 입력해 주세요.**로 바꿨다. HTTP 상태·고정된 세션 토큰·서버 메시지 원문 비노출 정책은 유지한다. 실제 사용자 응답 원문을 별도로 수집한 것은 아니다.
- 회귀 검증: 기존 문자열 `code` 응답과 숫자 `code`/문자열 `error_code` 응답을 검사한다. 실제 저장 API·Expo Router·AuthProvider·Reusables를 연결하고 HTTP 경계만 대체해, 동일 비밀번호 거절 → 전용 안내 → 마스킹된 두 입력 보존·저장 버튼 재활성·로그아웃 없음 → 다른 비밀번호로 수정/저장 → 복구 세션 종료·재로그인 폼을 확인했다. 집중 검사 **2 suites/19 tests 통과**. 변경한 코드·테스트 네 파일의 편집기 진단도 오류 없음이다.
- 최종 `npm.cmd run check`: **종료 코드 0**, 타입·린트, 앱 **16 suites/72 tests**, 하네스 **4 tests**, DB **10 tests** 통과했다. `reports/check.json` 전체와 다섯 단계가 `passed`, `checkedAt=2026-12-04T07:39:40.829Z`(**16:39 KST**)임을 확인했다. 패키지가 바뀌지 않아 `check:deps`는 반복하지 않았다.
- 개발 웹 반영: 기존 8081 서버를 재시작하지 않고 웹 페이지·해당 개발 entry 번들 **HTTP 200**과 새 한국어 안내 문자열 포함을 확인했다. 실제 사용자의 복구 페이지를 새로고침하거나 저장 버튼을 대신 누르지 않았다. 따라서 현재 복구 링크·사용자 입력을 소비하는 검증은 하지 않았다.
- 최종 `npm.cmd run export:all`: **종료 코드 0**, Android·iOS Hermes와 웹/CSS 번들 생성 통과. 실제 APK/IPA 설치·실기기 실행 검증은 아니다.
- 변경 파일: `src/features/auth/{passwordApi.ts,auth.ts,__tests__/recovery-api.test.ts,__tests__/reset-password-route.test.tsx}`, `docs/AUTH_RECOVERY.md`, 이 상태 파일. 무시된 검사 보고서·번들도 재생성됐다. 앱 레이아웃·Reusables·패키지/lockfile·원본 자료·마이그레이션은 보존했으며 계정·메일·비밀번호·DB/프로젝트 설정 변경, 커밋·외부 배포는 없다.
- 남은 일·다음 읽기: 사용자가 실제 복구 폼에서 동일 비밀번호 안내와 다른 값 저장 결과를 확인한다. [복구 계약](docs/AUTH_RECOVERY.md)의 실제 새 비밀번호 재로그인·기기 항목과 [S05-G-C](docs/S05_SERVICE_VERIFICATION.md#재개-순서와-미실행-항목)는 계속 미완료다. 부모 S02·S04·S05를 완료 처리하거나 S06을 시작하지 않았다. 이전 DNS 장애는 후속 사용자 정상 저장 제보와 구분하며 복구 경위를 추정하지 않는다.

## S06 보관 장소 계층 로컬 구현 (2026-12-11)

- 진행 판단: 사용자 요청 "다음 계획부터 이어서 진행"에 따라 상태를 확인했다. 남은 S04-B 재로그인·S05-G-C·S02-B는 사용자 계정·메일·실기기 또는 서버 데이터 생성이 필요한 외부 검증이라 이번 세션에서 대신 실행하지 않았다. 계획의 다음 세션 S06을 로컬 DB·앱 범위에서 진행했다. 선행 S05는 로컬 구현만 완료된 상태이며, 부모 S05 미완료 표시를 바꾸지 않았다. 시작 전 기준 `check`도 전체 통과를 확인했다(앱 16 suites/72 tests, DB 10).
- S06-A DB/API: `public.locations`(같은 가구 부모 복합 FK·자기 부모 CHECK·RLS 조회만), 쓰기 RPC `create_location`·`update_location`(수정·이동)·`delete_location`, 조회 RPC `list_locations`·`get_location`(INVOKER, 경로·하위 수·`(name, id)` 커서·이름 검색)을 추가했다. 모든 쓰기는 가구 행 잠금 후 권한→영수증 재시도→버전→계층 검사 순서다. 순환 `LOCATION_CYCLE`, 6단계 초과 `LOCATION_TOO_DEEP`, 하위 존재 삭제 `LOCATION_NOT_EMPTY`, 타 가구/삭제 부모 `PT404 PARENT_NOT_FOUND`, 버전 충돌 `PT409 LOCATION_CHANGED`를 반환한다. 앱 API·타입·한국어 오류 문구·코드포인트 기준 입력 검증을 추가했다. [장소 계약](docs/LOCATION_DB.md)
- S06-B 화면: LOC-001 탐색(현재 위치·하위 보기·상위 이동·검색·더 보기·장소 추가)과 선택 모드(최상위·이동 대상/하위/6단계 차단), LOC-002 생성·수정(이름·유형 라디오·상위 선택·설명·폐기 확인·충돌 후 재조회·삭제), LOC-003 상세(경로·유형·설명·하위 목록·하위 추가·수정·이동·삭제·사라진 장소 처리). 경로는 물건 탭 → `/locations`, `/locations/[id]`, `/locations/new?parent=`, `/locations/edit?id=`이며 네이티브 뒤로 헤더와 화면 복귀·앱 복귀 재조회를 사용한다. 탭 레이아웃의 인증/가구 확인을 `RequireHousehold`로 분리해 함께 사용한다.
- 범위 조정(DECISIONS S06 기록): 장소 사진은 S07 물건 사진과 함께, 장소 활동/outbox는 S15에서, 물건 수·물건 목록·물건 추가는 S07에서 연결한다. 해당 버튼은 노출하지 않는다. P-06·P-02는 임시 가정 그대로다.
- 발견·수정: Reusables Button의 기본 `role="button"`이 `accessibilityRole="radio"`보다 우선해 유형 선택지가 라디오로 노출되지 않았다. 테스트 실패로 확인하고 `role="radio"`로 고쳤다.
- 검증: DB `node --test`로 **장소 5 tests**를 확인했다. 범위는 두 가구·anon·제거된 구성원 거절, 타 가구 부모(RPC·복합 FK), TC-005, 6단계 생성·이동, 버전·영수증, 하위 존재 삭제, 검색·커서, 영수증 실패 롤백이다. 순환 검사와 깊이 제한을 일부러 망가뜨린 변이 실행에서 해당 테스트가 실패함을 확인한 뒤 원복했고, 원복 후 재실행도 통과했다. 앱 테스트는 API 5, 화면 7, 경로 2건이다. 최종 `npm.cmd run check`: **종료 코드 0**, 타입·린트, 앱 **19 suites/86 tests**, 하네스 **4**, DB **15**(가구 10+장소 5), `reports/check.json` 전체·다섯 단계 `passed`, `checkedAt=2026-12-11T00:23:24.589Z`(**09:23 KST**). `npm.cmd run export:all`: **종료 코드 0**, Web·iOS Hermes·Android 번들 생성.
- 미검증·남은 일: 서버 적용은 아래 **서버 적용 결과** 기록을 따른다. 실제 JWT 두 가구 격리, 별도 세션 동시 이동 순환 방지(PGlite 단일 세션은 경쟁 검증 아님), 실기기 화면·키보드·뒤로 헤더, 웹 화면 시각 확인(로그인 계정 없이 진행 불가)은 하지 않았다. 헤더 뒤로가기는 작성 중 폐기 확인을 거치지 않는다(취소 버튼만 확인).
- 변경 파일: `supabase/migrations/20261211000100_locations.sql`, `scripts/{db-harness.mjs,location-db.test.mjs,household-db.test.mjs}`, `package.json`(test:db), `src/features/locations/*`(API·hooks·화면 5개·경로 래퍼·테스트 3개), `src/features/household/RequireHousehold.tsx`, `src/features/items/ItemsScreen.tsx`, `src/navigation/useFocusSignal.ts`, `src/shared/ui/components.tsx`(Button variant·ListRow·ChoiceGroup·Screen belowHeader), `app/(tabs)/{_layout,items}.tsx`, `app/locations/{index,[id],new,edit}.tsx`, `docs/{LOCATION_DB,DECISIONS,DEVELOPMENT_HARNESS}.md`, `README.md`, 이 상태 파일. 새 패키지·lockfile 변경, 원본 자료 변경, 계정 변경, 커밋·외부 배포는 없다. 서버 변경은 아래 승인된 마이그레이션 적용 1건이다.
- 다음 읽을 파일: 이 기록과 [장소 계약](docs/LOCATION_DB.md), DECISIONS의 **S06 보관 장소 개발 기준**. 실제 JWT·별도 세션 검증은 [서비스 검증 기록](docs/S05_SERVICE_VERIFICATION.md)의 S05-G-C 재개 순서와 함께 준비한다. S07 시작 시 DEVELOPMENT_PLAN의 S07 절, `src/features/locations/{locations.ts,LocationBrowser.tsx}`(선택 모드 재사용), 장소 마이그레이션의 `delete_location`(물건 검사 추가 지점)을 읽는다.
- **서버 적용 결과(2026-12-11, 사용자 승인 "서버에 적용해줘")**: 실제 Supabase 프로젝트 zipmori(main PRODUCTION)에 `20261211000100_locations.sql`을 **적용했다**. Supabase MCP·CLI·접근 토큰이 없어 첫 시도에서는 Claude in Chrome 미연결로 중단했다. 이후 사용자가 확장을 연결·로그인해 로그인된 Dashboard SQL Editor로 진행했다.
  - 사전 점검(읽기 전용): 이력 `20261119000200`·`300`·`400`, 이력 열 `version·statements·name`, `public.locations` 없음, S06 함수 0개, 선행 객체 확인 `true`, PostgreSQL 17.12.
  - 적용: 편집기 내용의 SHA-256이 생성 스크립트(16396바이트)와 일치함을 확인했다. 실행 결과는 `Success. No rows returned`다.
  - 사후 점검(`supabase/verification/s06_location_check.sql`, **10:25 KST**): `s06_catalog_ok=true`, 함수 **10/10**(DEFINER/INVOKER 구분·빈 search_path·authenticated 실행 범위·anon/PUBLIC 실행 없음), `table_ok=true`(RLS·authenticated SELECT만·정책 1개·제약 3개), 이력 1건·로컬 MD5/길이 일치.
  - Advisor(Security linter 재실행 후): Security 오류 0·WARN 13·INFO 5다. WARN 12개는 인증 사용자 실행 SECURITY DEFINER RPC로, 기존 9개와 `create/update/delete_location` 3개다. 기존과 같은 유형이며 내부에서 `auth.uid()`·가구 권한을 검사한다. 나머지 WARN 1개는 Auth **Leaked Password Protection Disabled**다. S05-G-B 기록(WARN 9)에는 없던 항목이고 이번 마이그레이션과 무관한 Auth 설정이다. 계정 설정 변경이라 바꾸지 않았으며 사용자 결정이 필요하다. INFO 5개는 비공개 테이블 RLS 정책 없음으로 변화가 없다.
  - Performance: 오류·경고 0, INFO 8이다. FK 인덱스 없음 6개는 기존 4개와 `locations_created_by_fkey`·`locations_updated_by_fkey`다. 미사용 인덱스 2개는 `household_activity` 1개와 적용 직후인 `locations_children`이다. 감사 열 FK 인덱스는 기존 항목과 함께 후속 성능 검토로 둔다. Health 0/0/0. 작업용 브라우저 탭은 닫았다.
  - 미검증: 앱으로 실제 장소 데이터를 만들지 않았다. 실제 JWT 두 가구 격리, 별도 세션 동시 이동 순환 방지, 제거 직후 거절은 확인하지 않았다(S05-G-C와 같은 테스트 계정 필요). 부모 S06은 **미완료**다. 문서만 고쳐 로컬 `check`는 재실행하지 않았고 마지막 결과는 09:23 KST 전체 통과다. 커밋·외부 배포는 없다.
  - 적용 방식 기록: 적용 스크립트는 마이그레이션 원문을 단일 `DO` 문으로 감싸 MD5(`6afba1c687798ff1238dc42a32aa6f2f`)·15589바이트가 다르거나 같은 버전 이력이 있으면 중단하고, 마이그레이션과 이력 1건을 한 트랜잭션으로 저장한다. 명시적 BEGIN/COMMIT은 실패 시 풀 연결에 중단된 트랜잭션을 남겨 제거했다. 사전 점검은 이력·S06 객체 부재·선행 객체를 읽기 전용으로 확인한다. 사후 점검은 `supabase/verification/s06_location_check.sql`이다. 서버와 같은 상태(4개 마이그레이션·200~400 이력)의 PGlite 리허설에서 적용 성공·사후 점검 `s06_catalog_ok=true`(함수 10/10)·재적용 거절·변조 원문 거절 후 객체/이력 없음·적용 함수의 순환 거절과 목록 조회를 확인했다. 스크립트 생성기는 scratchpad의 `s06apply/build.mjs`(임시 위치)이며 마이그레이션 파일에서 다시 만들 수 있다. 이 마이그레이션의 재적용은 필요 없고, 다시 실행해도 이력 확인으로 중단된다.

## S07-A/B 물건 등록·조회 로컬 구현 (2026-12-11)

- 진행 판단: 사용자 지시 "커밋하고 이어서 진행해"·"계속 계획이 끝나면 다음 계획을 자동진행"에 따라 진행했다. S06 변경을 `main`이 아닌 새 `develop` 브랜치에 커밋(`a15716c`)했다(푸시 없음). AGENTS.md에는 계획 자동 진행 규칙을 추가했다. 운영 서버 적용은 건마다 승인을 받는다. 다음 계획 S07은 사진 저장소·패키지가 따로 필요해 A(DB/API)·B(화면)·C(사진)로 나눴다. A/B를 이번에 완료했다.
- S07-A DB/API: `public.items`(같은 가구 장소 복합 FK·RLS 조회만·논리 삭제)를 추가했다. 쓰기 RPC는 `create_item`·`update_item`·`move_item`·`verify_item_location`·`delete_item`이다. 조회 RPC `list_items`는 이름·브랜드·모델·태그 검색, 카테고리·장소(하위 포함 선택) 필터, 최근 수정순/이름순 커서, 필터 기준 총수를 제공한다. 조회 RPC `get_item`도 추가했다. 장소 쪽은 `delete_location`이 물건 있는 장소를 `LOCATION_NOT_EMPTY`로 거절하고, `list_locations`·`get_location`이 `item_count`·`total_item_count`를 반환하도록 다시 만들었다. 위치 확인은 읽은 장소가 바뀌면 `ITEM_MOVED`로 거절하며 내용 버전을 올리지 않는다. [물건 계약](docs/ITEM_DB.md)
- S07-B 화면: ITM-001 물건 탭(검색·필터·정렬·물건 수·더 보기·선택 모드·보관 장소 이동)을 추가했다. ITM-002(이름+장소 기본 노출, 추가 정보 접기, 장소 선택 중 새 장소 추가, 같은 장소 같은 이름 경고, 저장 후 같은 장소 다음 물건 등록, 폐기 확인·충돌 재조회)도 추가했다. ITM-003(경로·마지막 확인자/시각·최신 위치 재조회 후 확인·위치 이동·수정·삭제·장소 상세 이동)과 LOC-003 물건 목록·물건 추가, LOC-001 물건 수·전체 물건 보기도 연결했다. `LocationBrowser`에 보관 장소 선택 모드(최상위 없음, 6단계 장소 선택 가능)를 추가했다.
- 공통화: 목록/상세 로딩 `src/shared/data.ts`, 요청 UUID·단일 실행 `src/shared/commands.ts`, 공통 오류 `src/shared/errors.ts`(RPC 미존재 `PGRST202` 안내 포함)를 만들고 장소 훅을 이 위로 옮겼다. `LocationRoute`는 `src/features/household/HouseholdStackRoute.tsx`로 일반화했다. DB 테스트 공통 `createHousehold`·`addMember`는 `scripts/db-harness.mjs`로 옮겼다.
- 범위 조정·가정(DECISIONS S07): P-01 임시 가정(이름+장소 필수), 카테고리 9개·태그 배열(10개·30자) 개발 기본값, 등록/이동자를 마지막 확인자로 기록한다. 사진은 S07-C로 분리했다. 연결 소모품·할 일은 S09·S12에서 연결한다.
- 검증: DB `item-db` **6 tests**를 확인했다. 범위는 권한·격리·복합 FK, TC-003·004, 버전·영수증·위치 확인, TC-007·물건 수·삭제 거절, 검색·필터·커서·총수, 영수증 실패 롤백이다. 변이 실행에서 물건 있는 장소 삭제 허용·위치 확인 무시·이동 버전 무시를 각각 일부러 넣으면 해당 테스트가 실패했다. 원문 해시 복원을 확인했다. 앱 테스트는 API 5, 화면 8, 경로 3건이다. 서버와 같은 형식의 이력 테이블을 둔 PGlite 리허설에서 `s06_location_check.sql`(10/10)과 새 `s07_item_check.sql`(14/14·`s07_catalog_ok=true`)이 통과했다. 최종 `npm.cmd run check`: **종료 코드 0**, 타입·린트, 앱 **22 suites/102 tests**, 하네스 **4**, DB **21**(가구 10+장소 5+물건 6), `reports/check.json` 전체·다섯 단계 `passed`, `checkedAt=2026-12-11T02:07:01.620Z`(**11:07 KST**). `npm.cmd run export:all`: **종료 코드 0**, Web(988 modules)·Android(1769)·iOS Hermes(1774) 번들 생성.
- 미검증·남은 일: 실제 Supabase에 물건 마이그레이션 **미적용**이다. 연결된 실제 앱의 물건 탭·장소 물건 목록은 적용 전까지 서버 준비 안내를 표시한다. 실제 JWT 두 가구 격리, 별도 세션 동시 위치 수정, 실기기 화면·키보드, 웹 시각 확인은 하지 않았다. **S07-C 사진**(물건 최대 5장·10MB, 장소 사진, 업로드 실패·고아 파일 정리)이 남아 부모 S07은 미완료다.
- 변경 파일: `supabase/migrations/20261211000200_items.sql`, `supabase/verification/s07_item_check.sql`, `scripts/{db-harness.mjs,item-db.test.mjs,location-db.test.mjs}`, `package.json`(test:db), `src/shared/{data,commands,errors}.ts`, `src/features/items/*`(API·훅·화면 6개·테스트 3개), `src/features/locations/{locations.ts,useLocations.ts,LocationBrowser.tsx,LocationDetail.tsx,LocationDelete.tsx}`와 테스트 3개, `src/features/household/HouseholdStackRoute.tsx`(이동), `app/items/{[id],new,edit}.tsx`, `app/locations/{index,[id],new,edit}.tsx`, `docs/{ITEM_DB,DECISIONS,DEVELOPMENT_HARNESS}.md`, `README.md`, `AGENTS.md`(자동 진행 규칙), 이 상태 파일. 새 패키지·lockfile 변경, 원본 자료 변경, 서버/계정 변경, 푸시·외부 배포는 없다. 커밋은 S07-A/B 완료 시점에 `develop`에 한다.
- 다음 읽을 파일: 이 문서 상단의 다음 읽을 파일 2번.

## S07-C 물건·장소 사진 로컬 구현 (2026-12-11)

- 진행 판단: AGENTS.md 자동 진행 규칙에 따라 S07-A/B 커밋(`d8a92c9`, `develop`, 푸시 없음) 후 이어서 진행했다. 서버 적용·함수 배포는 외부 반영이라 하지 않았다.
- DB(`20261211000300_photos.sql`): 비공개 버킷 `item-photos`(10485760바이트, JPG/PNG/WEBP)와 `public.photos`(물건 또는 장소 하나, 같은 가구 복합 FK, PENDING→READY, 논리 삭제·정리 표시)를 추가했다. RPC는 `begin_photo_upload`(5장 제한·1시간 지난 예약 회수)·`complete_photo_upload`(파일 존재 확인)·`delete_photo`·`list_photos`다. Storage 정책은 자기 예약 이름에만 업로드, READY만 읽기, 삭제된 사진·자기 예약만 제거, 덮어쓰기 불가다. 물건·장소 논리 삭제 트리거가 사진을 함께 삭제 처리한다. 정리용 `photo_cleanup_candidates`·`mark_photo_objects_purged`는 Edge Function이 API로 부를 수 있게 `public`에 두고 service_role만 실행한다. [물건 계약 사진 절](docs/ITEM_DB.md)
- 정리 작업: `supabase/functions/photo-cleanup/{index.ts,cleanup.mts}`(Deno). `POST`+`x-cleanup-secret`(함수 비밀 `PHOTO_CLEANUP_SECRET`)일 때만 100개씩 최대 10묶음을 Storage API로 지우고 표시한다. `config.toml`에 `verify_jwt=false`를 추가했다. **배포·비밀 설정·예약 실행은 하지 않았다.**
- 앱: `src/features/photos/{photos.ts,pickPhoto.ts,PhotoSection.tsx}`. 형식·10MB를 기기에서 먼저 확인한 뒤 예약→`upload(upsert:false)`→완료 순서로 올리고, 실패하면 예약 삭제·파일 제거를 시도한 뒤 원래 오류를 보여준다. 목록은 1시간 서명 URL을 쓴다. 상세 사진 영역은 "n/5장", 크게 보기, 앨범/촬영 추가, 카메라 권한 거절 안내, 5장 도달 안내, 링크 실패 표시, 삭제 확인·재시도 요청 재사용, 불러오기 실패 재시도를 제공한다. `ItemDetail`·`LocationDetail`에 `renderPhotos`를 추가하고 `/items/[id]`·`/locations/[id]` 경로에서 조합했다. 물건 등록 완료 카드에 사진 추가 위치를 안내한다. `app.json`에 `expo-image-picker` 플러그인(사진·카메라 권한 문구, 마이크 끔)을 추가했다.
- 범위 조정·가정(DECISIONS S07-C): 사진 추가·삭제는 상세 화면에서 즉시 저장하며 등록·수정 폼에는 두지 않는다. 허용 형식은 JPG·PNG·WEBP(HEIC 불가)이고 JPEG 품질 0.8로 다시 인코딩한다. 구성원 누구나 READY 사진을 삭제할 수 있다.
- 검증: DB `photo-db` **5 tests**(예약·Storage 정책·격리, 5장·만료 예약, 삭제·트리거·정리 후보, 영수증 실패 롤백, 정리 함수 로직의 PGlite 통합). 변이 8가지(남의 예약 업로드 허용, 살아 있는 사진 제거 허용, 6장 허용, 예약 만료 없음, 물건 삭제 트리거 제거, 살아 있는 사진 정리 표시, 파일 없이 완료, 남의 예약 삭제)를 일부러 넣으면 모두 테스트가 실패했고 원문 해시 복원을 확인했다. 앱은 API 7, 화면 5건을 추가하고 물건·장소 경로 테스트에 사진 영역 확인을 넣었다. PGlite 리허설에서 `s06`(10/10)·`s07`(14/14)·새 `s07c_photo_check.sql`(9/9, 버킷·정책·트리거·이력, `s07c_catalog_ok=true`)이 통과했다. 권한 하나를 잘못 부여하고 정책 하나를 지운 음성 리허설은 `false`로 잡혔다. 첫 전체 check는 테스트의 `global` 타입 오류로 typecheck가 실패해 `globalThis`로 고친 뒤 다시 실행했다. 최종 `npm.cmd run check`: **종료 코드 0**, 타입·린트, 앱 **24 suites/114 tests**, 하네스 **4**, DB **26**(가구 10+장소 5+물건 6+사진 5), `reports/check.json` 다섯 단계 `passed`, `checkedAt=2026-12-11T02:49:40.122Z`(**11:49 KST**). `npm.cmd run export:all`: **종료 코드 0**, Web(995 modules)·Android(1776)·iOS Hermes(1781) 번들 생성(사진 선택 플러그인 포함).
- 미검증·남은 일: 실제 Supabase에 물건·사진 마이그레이션 **미적용**, 정리 함수 **미배포**다. 실제 Storage API 업로드·서명 URL, 실제 JWT 두 가구 격리, 실기기 앨범·카메라 권한·HEIC 사진 변환·Android 프로세스 재시작 중 촬영 결과 복구, 웹 파일 선택 시각 확인은 하지 않았다. 부모 S07은 미완료다. `npm install` 출력의 기존 audit 경고(29건)는 손대지 않았다.
- 변경 파일: `supabase/migrations/20261211000300_photos.sql`, `supabase/verification/s07c_photo_check.sql`, `supabase/functions/photo-cleanup/{index.ts,cleanup.mts}`, `supabase/config.toml`, `scripts/photo-db.test.mjs`, `package.json`(expo-image-picker·test:db)·`package-lock.json`, `app.json`, `src/features/photos/*`(모듈 3개·테스트 2개), `src/features/items/{ItemDetail,ItemForm}.tsx`·`__tests__/item-routes.test.tsx`, `src/features/locations/{LocationDetail,LocationForm}.tsx`·`__tests__/location-routes.test.tsx`, `app/{items,locations}/[id].tsx`, `docs/{ITEM_DB,DECISIONS,DEVELOPMENT_HARNESS}.md`, `README.md`, 이 상태 파일. 원본 자료·서버·계정 변경, 푸시·외부 배포는 없다. 커밋은 S07-C 완료 시점에 `develop`에 한다.
- 다음 읽을 파일: 이 문서 상단의 다음 읽을 파일 2번.

## S08 상자 일괄 등록 로컬 구현 (2026-12-11)

- 진행 판단: AGENTS.md 자동 진행 규칙에 따라 S07-C 커밋(`4940439`, `develop`, 푸시 없음) 후 이어서 진행했다. 서버 적용은 하지 않았다.
- DB(`20261211000400_item_batches.sql`): `create_items_in_box(request, household, location, names, category)`(DEFINER). 이름은 trim 후 1~100자다. 0건 `BATCH_EMPTY`, 51건 이상 `BATCH_TOO_LARGE`, 빈/긴 이름·잘못된 분류는 `VALIDATION_ERROR`로 전체 거절한다. 장소 없음·삭제·다른 가구, 상자가 아닌 장소(`BOX_REQUIRED`)도 거절한다. 같은 요청은 첫 영수증(`count`, `item_ids`)을 반환한다. 수량 1, 등록자를 마지막 확인자로 기록한다. [물건 계약 일괄 등록 절](docs/ITEM_DB.md)
- 앱: `src/features/items/BoxBatchForm.tsx`(ITM-004)와 `NewBatch` 로더, `app/items/batch.tsx`(`?location=`은 상자일 때만 미리 선택)를 추가했다. 흐름은 상자 선택(`LocationBrowser` place 모드 `only: 'BOX'`)·새 상자(`LocationForm.initialKind`) → 이름 목록 → 목록 분석 → 미리보기 행 수정·빼기·같은 이름 안내 → 공통 분류 → 한꺼번에 저장 → 상자 상세다. 재시도는 같은 요청 UUID를 쓰고, 삭제·상자 아님 오류는 상자 선택을 비운다. 작성 중 취소는 확인한다. 진입은 물건 탭 `상자에 한꺼번에 등록`, 상자 상세 `이 상자에 한꺼번에 등록`이다. `items.ts`에 `parseItemNames`·`validateBatch`·`repeatedNames`·`createItemsInBox`·오류 문구를 추가했다.
- 범위·가정(DECISIONS S08): 이름+공통 분류만 받고, 상자 사진은 저장 후 상자 상세에서 추가한다. 같은 이름은 허용하고 안내만 한다.
- 검증: DB `batch-db` **4 tests**(TC-006 10건·재시도·다른 입력 거절·물건 수, 0/1/50/51·빈/긴/NULL 이름·분류 전체 거절, 상자 아님·삭제·장소 없음·다른 가구·anon 거절과 상자 이동 후 경로, 영수증 실패 전체 롤백). 변이 4가지(51건 허용, 상자 유형 무시, 재시도 영수증 무시, 잘못된 이름 건너뛰기)를 넣으면 모두 실패했고 원문 해시 복원을 확인했다. 앱은 API 2건, 화면 5건, 경로 2건을 추가했다. PGlite 리허설에서 `s06`·`s07`·`s07c`·새 `s08_batch_check.sql`(`s08_catalog_ok=true`)이 통과했고 anon 실행 권한을 준 음성 리허설은 `false`였다. 최종 `npm.cmd run check`: **종료 코드 0**, 타입·린트, 앱 **25 suites/123 tests**, 하네스 **4**, DB **30**(가구 10+장소 5+물건 6+사진 5+일괄 4), `reports/check.json` 다섯 단계 `passed`, `checkedAt=2026-12-11T03:13:13.306Z`(**12:13 KST**). `npm.cmd run export:all`: **종료 코드 0**, Web(997 modules)·Android(1778)·iOS Hermes(1783) 번들 생성.
- 미검증·남은 일: 실제 Supabase에 S07·S07-C·S08 마이그레이션 **미적용**이다. 실제 JWT 두 가구 격리, 별도 세션 동시 일괄 저장, 실기기 여러 줄 입력·키보드, 웹 시각 확인은 하지 않았다.
- 변경 파일: `supabase/migrations/20261211000400_item_batches.sql`, `supabase/verification/s08_batch_check.sql`, `scripts/batch-db.test.mjs`, `package.json`(test:db), `src/features/items/{items.ts,BoxBatchForm.tsx,ItemFormScreens.tsx,ItemList.tsx,ItemsScreen.tsx,LocationItems.tsx}`, `src/features/items/__tests__/{items.test.ts,BoxBatch.test.tsx,item-routes.test.tsx}`, `src/features/locations/{LocationBrowser,LocationForm}.tsx`, `app/items/batch.tsx`, `app/locations/[id].tsx`, `docs/{ITEM_DB,DECISIONS,DEVELOPMENT_HARNESS}.md`, `README.md`, 이 상태 파일. 새 패키지, 원본 자료·서버·계정 변경, 푸시·외부 배포는 없다. 커밋은 S08 완료 시점에 `develop`에 한다.
- 다음 읽을 파일: 이 문서 상단의 다음 읽을 파일 2번.

## S09-A 할 일 데이터·명령 로컬 구현 (2026-12-11)

- 진행 판단: AGENTS.md 자동 진행 규칙에 따라 S08 커밋(`64d3de8`, `develop`, 푸시 없음) 후 이어서 진행했다. S09는 A(DB/API)·B(화면)로 나눴다. 서버 적용은 하지 않았다.
- DB(`20261211000500_tasks.sql`): 원본 `tasks`와 회차 `task_occurrences`를 나누고(P-07), 상태·기한·담당자는 회차에 둔다. 담당자 `task_assignees`는 같은 가구 구성원만 복합 FK로 받고, 이력 `task_events`가 등록·수정(바뀐 필드·추가/제외 담당자)·시작·완료·완료 취소·삭제·담당 해제를 남긴다. 명령 `create_task`·`update_task`(버전 확인)·`change_task_status`(START·COMPLETE·REOPEN, 현재 상태로 판단해 중복 완료 `ALREADY_DONE`)·`delete_task`(논리 삭제)와 조회 `list_tasks`(내/공동/전체·오늘/7일/전체·상태·기한 지남·담당자·검색, 기한 순 커서)·`get_task`·`list_task_events`. 기한 지남은 저장하지 않고 가구 시간대로 계산한다. 공개 범위는 `zipmori_private.task_visible` 한 곳에서 정하고 조회 정책과 모든 쓰기 잠금이 이를 거친다(S13 준비). 구성원 제거 트리거는 미완료 회차의 담당만 해제하고 이력을 남긴다. [할 일 계약](docs/TASK_DB.md)
- 앱: `src/features/tasks/tasks.ts`(목록·필터 상수와 한국어 표시, 입력 기본값(오늘·작성자)·검증, 기한 표시, 오류 문구, RPC 래퍼), 공통 날짜 `src/shared/dates.ts`(가구 오늘, 날짜 더하기, 날짜·시각 검사; `items.ts`가 같은 검사를 재사용).
- 범위·가정(DECISIONS S09): 공동 할 일=담당자 2명 이상, 오늘·7일 보기는 기한 지난 미완료 포함, 활성 구성원 누구나 상태 변경(P-02), 탈퇴자는 미완료 담당에서만 자동 해제·자동 재배정 없음, 알림 값은 저장만(S16).
- 검증: DB `task-db` **7 tests**(TC-011 담당자 2명·재시도·다른 입력 거절과 담당자 0명/NULL/다른 가구/없는 사람/제거된 구성원/21명·필드 경계 거절, 가구 격리·다른 가구 물건·anon·직접 쓰기 거절, 시작→완료→완료 취소와 중복 완료·오래된 버전 수정/삭제 거절·이력, 목록 보기·기간·상태·기한 지남(시각 포함)·검색·커서, 구성원 제거 시 미완료만 해제, 공개 범위 함수 하나로 조회·명령이 함께 숨는지, 영수증 실패 롤백). 변이 7가지(중복 완료 허용, 제거된 구성원 배정, 기한 시각 무시, 완료 회차 담당 해제, 버전 무시 수정, 공개 범위 함수 무시, 잠금의 공개 범위 무시)를 넣으면 모두 실패했고 원문 해시 복원을 확인했다. 앱 `tasks.test.ts` **6 tests**. PGlite 리허설에서 `s06`·`s07`·`s07c`·`s08`·새 `s09_task_check.sql`(`s09_catalog_ok=true`, 함수 14/14·테이블 4/4·제약·트리거·이력 MD5 `015c58ba5d7dc9dce6114b05a5c28328`·30926바이트)이 통과했고, 직접 INSERT 권한·조회 함수 실행 권한 회수를 넣은 음성 리허설은 `false`(함수 13/14·테이블 3/4)였다. 최종 `npm.cmd run check`: **종료 코드 0**, 타입·린트, 앱 **26 suites/129 tests**, 하네스 **4**, DB **37**(가구 10+장소 5+물건 6+사진 5+일괄 4+할 일 7), `reports/check.json` 다섯 단계 `passed`, `checkedAt=2026-12-11T03:43:25.839Z`(**12:43 KST**). 화면이 없어 이번 단계에서는 플랫폼 번들(export)을 다시 만들지 않았다.
- 미검증·남은 일: 화면(S09-B), 실제 Supabase 적용, 실제 JWT 두 가구 격리, 별도 세션 동시 완료 경쟁, 실제 서버 시계 기준 기한 지남. 부모 S09는 미완료다.
- 변경 파일: `supabase/migrations/20261211000500_tasks.sql`, `supabase/verification/s09_task_check.sql`, `scripts/task-db.test.mjs`, `package.json`(test:db), `src/shared/dates.ts`, `src/features/items/items.ts`(날짜 검사 공통화), `src/features/tasks/{tasks.ts,__tests__/tasks.test.ts}`, `docs/{TASK_DB,DECISIONS,DEVELOPMENT_HARNESS}.md`, `README.md`, 이 상태 파일. 새 패키지, 원본 자료·서버·계정 변경, 푸시·외부 배포는 없다. 커밋은 S09-A 완료 시점에 `develop`에 한다.
- 다음 읽을 파일: 이 문서 상단의 다음 읽을 파일 2번.

## S09-B 할 일 화면 로컬 구현 (2026-12-11)

- 진행 판단: S09-A 커밋(`9de47d0`, `develop`, 푸시 없음) 후 이어서 진행했다. 서버 적용은 하지 않았다.
- 화면: TSK-001 `TaskList`(할 일 탭, 목록 구분·기간·상태·담당자 필터·검색·요약·초기화·더 보기, 행의 기한·상태·기한 지남·담당 요약·높은 우선순위, 완료 전 할 일의 `바로 완료`), TSK-002 `TaskForm`(이름, 담당자 여러 명(나 먼저), 기한(기본 오늘)·시간, 우선순위, 관련 물건 선택·해제, 설명, 알림, 작성 취소 확인, 같은 입력 재시도 시 같은 요청 UUID, 탈퇴 담당자 표시·해제, 수정 충돌 후 다시 불러오기), TSK-003 `TaskDetail`(상태·기한·우선순위·담당·시작/완료 기록, 상태별 시작·완료·완료 취소(누른 버튼만 진행 표시), 담당 변경, 수정, 관련 물건 열기, 이력, 삭제 확인, 다른 곳의 완료·삭제 처리). 로더 `TaskFormScreens`(물건 미리 연결, 사라진 물건이면 물건 없이 계속), 훅 `useTasks.ts`.
- 공통: 구성원 표시 `src/features/household/members.ts`(`나`/`구성원 id8`, 물건 상세 마지막 확인자와 공유)·`useMembers.ts`, 여러 개 선택 `MultiChoiceGroup`(체크박스 역할·체크 표시)과 `Button.accessibilityLabel`(`src/shared/ui/components.tsx`), 가구 시각 표시 `householdMoment`(`src/shared/dates.ts`), 행 요약·이력 문구(`tasks.ts`).
- 경로: `app/(tabs)/tasks.tsx`(빈 화면 대체), `app/tasks/{[id],new,edit}.tsx`, 물건 상세 `이 물건 관련 할 일 추가`(`/tasks/new?item=`).
- DB: 삭제된 물건 링크 테스트 1건 추가(물건 RLS가 이름을 숨기고 연결 없이 수정·완료 가능). 마이그레이션은 바뀌지 않았다(MD5 `015c58ba5d7dc9dce6114b05a5c28328` 유지). 명시적 삭제 필터를 넣는 변경은 RLS와 같은 동작이라 되돌렸다.
- 검증: DB `task-db` **8 tests**(S09-A 7 + 삭제된 물건 링크 1). 앱은 `tasks.test.ts` **7**(행 요약·이력 문구·가구 시각 추가), `TaskScreens.test.tsx` **10**, `task-routes.test.tsx` **3**을 실행했다. 화면 변이 확인: 탈퇴 담당자 표시를 없애면 해당 테스트가, 상태 버튼이 모두 진행 표시를 하게 되돌리면 상세 테스트가 실패했다. 최종 `npm.cmd run check`: **종료 코드 0**, 타입·린트, 앱 **28 suites/143 tests**, 하네스 **4**, DB **38**(가구 10+장소 5+물건 6+사진 5+일괄 4+할 일 8), `reports/check.json` 다섯 단계 `passed`, `checkedAt=2026-12-11T04:03:51.199Z`(**13:03 KST**). `npm.cmd run export:all`: **종료 코드 0**, Web(1010 modules)·iOS Hermes(1794)·Android(1729) 번들 생성. Android 모듈 수는 S08(1778)보다 적게 보고됐지만 두 네이티브 번들 모두 새 할 일 화면 문구(`담당 변경`·`바로 완료`·`이 물건 관련 할 일 추가`)를 포함함을 확인했다.
- 미검증·남은 일: 실제 Supabase에 S07~S09 마이그레이션 **미적용**. 실제 JWT 두 가구 격리, 두 기기·별도 세션 동시 완료, 실기기 입력·화면 확인, 웹 시각 확인은 하지 않았다. 부모 S09는 미완료다.
- 변경 파일: `src/features/tasks/{TaskList,TaskForm,TaskDetail,TaskFormScreens,TasksScreen}.tsx`·`useTasks.ts`·`tasks.ts`·`__tests__/{tasks.test.ts,TaskScreens.test.tsx,task-routes.test.tsx}`, `src/features/household/{members,useMembers}.ts`, `src/features/items/ItemDetail.tsx`, `src/shared/{dates.ts,ui/components.tsx}`, `app/(tabs)/tasks.tsx`, `app/tasks/{[id],new,edit}.tsx`, `app/items/[id].tsx`, `scripts/task-db.test.mjs`, `docs/{TASK_DB,DECISIONS,DEVELOPMENT_HARNESS}.md`, `README.md`, 이 상태 파일. 새 패키지, 원본 자료·서버·계정 변경, 푸시·외부 배포는 없다. 커밋은 S09-B 완료 시점에 `develop`에 한다.
- 다음 읽을 파일: 이 문서 상단의 다음 읽을 파일 2번.

## S10 세부 단계·진행률 로컬 구현 (2026-12-11)

- 진행 판단: S09-B 커밋(`9c17f11`, `develop`, 푸시 없음) 후 AGENTS.md 자동 진행 규칙에 따라 이어서 진행했다. 서버 적용은 하지 않았다.
- DB(`20261211000600_task_steps.sql`, MD5 `993895cb3dd37a489473572e378333ab`, 31740바이트): 회차에 속한 `task_steps`(이름·설명·담당(NULL=상위 담당과 같음)·순서·완료 기록·버전·논리 삭제, 최대 50개), 명령 `add_task_step`·`update_task_step`(단계 버전, 완료 단계 수정 거절)·`change_task_step`(현재 상태로 판단, 예정인 상위는 첫 단계 완료 때 진행 중)·`delete_task_step`(순서 재정렬)·`reorder_task_steps`(전체 id 목록, 집합이 다르면 `STEPS_CHANGED`)와 조회 `list_task_steps`. `change_task_status`는 미완료 단계가 있으면 `STEPS_REMAINING`으로 완료를 거절하고, 상위가 완료면 단계 변경은 `PARENT_DONE`이다. `list_tasks`·`get_task`는 단계 수·완료 단계 수를 더해 다시 만들고 권한을 다시 줬다. 구성원 제거 트리거는 미완료 단계 담당도 비운다. 이력 종류 6개 추가. S09 마이그레이션은 바뀌지 않았다(MD5 `015c58ba5d7dc9dce6114b05a5c28328`). [할 일 계약](docs/TASK_DB.md)
- 앱: `tasks.ts`(단계 타입·검증·진행률 `progressText`·`stepsRemaining`·`moveStep`·단계 이력 문구·오류 문구·RPC 래퍼), `useTaskSteps`, TSK-004 `TaskSteps.tsx`(진행률·상태, 단계별 완료/완료 취소·위로/아래로·수정(미완료만)·삭제(진행률 영향 확인), 추가 폼(기본 상위 담당, 추가 후 비움), 전 단계 완료 시 `할 일 완료` 확인 카드, 완료된 할 일 잠금 안내, 충돌 후 재조회), 경로 `app/tasks/steps.tsx`(`?id=` 회차). TSK-003은 진행률 줄·남은 단계 안내·완료 버튼 비활성·`세부 단계` 버튼, TSK-001 목록은 단계가 있는 할 일의 `바로 완료`를 숨기고 `단계 d/t`를 보여 준다.
- 범위·가정(DECISIONS S10): 자동 완료 없음(P-03), 첫 단계 완료의 자동 시작(임시 가정), 완료된 상위의 단계 잠금, 완료 단계는 완료 취소 후 수정, 위로/아래로 버튼 순서 변경(끌어서 놓기 보류), 단계 변경은 회차 버전을 올리지 않음.
- 검증: DB `step-db` **4 tests**(TC-012 진행률 N/A·완료 차단·자동 시작·명시적 완료·`PARENT_DONE` 잠금·완료 취소, 순서·재정렬·충돌·50/51개·목록 단계 수, 담당 기본값·다른 가구/제거된 구성원 거절·구성원 제거 시 미완료만 해제·가구 격리·anon, 영수증 롤백·공개 범위 함수). DB 변이 **13가지**를 넣으면 모두 실패했고 원문 해시 복원을 확인했다. PGlite 리허설에서 `s06`~`s09`와 새 `s10_step_check.sql`(`s10_catalog_ok=true`, 함수 16/16)이 통과했고, 음성 리허설 2종(직접 INSERT 권한+조회 함수 권한 회수 → 함수 15/16·테이블 false, S09 `change_task_status` 본문 복원 → 바뀐 함수 표지 false)은 `false`였다. 앱은 `tasks.test.ts` **10**(+3), `TaskSteps.test.tsx` **5**(새), `TaskScreens.test.tsx` **12**(+2), `task-routes.test.tsx` **4**(+1: 상세→세부 단계→추가→돌아온 상세의 진행률·완료 비활성). 화면 변이 **10가지**(상세 완료 열림, 단계 있는 바로 완료, 상위 자동 완료, 완료 단계 수정, 잠금 무시, 반대 방향 이동, 고정 버전 삭제, 영향 계산, 충돌 후 재조회 없음, 50개 제한 무시)도 모두 실패했다(처음 살아남은 고정 버전 삭제는 테스트 단계 버전을 2로 바꿔 잡았다). 첫 전체 `check`는 새 DB 테스트의 미사용 변수 경고로 린트만 실패(종료 코드 1)했고, 제거 후 최종 `npm.cmd run check`: **종료 코드 0**, 타입·린트, 앱 **29 suites/154 tests**, 하네스 **4**, DB **42**(가구 10+장소 5+물건 6+사진 5+일괄 4+할 일 8+단계 4), `reports/check.json` 다섯 단계 `passed`, `checkedAt=2026-12-11T04:28:07.012Z`(**13:28 KST**). `npm.cmd run export:all`: **종료 코드 0**, Web(1012 modules)·Android(1790)·iOS Hermes(1634) 번들 생성. iOS 모듈 수는 S09-B(1794)보다 적게 보고됐지만 두 네이티브 번들과 웹 `steps` 청크 모두 새 문구(`할 일 완료`·`세부 단계`·`남은 단계`·`단계 추가`)를 포함함을 확인했다. 비밀값 검사(변경분) 결과 없음.
- 미검증·남은 일: 실제 Supabase에 S07~S10 마이그레이션 **미적용**(순서 000200→000300→000400→000500→000600, 건마다 사용자 승인). 실제 JWT 두 가구 격리, 두 기기·별도 세션의 동시 단계 완료·순서 변경, 실기기 입력·화면, 웹 시각 확인은 하지 않았다. 부모 S10은 미완료다.
- 변경 파일: `supabase/migrations/20261211000600_task_steps.sql`, `supabase/verification/s10_step_check.sql`, `scripts/step-db.test.mjs`, `package.json`(test:db), `src/features/tasks/{tasks.ts,useTasks.ts,TaskSteps.tsx,TaskDetail.tsx,TaskList.tsx}`, `src/features/tasks/__tests__/{tasks.test.ts,TaskSteps.test.tsx,TaskScreens.test.tsx,task-routes.test.tsx}`, `app/tasks/{steps,[id]}.tsx`, `docs/{TASK_DB,DECISIONS,DEVELOPMENT_HARNESS}.md`, `README.md`, 이 상태 파일. 새 패키지, 원본 자료·서버·계정 변경, 푸시·외부 배포는 없다. 커밋은 S10 완료 시점에 `develop`에 한다.
- 다음 읽을 파일: 이 문서 상단의 다음 읽을 파일 2번(S11).

## S11-A 반복 규칙·회차 생성 데이터/명령 로컬 구현 (2026-12-11)

- 진행 판단: S10 커밋(`f9871d8`, `develop`, 푸시 없음) 후 AGENTS.md 자동 진행 규칙에 따라 이어서 진행했다. S11은 A(데이터·명령·생성)와 B(TSK-005 화면·연결)로 나눴다. 서버 적용은 하지 않았다.
- DB(`20261211000700_task_repeat.sql`, MD5 `4d568159971fd8bd18e222bf3274cfe8`, 32491바이트): 규칙 버전 `task_rules`(빈도·간격·요일·월 일자·시작/종료일·끝난 날짜·고정 담당/시각·단계 템플릿·미리 알림·생성 완료 날짜, 활성 버전 1개), 회차의 `rule_id`·`scheduled_date`와 (규칙, 날짜) 유일 슬롯(삭제 포함), 날짜 함수 `rule_dates`(미리보기·생성 공용), 생성 `fill_task_rule`·`fill_household_rules`(규칙 잠금·슬롯 충돌 무시·활성 구성원만·단계 복사), 명령 `set_task_repeat`(이 회차부터 적용/중지, 손대지 않은 이후 회차만 교체, 완료·변경 회차 유지)·`preview_task_repeat`·`fill_task_occurrences`, `delete_task` 교체(반복 회차는 그 회차만), 규칙 담당 해제 트리거, `list_tasks`(`repeating`, 전체 기간의 반복 표시 제한)·`get_task`(`repeat`) 재생성·재권한. 이력 `REPEAT_SET`·`REPEAT_STOPPED`. S09·S10 마이그레이션은 바뀌지 않았다. [할 일 계약](docs/TASK_DB.md)
- 앱: `src/features/tasks/repeat.ts`(규칙 타입, 회차 날짜 기준 기본값, 입력 검증, 규칙 문장, 저장·중지·미리보기·보충 래퍼), `tasks.ts`(목록 `repeating`·상세 `repeat` 타입, 행의 `반복` 표시, 반복 이력·오류 문구). 화면 연결은 S11-B다.
- 범위·가정(DECISIONS S11): 회차에서 저장하고 그 회차부터 적용, 미래 변경은 버전 전환(손대지 않은 회차만 교체), 중지는 그 회차 다음부터, 이름 등 원본 필드는 반복 전체에 반영, 처음 90일 생성·소급 없음·누락 보충, 전체 기간 목록의 반복 표시 제한.
- 검증: DB `repeat-db` **5 tests**(TC-013 주 반복·미리보기=생성·재시도·보충·누락 구간·슬롯 중복 거절·1년 상한, 월말·윤년·간격·요일·종료일·소급 없음·간격 위상과 입력 거절, 미래 변경·중지·회차 삭제와 완료 이력 보존, 목록 표시 제한·단계 템플릿·구성원 제거, 입력·버전·권한·anon·직접 쓰기·영수증 롤백·공개 범위 함수). 변이 **24가지** 중 **22가지**가 실패했다. 처음 살아남은 4가지 중 2가지는 테스트를 보강해 잡았다(나중 보충의 간격 위상, 끝난 버전의 직접 보충). 1가지는 실제 결함이었다: 완료 회차에 남은 탈퇴자가 규칙 담당으로 복사될 수 있었다. 저장 시 활성 구성원만 받도록 고치고 테스트를 더했다. 남은 2가지(손대지 않은 회차의 상태 조건, 생성 시 구성원 재확인)는 다른 조건과 같은 동작이라 방어 코드로 남겼다. 원문 해시 복원을 확인했다. PGlite 리허설에서 `s06`~`s10`과 새 `s11_repeat_check.sql`(`s11_catalog_ok=true`, 함수 12/12)이 모두 통과했다. 음성 리허설 2종은 모두 `false`였다(직접 INSERT 권한+미리보기 실행 권한 회수 → 함수 11/12·테이블 false, 규칙 담당 해제 트리거 삭제 → 바뀐 동작 표지 false). 앱은 `repeat.test.ts` **5 tests**(새)이고 기존 할 일 테스트 고정값에 반복 필드를 더했다. 최종 `npm.cmd run check`: **종료 코드 0**, 타입·린트, 앱 **30 suites/159 tests**, 하네스 **4**, DB **47**(가구 10+장소 5+물건 6+사진 5+일괄 4+할 일 8+단계 4+반복 5), `reports/check.json` 다섯 단계 `passed`, `checkedAt=2026-12-11T04:55:34.533Z`(**13:55 KST**). 새 화면이 없어 플랫폼 번들(export)은 S11-B에서 확인한다.
- 미검증·남은 일: TSK-005 화면과 등록·상세·목록 연결(S11-B), 실제 Supabase 적용(000200→…→000700, 건마다 승인), 실제 서버 시계 기준 생성 범위, 별도 세션 동시 보충, S16 worker 연결. 부모 S11은 미완료다.
- 변경 파일: `supabase/migrations/20261211000700_task_repeat.sql`, `supabase/verification/s11_repeat_check.sql`, `scripts/repeat-db.test.mjs`, `package.json`(test:db), `src/features/tasks/{repeat.ts,tasks.ts}`, `src/features/tasks/__tests__/{repeat.test.ts,tasks.test.ts,TaskScreens.test.tsx,TaskSteps.test.tsx,task-routes.test.tsx}`, `docs/{TASK_DB,DECISIONS,DEVELOPMENT_HARNESS}.md`, `README.md`, 이 상태 파일. 새 패키지, 원본 자료·서버·계정 변경, 푸시·외부 배포는 없다. 커밋은 S11-A 완료 시점에 `develop`에 한다.
- 다음 읽을 파일: 이 문서 상단의 다음 읽을 파일 2번(S11-B).

## S11-B 반복 설정 화면 로컬 구현 (2026-12-11)

- 진행 판단: S11-A 커밋(`611f771`, `develop`, 푸시 없음) 후 AGENTS.md 자동 진행 규칙에 따라 이어서 진행했다. 서버 적용은 하지 않았다.
- 화면: `src/features/tasks/TaskRepeat.tsx`(TSK-005, 시작일=이 회차 예정일 또는 기한, 기한 없음 안내, 유형별 필드, 29~31일 말일 안내, 고정 배정 표시, 미리 알림 0~30, 규칙 문장, `예정일 보기` 5회와 규칙 밖 시작·지난 날짜 안내, 변경·중지 범위 안내, 저장 버전·같은 요청 재시도, 충돌 시 최신 내용으로 재시작), 경로 `app/tasks/repeat.tsx`(`from=new`이면 떠날 때 새 할 일 상세). `TaskDetail.tsx`(`반복:` 줄, `반복 설정`, 반복 회차 삭제 문구, 담당 변경·삭제 카드의 key 중복 경고 수정), `TaskForm.tsx`·`TaskFormScreens.tsx`·`app/tasks/new.tsx`(`저장 후 반복 설정`·`repeat=1` 시작 선택, 기한 필수, 저장 후 TSK-005), `TaskList.tsx`·`TasksScreen.tsx`(`반복 할 일 추가`), `useTasks.ts`(첫 쪽 전 `fill_task_occurrences`, 실패해도 목록), `app/tasks/[id].tsx`.
- 범위·가정(DECISIONS S11-B): 저장된 회차에서 TSK-005를 연다(`TaskTemplateId?`는 회차 id로 대신), 저장 후 호출 화면 복귀, 미리보기와 실제 생성 차이 안내, 앱의 목록 전 보충은 S16 worker 전까지의 경로.
- 검증: 새 `TaskRepeat.test.tsx` **9 tests**, `TaskScreens.test.tsx` +6(목록 보충 순서·다음 쪽 미호출·실패 시 목록, 상세 반복 줄·버튼·삭제 문구, 중지/단일 표시, 등록 후 반복·기한 필수, 수정 범위 안내, 목록 `반복 할 일 추가`), `task-routes.test.tsx` +3(상세→반복 설정→저장→상세, 등록→`/tasks/repeat?from=new`→취소→새 상세, 탭→반복 할 일 추가). 할 일 앱 테스트 **6 suites/54 tests**. 화면 변이 **23가지 모두 실패**(원문 복원 확인). 최종 `npm.cmd run check`: **종료 코드 0**, 타입·린트, 앱 **31 suites/177 tests**, 하네스 **4**, DB **47**, `reports/check.json` 다섯 단계 `passed`, `checkedAt=2026-12-11T05:22:23.629Z`(**14:22 KST**). `npm.cmd run export:all`: **종료 코드 0**(Web 1015·iOS 1801·Android 1793 modules). 웹 `repeat`·`tasks`·공통 청크와 iOS·Android Hermes 번들에서 새 문구(`예정일 보기`·`반복 할 일 추가`·`저장 후 반복 설정`)를 확인했다. 변경 파일 비밀값 패턴 검사 발견 없음.
- 미검증·남은 일: 실제 Supabase 적용(000200→…→000700, 건마다 승인), 실제 서버 시계 기준 생성 범위, 별도 세션 동시 보충, 실기기 화면 확인, S16 worker 연결. TC-013 로컬 목표는 달성했고 부모 S11은 위 검증 전까지 미완료다.
- 변경 파일: `src/features/tasks/{TaskRepeat.tsx,TaskDetail.tsx,TaskForm.tsx,TaskFormScreens.tsx,TaskList.tsx,TasksScreen.tsx,useTasks.ts}`, `src/features/tasks/__tests__/{TaskRepeat.test.tsx,TaskScreens.test.tsx,task-routes.test.tsx}`, `app/tasks/{repeat.tsx,new.tsx,[id].tsx}`, `docs/{TASK_DB,DECISIONS,DEVELOPMENT_HARNESS}.md`, `README.md`, 이 상태 파일. 새 패키지·마이그레이션, 원본 자료·서버·계정 변경, 푸시·외부 배포는 없다. 커밋은 S11-B 완료 시점에 `develop`에 한다.
- 다음 읽을 파일: 이 문서 상단의 다음 읽을 파일 2번(S12).

## S12-A/B 소모품 교체 관리 로컬 구현 (2026-12-11)

- 진행 판단: S11-B 커밋(`36b435e`, `develop`, 푸시 없음) 후 AGENTS.md 자동 진행 규칙에 따라 이어서 진행했다. S12는 A(데이터·교체 명령·예약)와 B(CNS-001~003 화면·물건 연결)로 나눴고, 한 커밋으로 남긴다. 서버 적용은 하지 않았다.
- DB(`20261211000800_consumables.sql`, MD5 `0e9ebbd29bd6d991894e0a478448b2ae`, 36840바이트): `consumables`(물건·이름·최근/다음 교체일·주기 1~999 일/주/개월·담당·알림 시점 0~30일 최대 5개·규격·구매 링크·메모·회차·예약 버전·논리 삭제), `consumable_replacements`((소모품, 회차) 유일), 비공개 예약 `zipmori_private.reminders`(예약 버전·09:00 가구 시간대·PENDING/PROCESSED/CANCELLED). 명령 `create/update/replace/delete_consumable`(영수증·재시도·버전/회차 확인, 교체 시 이력+날짜+회차+예약 교체를 한 트랜잭션), 조회 `list_consumables`(상태·검색·물건 범위·커서·임박 수·`reminder_to`)·`get_consumable`·`list_consumable_replacements`, worker 전용 `claim_due_reminders`(SKIP LOCKED·한 번만), 받는 사람 함수 `consumable_reminder_to`(P-04), `delete_item` 교체(`ITEM_HAS_CONSUMABLES`), 구성원 제거 시 담당 해제 트리거. 점검 SQL `supabase/verification/s12_consumable_check.sql`. [소모품 계약](docs/CONSUMABLE_DB.md)
- 화면: `src/features/consumables/{consumables.ts,useConsumables.ts,ConsumableList.tsx,ConsumableForm.tsx,ConsumableFormScreens.tsx,ConsumableDetail.tsx,ItemConsumables.tsx}`, 경로 `app/consumables/{index,new,edit,[id]}.tsx`. 물건 쪽은 `ItemList`(`소모품 교체 관리`)·`ItemsScreen`, `ItemForm`(`onAddConsumable`·`onCreated`)·`ItemFormScreens`·`app/items/new.tsx`, `ItemDetail`(`renderConsumables`)·`app/items/[id].tsx`, `items.ts`(`ITEM_HAS_CONSUMABLES` 문구). 공통 `src/shared/dates.ts`에 `addMonths`·`formatDay`를 더하고 `tasks.ts`의 `formatDue`가 `formatDay`를 쓰게 했다.
- 범위·가정(DECISIONS S12·S12-B): 다음 교체일=실제 교체일+주기(직접 정한 날짜는 다음 교체 때 다시 계산), 회차로 중복 완료 차단, 예약 테이블=아웃박스, D-07 기본 알림, **P-04 받는 사람**(담당자→등록한 사람→없음·재지정 필요, 전체 발송 없음), 소모품 있는 물건 삭제 거절, 구매 링크는 http/https, 할 일 연결은 TSK-002 물건 연결이며 할 일 완료가 교체를 기록하지 않음(D-09), 실제 발송은 S16.
- 바로잡은 점: S12-A 초안은 담당자가 없을 때 모든 활성 구성원에게 보내도록 했는데, 기존 임시 가정 P-04(담당자→생성자, 전체 발송 금지)와 충돌했다. S12-B 중 발견해 받는 사람 함수·조회 열·화면 문구를 P-04에 맞췄다.
- 검증: DB `consumable-db` **6 tests**(TC-008 달력 계산·입력, TC-009 교체 트랜잭션·재시도·영수증 롤백, TC-010 중복 완료·직접 중복 삽입, S16 첫 흐름(예약 가져가기·P-04 받는 사람·조기 교체 후 옛 예약 무효·수정 재예약·구성원 제거·받는 사람 없음·삭제), 목록·상세·이력·물건 범위·물건 삭제 거절, 권한·anon·직접 쓰기·RLS). DB 변이: 처음 34가지 중 31가지 실패, 살아남은 3가지는 테스트 보강으로 잡음. P-04 함수 변이 7가지 중 6가지 실패, 남은 1가지(쓰이지 않는 `coalesce`)는 코드에서 지움. 최종 마이그레이션에 기존 32가지 재실행 모두 실패. 원문 해시 복원 확인. PGlite 리허설에서 `s06`~`s11`과 새 `s12_consumable_check.sql`(`s12_catalog_ok=true`, 함수 18/18)이 모두 통과했고 음성 3종(직접 INSERT·worker 함수 권한, 제거 트리거 삭제, worker 권한 회수·예약 테이블 노출·받는 사람 함수 권한 회수)은 모두 `false`였다. 앱은 `consumables.test.ts` **7**, `ConsumableScreens.test.tsx` **7**, `consumable-routes.test.tsx` **5**, `ItemScreens.test.tsx` +1(물건 저장 후 소모품 등록·`onCreated`), 물건·할 일 경로 테스트에 소모품 목록 대역 추가. 화면 변이 33가지 중 30가지 실패, 남은 3가지 중 2가지는 의미 없는 카드 key라 지웠고 1가지(https 경고 없음)는 테스트를 더해 잡음, P-04 표시 변이 5가지(https 포함) 모두 실패. 최종 `npm.cmd run check`: **종료 코드 0**, 타입·린트, 앱 **34 suites/197 tests**, 하네스 **4**, DB **53**(가구 10+장소 5+물건 6+사진 5+일괄 4+할 일 8+단계 4+반복 5+소모품 6), `reports/check.json` 단계 `passed`, `checkedAt=2026-12-11T06:20:43.563Z`(**15:20 KST**). `npm.cmd run export:all`: **종료 코드 0**(Web 1026·Android 1807·iOS 1812 modules). 웹 청크와 iOS·Android Hermes 번들에서 새 문구(`소모품 교체 관리`·`담당 재지정 필요`·`교체 할 일 만들기`·`이 물건의 소모품 등록`)를 확인했다. 변경 파일 비밀값 패턴 검사 발견 없음.
- 미검증·남은 일: 실제 Supabase 적용(000200→…→000800, 건마다 승인)과 `s12_consumable_check.sql` 확인, 실제 JWT·PostgREST 경로, 서버 시계 기준 상태·예약 시각, 별도 세션 두 개의 같은 회차 동시 완료, S16 worker의 실제 발송·알림함, 실기기 화면. 부모 S12는 미완료다.
- 변경 파일: `supabase/migrations/20261211000800_consumables.sql`, `supabase/verification/s12_consumable_check.sql`, `scripts/consumable-db.test.mjs`, `package.json`(test:db), `src/features/consumables/*`(위 화면·API·`__tests__/{consumables.test.ts,ConsumableScreens.test.tsx,consumable-routes.test.tsx}`), `src/features/items/{items.ts,ItemList.tsx,ItemsScreen.tsx,ItemForm.tsx,ItemFormScreens.tsx,ItemDetail.tsx}`, `src/features/items/__tests__/{ItemScreens.test.tsx,item-routes.test.tsx}`, `src/features/tasks/tasks.ts`, `src/features/tasks/__tests__/task-routes.test.tsx`, `src/shared/dates.ts`, `app/consumables/{index,new,edit,[id]}.tsx`, `app/items/{new,[id]}.tsx`, `docs/{CONSUMABLE_DB,DECISIONS,DEVELOPMENT_HARNESS}.md`, `README.md`, 이 상태 파일. 새 패키지, 원본 자료·서버·계정 변경, 푸시·외부 배포는 없다. 커밋은 S12 완료 시점에 `develop`에 한다.
- 다음 읽을 파일: 이 문서 상단의 다음 읽을 파일 2번(S13).

## S13-A/B 만료일과 공개 범위 로컬 구현 (2026-12-11)

- 진행 판단: S12 커밋(`1c6d6ef`, `develop`, 푸시 없음) 후 AGENTS.md 자동 진행 규칙에 따라 이어서 진행했다. S13은 A(데이터·공개 범위·갱신·준비 할 일 연결·알림 예약)와 B(EXP-001~003 화면·할 일 등록 연결·일정 탭 진입)로 나눴고, 한 커밋으로 남긴다. 서버 적용은 하지 않았다.
- DB(`20261211000900_deadlines.sql`, MD5 `985d574e54ec26145bef8101cc78ec36`, 46129바이트, LF): `deadlines`(카테고리 보험/자동차/계약/문서/기타·이름·만료일·대상 구성원·갱신 담당·반복 1~999 개월/년·알림 0~30일 최대 5개·메모·공개 범위 `HOUSEHOLD`/`PRIVATE`/`SELECTED`·등록자·회차·예약 버전·논리 삭제), `deadline_members`(선택 구성원, 최대 20명), `deadline_renewals`((만료일, 회차) 유일·새 날짜가 더 뒤), `tasks.deadline_id`(같은 가구). 판정 함수 `deadline_readable`(권한 없음)·`deadline_visible`, `task_visible` 교체(연결 만료일을 읽을 수 있어야 함). 명령 `create/update/renew/delete_deadline`·`create_deadline_task`(영수증·재시도·버전/회차 확인), 조회 `list_deadlines`(카테고리·상태·대상·이름/메모 검색·기한순/이름순 커서·임박 수·`can_edit`·`reminder_to`)·`get_deadline`(`members`·`can_share`·`allowed_assignees`)·`list_deadline_renewals`·`list_deadline_tasks`. 준비 할 일 담당·단계 담당 트리거, 준비 할 일 반복 거절, 구성원 제거 시 선택 구성원·담당 해제 트리거, 범위를 좁힐 때 담당 해제(`ACCESS_REVOKED` 이력), 예약 `subject_type`에 `DEADLINE` 추가, worker `claim_due_reminders` 재생성(`sensitive`, 민감 항목 이름 미전달, 받는 사람 `deadline_reminder_to`). 점검 SQL `supabase/verification/s13_deadline_check.sql`. [만료일 계약](docs/DEADLINE_DB.md)
- 화면: `src/features/deadlines/{deadlines.ts,useDeadlines.ts,DeadlineList.tsx,DeadlineForm.tsx,DeadlineFormScreens.tsx,DeadlineDetail.tsx}`, 경로 `app/deadlines/{index,new,edit,[id]}.tsx`, 일정 탭 `src/features/calendar/ScheduleScreen.tsx`·`app/(tabs)/calendar.tsx`(`만료일 관리`·`소모품 교체 관리`, 달력은 S14). 준비 할 일은 `TaskForm`(`deadline` 연결: 볼 수 있는 가족만 담당, 물건·반복 숨김, `createDeadlineTask`)·`TaskFormScreens`(`NewPrepTask`, 다시 읽는 동안 입력 유지)·`app/tasks/new.tsx`(`deadline` 인자)·`tasks.ts`(이력 문장·오류 문구). 공통 `src/shared/reminders.ts`(알림 문장)·`dates.ts`(`dDay`)로 소모품과 함께 쓴다.
- 범위·가정(DECISIONS S13·S13-B): D-07 상태(지남=만료됨, 30일 이내=만료 임박), 지난 날짜도 저장하되 지난 알림 미예약(TC-015), 갱신은 새 날짜를 직접 입력하고 반복 주기는 제안만(D-09), 회차로 중복 갱신 차단(TC-016), P-05·D-10·D-11, 알림 받는 사람은 읽을 수 있는 담당자→등록한 사람→없음(P-04 확장), 민감 항목 알림은 일반 문구, 실제 발송은 S16.
- 바로잡은 점: 화면 변이 검사에서 준비 할 일 저장이 `ASSIGNEE_NOT_ALLOWED`로 거절되면 가족 목록만 다시 읽어 담당 후보(만료일의 `allowed_assignees`)가 바뀌지 않는 결함을 찾았다. 입력을 유지한 채 만료일을 다시 읽고, 볼 수 없게 된 담당자를 `(이 만료일을 볼 수 없음)`으로 표시해 빼기 전에는 저장하지 않게 고쳤다. 버전 확인이 먼저라 화면 흐름에서 나올 수 없는 `NOT_OWNER` 충돌 처리는 지웠다. DB 쪽에서는 목록 `can_edit` 검사 누락과, 포함 커서 변이에서 끝나지 않던 테스트 페이지 반복을 보강했다.
- 검증: DB `deadline-db` **6 tests**(TC-015 지난 날짜·상태 경계·기본값·09:00 예약·입력 거절, TC-016 갱신 트랜잭션·재시도·`ALREADY_RENEWED`·`DEADLINE_CHANGED`·`NOT_AFTER_CURRENT`·이력·재예약·삭제, P-05/D-11 관리자 포함 비공개·선택 구성원 읽기 전용·공개 범위는 등록자만·외부인·anon·직접 쓰기, D-10/D-11 준비 할 일 범위·담당 제한·반복 거절·범위 축소 담당 해제·삭제 후 비공개 유지, S16 예약 민감 이름·받는 사람·범위 변경·구성원 제거·worker 권한, EXP-001 조회 필터·검색·정렬·커서·임박 수). DB 변이 **68가지 모두 실패**(처음 살아남은 1가지는 테스트 보강, 끝나지 않던 1가지는 반복 상한 후 재실행), 원문 해시 복원 확인. PGlite 리허설에서 `s06`~`s12`와 새 `s13_deadline_check.sql`(`s13_catalog_ok=true`, 함수 24/24)이 모두 통과했고 음성 5종(직접 INSERT·판정 함수 권한, 준비 할 일 담당 트리거 삭제, `task_visible` 되돌림, worker 권한 회수·예약 유형 제약 삭제, 선택 구성원 정책 넓힘)은 모두 `false`였다. 앱은 `deadlines.test.ts` **8**, `DeadlineScreens.test.tsx` **9**, `deadline-routes.test.tsx` **4**, `tasks.test.ts`에 `ACCESS_REVOKED` 이력 문장 추가. 화면 변이 60가지 중 48가지 실패, 살아남은 12가지 중 10가지는 테스트 보강, 1가지는 코드 삭제, 1가지는 위 결함 수정으로 정리했고 새 변이 5가지를 포함한 23가지 재실행이 모두 실패했다. 최종 `npm.cmd run check`: **종료 코드 0**, 타입·린트, 앱 **37 suites/218 tests**, 하네스 **4**, DB **59**(가구 10+장소 5+물건 6+사진 5+일괄 4+할 일 8+단계 4+반복 5+소모품 6+만료일 6), `reports/check.json` 단계 `passed`, `checkedAt=2026-12-11T07:36:12.815Z`(**16:36 KST**). `npm.cmd run export:all`: **종료 코드 0**(Web 1037·Android 1756·iOS 1823 modules). 웹 청크와 iOS·Android Hermes 번들에서 새 문구(`만료일 관리`·`준비 할 일 만들기`·`이 만료일을 볼 수 없음`·`선택한 가족만`)를 확인했다. 변경·새 파일 33개의 비밀값 패턴 검사 발견 없음.
- 미검증·남은 일: 실제 Supabase 적용(000200→…→000900, 건마다 승인)과 `s13_deadline_check.sql` 확인, 실제 JWT·PostgREST 경로에서 관리자를 포함한 다른 구성원에게 민감 항목이 보이지 않는지, 서버 시계 기준 상태·예약 시각, 별도 세션 두 개의 같은 회차 동시 갱신, S16 worker의 일반 문구 발송·알림함, 실기기 화면. 저장소에 줄바꿈 규칙 파일이 없어 새 체크아웃의 마이그레이션이 CRLF가 되면 점검 SQL 해시가 맞지 않으므로, 서버 적용 전에 LF 원문인지 확인한다(S06~S13 공통). 부모 S13은 미완료다.
- 변경 파일: `supabase/migrations/20261211000900_deadlines.sql`, `supabase/verification/s13_deadline_check.sql`, `scripts/deadline-db.test.mjs`, `package.json`(test:db), `src/features/deadlines/*`(위 화면·API·`__tests__/{deadlines.test.ts,DeadlineScreens.test.tsx,deadline-routes.test.tsx}`), `src/features/calendar/ScheduleScreen.tsx`, `app/(tabs)/calendar.tsx`, `app/deadlines/{index,new,edit,[id]}.tsx`, `app/tasks/new.tsx`, `src/features/tasks/{tasks.ts,TaskForm.tsx,TaskFormScreens.tsx}`, `src/features/tasks/__tests__/tasks.test.ts`, `src/features/consumables/consumables.ts`(공통 알림·D-day 함수로 이동), `src/shared/{dates.ts,reminders.ts}`, `docs/{DEADLINE_DB,CONSUMABLE_DB,DECISIONS,DEVELOPMENT_HARNESS}.md`, `README.md`, 이 상태 파일. 새 패키지, 원본 자료·서버·계정 변경, 푸시·외부 배포는 없다. 커밋은 S13 완료 시점에 `develop`에 한다.
- 다음 읽을 파일: 이 문서 상단의 다음 읽을 파일 2번(S14).

## S14-A/B 홈과 통합 캘린더 로컬 구현 (2026-12-11)

- 진행 판단: S13 커밋(`fe03763`, `develop`) 후 자동 진행했다. S14는 A(집계·할 일 카드·캘린더 조회 RPC)와 B(HOM-001·CAL-001 화면·날짜를 채운 등록 연결)로 나눴고 한 커밋으로 남긴다. 사용자 지시로 이 계획부터 커밋 후 원격에 올리고 PR을 연다. 서버 적용은 하지 않았다.
- DB(`20261211001000_home_calendar.sql`, MD5 `0632cbce2b43ecfb0260dabf31b4b688`, 9561바이트, LF): 새 테이블 없음. `consumable_status`(immutable, D-07 7일 창), S13 `deadline_status`의 authenticated 실행 허용, INVOKER 조회 `get_home_summary`(오늘·기한 지난 열린 할 일, 교체 예정, 만료 임박), `list_home_tasks`(MY·SHARED, 할 일마다 가장 이른 열린 회차, 기한순, 1~20개, `total_count`), `list_calendar_events`(할 일 회차·소모품 다음 교체일·만료일, 양 끝 포함 최대 42일, 유형·담당자 필터, 같은 날 시간→만료→교체→할 일→이름 순서, `late`). 입력 오류 `22023`, 비구성원 `42501`, anon 실행 불가. [홈·캘린더 계약](docs/HOME_CALENDAR_DB.md)
- 화면: `src/features/home/{home.ts,useHome.ts,HomeDashboard.tsx,HomeScreen.tsx}`(HOM-001: 수치·추가 버튼·내 할 일/공동 작업·다가오는 일정, 카드별 실패·다시 불러오기, 탭 포커스·앱 복귀 시 다시 읽기), `src/features/calendar/{calendar.ts,CalendarView.tsx,CalendarScreen.tsx}`(CAL-001: 월/주, 이전/오늘/다음, 날짜 칸 유형별 건수와 읽기 라벨, 유형·담당자 필터, 선택일 목록→원본 상세, 선택일로 등록, 만료일·소모품 관리 이동, 1년 뒤 반복 안내), `app/(tabs)/{index,calendar}.tsx`. `ScheduleScreen.tsx`와 이전 홈 테스트는 지웠다. 날짜 채움은 `TaskForm`(`initialDueDate`)·`TaskFormScreens`·`app/tasks/new.tsx`(`due`), `DeadlineForm`(`initialExpiresOn`)·`DeadlineFormScreens`·`app/deadlines/new.tsx`(`expires`), 날짜가 아니면 무시. EXP-001에 `달력으로 보기`(`DeadlineList` `onCalendar`, `app/deadlines/index.tsx`).
- 범위·가정(DECISIONS S14·S14-B): 집계·카드는 행 정책에 맡김(P-05·D-10), 홈 수치 창 D-07, 다가오는 일정은 CNS-001·EXP-001 첫 페이지 재사용(한쪽 실패 시 다른 쪽 표시), 캘린더 42일·월요일 시작·반복 회차는 1년까지 채움(D-06)·소모품/만료일은 현재 날짜 하나만, 유형은 하나 이상. HOM001_BTN_Search·Notification은 S15·S17에서 붙인다.
- 바로잡은 점: DB 변이 검사에서 교체 하루 더·만료 유형 무시·anon 실행 권한·할 일 `late` 고정이 살아남아 테스트를 더했고, NULL 유형 검사는 `<@`가 이미 거절해 SQL에서 지웠다. S13 점검 SQL은 `deadline_status` 실행 권한이 S14 전후 어느 쪽이어도 통과하도록 바꿨다. 가족 공간 진입 테스트의 AppState 대역이 마지막 리스너만 불러, 홈 카드도 리스너를 등록하자 가구 재확인을 놓쳐 실패했다. 실제처럼 모든 리스너에 알리도록 고쳤다. 화면 변이에서 일정 탭 재조회·홈 API 회차 채우기·한쪽 실패 중 빈 문구·홈의 교체 상세 이동 테스트 공백을 찾아 더했다. 변이 실행 중 같은 파일을 고치면 실행기가 원본을 되돌리며 덮어쓰므로, 변이 실행이 끝난 뒤에만 고쳤다.
- 검증: DB `home-calendar-db` **5 tests**(TC-014 같은 날 세 유형·순서·범위 경계·`late`·유형/담당자 필터·입력 거절·외부인·anon, P-05/D-10 관리자 포함 민감 만료일·준비 할 일의 목록·건수 누출 없음과 범위 확대·삭제 반영, HOM-001 수치 경계(7/8일·30/31일·오늘/어제)와 완료·교체·갱신 직후 변화, 할 일 카드 MY/SHARED·반복 한 줄·다음 회차·한도·거절, 먼 범위 주간 반복은 채운 뒤 표시). DB 변이 **47/47**(첫 실행 42·두 번째 46, 남은 것은 테스트 추가로 잡음). 점검 SQL 리허설: S06~S14 마이그레이션을 PGlite에 적용해 열 점검 모두 true, 권한·DEFINER·정책·상태 함수·권한 회수 다섯 손상에서 `s14_catalog_ok=false`. 앱 `home.test.ts`·`HomeDashboard.test.tsx`·`home-calendar-routes.test.tsx`·`calendar.test.ts`·`CalendarView.test.tsx`(**5 suites/18 tests**)와 고친 `household-entry.test.tsx`. 화면 변이 **62/62**(첫 실행 57). 최종 `npm.cmd run check` **17:29 KST 종료 코드 0**(타입·린트, 앱 **41 suites/235 tests**, 하네스 **4**, DB **64**). `export:all` 종료 코드 0(Web 1032·iOS 1803·Android 1823 modules), 세 번들 모두 새 RPC 이름과 `이 날 할 일 등록`·`다가오는 일정`·`달력으로 보기`·유형 필터 안내 포함. 변경·새 파일 비밀값 패턴 검사 발견 없음.
- 미검증·남은 일: 실제 Supabase 적용(000200→…→001000, 건마다 승인)과 `s14_home_calendar_check.sql` 확인, 실제 JWT·PostgREST 경로에서 다른 구성원 계정의 민감 만료일 건수 0, 서버 시계 기준 오늘·임박 경계, 실기기 화면(달력 칸 크기·접근성 읽기). 부모 S14는 미완료다.
- 변경 파일: `supabase/migrations/20261211001000_home_calendar.sql`, `supabase/verification/{s14_home_calendar_check,s13_deadline_check}.sql`, `scripts/home-calendar-db.test.mjs`, `package.json`(test:db), `src/features/home/*`(위 파일·`__tests__/{home.test.ts,HomeDashboard.test.tsx,home-calendar-routes.test.tsx}`, 이전 `HomeScreen.test.tsx` 삭제), `src/features/calendar/*`(위 파일·`__tests__/{calendar.test.ts,CalendarView.test.tsx}`, `ScheduleScreen.tsx` 삭제), `app/(tabs)/{index,calendar}.tsx`, `app/tasks/new.tsx`, `app/deadlines/{index,new}.tsx`, `src/features/tasks/{TaskForm,TaskFormScreens}.tsx`, `src/features/deadlines/{DeadlineForm,DeadlineFormScreens,DeadlineList}.tsx`, `src/features/household/__tests__/household-entry.test.tsx`, `docs/{HOME_CALENDAR_DB,DECISIONS,DEVELOPMENT_HARNESS}.md`, `README.md`, 이 문서.
- 다음 읽을 파일: 이 문서 상단의 다음 읽을 파일 2번(S15).

## S15-A/B 통합 검색과 가족 활동 로컬 구현 (2026-12-11)

- 진행 판단: S14 커밋(`435901f`)·푸시·PR #1 후 자동 진행했다. S15는 A(COM-003 검색·최근 검색어)와 B(FAM-003 가족 활동·물건 이력)로 나눴고 한 커밋으로 남긴다. 브랜치 `feat/s15-search-activity`는 `feat/s14-home-calendar`에서 분기했으므로 PR #1이 병합되기 전까지 S15 PR에 S14 변경도 보인다. 서버 적용은 하지 않았다.
- DB 검색(`20261211001100_search.sql`, MD5 `f86d3dc8a76e51e1ae9093dff7455862`, 9720바이트, LF): `search_history`(가구·사용자·검색어 1~100자·시각, 대소문자 무시 유일, RLS 본인 읽기만, 쓰기 권한 없음), DEFINER `remember_search`(정리·비구성원 무시·최신 10개 유지)·`clear_recent_searches`, 구성원 제거 트리거, INVOKER `search_household`(물건 이름·브랜드·모델·메모·태그, 장소 이름·메모, 할 일 제목·메모, 만료일 제목·메모. 유형별 한도와 `kind_count`, 검색어로 시작하는 제목 우선. 할 일은 가장 이른 열린 회차)·`list_recent_searches`. 입력 오류 `22023`, 비구성원 `42501`, anon 실행 불가.
- DB 활동(`20261211001200_activity.sql`, MD5 `8f0c6368e5b37f6c6250f598b72e8643`, 9873바이트, LF): `item_events`(identity ID, RLS·직접 권한 없음)와 `record_item_event` 트리거(등록·수정·이동·위치 확인·삭제), 기존 물건 등록·삭제 백필, 할 일 이력·교체·갱신 최신순 인덱스, DEFINER `list_family_activity`(유형·행위자·가구 날짜 양 끝 포함·시각/키 커서·전체 건수, 삭제된 원본 `source_deleted`, 만료일 갱신·준비 할 일은 `deadline_readable`). [검색·활동 계약](docs/SEARCH_ACTIVITY_DB.md)
- 화면: `src/features/search/{search.ts,SearchView.tsx}`·`app/search.tsx`(COM-003: 검색어·범위·Enter, 최근 검색어 다시 검색·확인 후 지우기, 유형별 결과 카드·건수·행 문장·`… 모두 보기`, 빈 결과·다시 시도), `src/features/activity/{activity.ts,ActivityView.tsx}`·`app/activity.tsx`(FAM-003: 유형·구성원·기간 필터, 조건 적용·초기화, 기간과 건수, 행 문장, 삭제된 원본 비활성, 더 보기, 포커스 재조회). 홈 `HomeDashboard`에 `검색`(`onSearch`, `HomeScreen`→`/search`), 가족 관리 화면에 `가족 활동 보기`(`FamilyScreen` `onOpenActivity`, `app/(tabs)/family.tsx`→`/activity`). DB 테스트 공통 준비에 `setupBefore`(특정 마이그레이션 전까지 적용, 백필 검사용)를 더했다.
- 범위·가정(DECISIONS S15): 검색은 행 정책에 맡김(관리자 예외 없음), `pg_trgm` 없이 가구 범위 부분 일치, 최근 검색어는 서버에 본인·가구별 10개, 활동은 삭제된 원본 기록을 남기되 열 수 없음, 이름 복사 없는 이력(개인정보 최소화), 장소 변경은 활동 유형에 없음(S06의 보류 항목 결정).
- 바로잡은 점: 수정과 이동이 같은 트리거에서 기록되면 PGlite의 밀리초 시계에서 시각이 같아져 무작위 UUID 키로 순서가 흔들렸다(활동 DB 테스트 간헐 실패). `item_events` ID를 identity로 바꿔 같은 시각도 넣은 순서로 정렬된다. 검색 범위 지정 상태의 최근 검색어 다시 검색이 현재 범위를 따름을 테스트로 고정했다. 검색 기록 지우기 실패에 검색 실패 문구가 나오던 것을 `검색 기록을 지우지 못했어요.`로 바꿨다. 항상 값이 있는 활동 제목의 대체 문구 코드를 지웠다. 변이 실행 중에는 대상 파일을 고치지 않고, 끝난 뒤 패치로 테스트를 더했다.
- 검증: DB `search-db` **4 tests**(TC-018 관리자 포함 민감 만료일·준비 할 일 비노출과 SELECTED 대상자, 호출자가 속한 다른 가구 제외, 필드별 일치·`%`, 순서·한도·건수·한 유형, 반복 할 일 회차와 `late`, 입력 거절·외부인·anon 권한, 범위 축소·삭제·구성원 제거 반영, 최근 검색어 10개·중복 합침·가구별·지우기·제거 시 삭제·직접 쓰기 불가)와 `activity-db` **9 tests**(네 원본·순서·행위자·바뀐 내용·필터·모든 쪽 건수·쪽 한도·같은 시각 커서·거절, 관리자 포함 민감 기록·범위 축소·삭제 후, 반복 회차 하나·소모품 삭제 표시, 다른 구성원의 물건 변경 행위자, 가구 자정 경계(네 원본), 백필 시각). DB 변이 첫 실행 **106/128**, 테스트 보강·가구 필터 변이 3가지 추가 후 **128/131**(남은 3가지는 결과가 같은 변이). 점검 SQL 리허설: S06~S15를 PGlite에 적용해 모두 true(`s15_catalog_ok=true`, 함수 14/14, 이력 2건), 권한·DEFINER/INVOKER·기록 쓰기 권한·기록 정책·물건 이력 읽기·트리거 2·인덱스·실행 권한 회수·만료일 정책·이력 해시 열두 손상에서 false. 앱 `search.test.ts`·`SearchView.test.tsx`·`search-activity-routes.test.tsx`·`activity.test.ts`·`ActivityView.test.tsx`(**5 suites/15 tests**)와 갱신한 `HomeDashboard.test.tsx`. 화면 변이 첫 실행 **89/100**, 테스트 보강 후 **100/101**(남은 1가지는 비활성 행이라 눌리지 않아 결과가 같은 삭제된 원본 열기 중복 방어). 최종 `npm.cmd run check` **19:02 KST 종료 코드 0**(타입·린트, 앱 **46 suites/250 tests**, 하네스 **4**, DB **77**). `export:all` 종료 코드 0(Web 1048·iOS 1286·Android 1800 modules. Metro 모듈 집계가 S14와 다르며 원인은 확인하지 않았다), 세 번들 모두 새 RPC 이름과 `가족 활동 보기`·`최근 검색어가 없어요`·`검색 기록을 지우지 못했어요`·홈 검색 버튼 이름·삭제된 항목 안내 포함. 변경·새 파일 비밀값 패턴 검사 발견 없음.
- 미검증·남은 일: 실제 Supabase 적용(000200→…→001200, 건마다 승인)과 `s15_search_activity_check.sql` 확인, 실제 JWT·PostgREST 경로에서 다른 구성원 계정의 민감 만료일이 검색·활동에 0건인지, 서버 시계 기준 기간 경계, 활동 백필 행 수(기존 물건 수만큼), 실기기 화면. 부모 S15는 미완료다.
- 변경 파일: `supabase/migrations/{20261211001100_search,20261211001200_activity}.sql`, `supabase/verification/s15_search_activity_check.sql`, `scripts/{search-db,activity-db}.test.mjs`, `scripts/db-harness.mjs`(`setupBefore`), `package.json`(test:db), `src/features/search/*`(`search.ts`·`SearchView.tsx`·`__tests__/{search.test.ts,SearchView.test.tsx,search-activity-routes.test.tsx}`), `src/features/activity/*`(`activity.ts`·`ActivityView.tsx`·`__tests__/{activity.test.ts,ActivityView.test.tsx}`), `app/{search,activity}.tsx`, `app/(tabs)/family.tsx`, `src/features/home/{HomeDashboard,HomeScreen}.tsx`·`__tests__/HomeDashboard.test.tsx`, `src/features/household/FamilyScreen.tsx`, `docs/{SEARCH_ACTIVITY_DB,DECISIONS,DEVELOPMENT_HARNESS}.md`, `README.md`, 이 문서.
- 다음 읽을 파일: 이 문서 상단의 다음 읽을 파일 2번(S16).
