# 집모리

가족 생활 관리 앱. 이메일 인증·가족 공간 생성/참여/선택·가족 관리 화면을 연결했고, 관리·이전·초대 안전성 마이그레이션을 서버에 적용했다. 비밀번호 복구 콜백·새 비밀번호 저장도 연결했으며 실제 메일·기기 및 S05-G 계정 통합 검증은 남아 있다. [복구 계약](docs/AUTH_RECOVERY.md)을 참고한다. Node 24 LTS와 npm을 사용한다.

```powershell
npm.cmd ci
npm.cmd run check
npm.cmd run web
npm.cmd run android
```

PowerShell은 npm.cmd/npx.cmd, macOS/Linux는 npm/npx를 사용한다. 홈·물건·할 일·일정·가족 탭을 제공하며, 홈은 선택한 가족 공간과 오늘 업무·다가오는 일정 영역의 초기 상태다. 물건 탭에서 이름과 보관 장소만으로 물건을 등록하고 검색·필터·상세·위치 이동·위치 확인을 할 수 있다(S07). 보관 장소 계층(S06)도 탐색·추가·수정·이동·삭제할 수 있다. 장소 마이그레이션은 2026-12-11 실제 서버에 적용했으며 실제 계정 기반 검증은 남아 있다([장소 계약](docs/LOCATION_DB.md)). 물건 마이그레이션은 로컬 검증만 마쳤고 실제 서버에는 아직 적용하지 않았다. 적용 전에는 연결된 앱의 물건 화면이 서버 준비 안내를 표시한다([물건 계약](docs/ITEM_DB.md)). 물건·장소 상세에서 사진을 최대 5장(장당 10MB) 촬영·앨범으로 추가·삭제할 수 있다(S07-C). 상자에는 이름 목록으로 최대 50개를 한꺼번에 등록할 수 있다(S08). 할 일 탭에서 할 일을 담당자 여러 명에게 나눠 등록하고, 내/공동/전체·기간·상태·담당자로 보고, 시작·완료·완료 취소·담당 변경·이력을 확인할 수 있다(S09). 물건 상세에서 그 물건 관련 할 일을 바로 만들 수 있다([할 일 계약](docs/TASK_DB.md)). 사진·일괄 등록·할 일 마이그레이션과 사진 정리 Edge Function도 실제 서버에는 아직 적용·배포하지 않았다. 나머지 업무 데이터는 후속 세션에서 연결한다. 입력·오류 예제는 개발용 `/ui-preview`에서만 확인한다. 서버 변수 이름은 [.env.example](.env.example), 실제 서비스 준비 상태는 [S05 검증 기록](docs/S05_SERVICE_VERIFICATION.md)을 따른다.

`npm.cmd run check`는 타입·린트·앱 테스트·하네스·DB 테스트, `npm.cmd run export:all`은 Android·iOS·웹 번들을 확인한다. 번들 성공은 실기기 동작이나 네이티브 빌드 성공을 뜻하지 않는다.

검사 안내는 [개발 하네스](docs/DEVELOPMENT_HARNESS.md), 다음 작업은 [상태 파일](PROJECT_STATE.md)을 읽는다.

UI 기반은 React Native Reusables + NativeWind 4입니다. 추가 설치와 Windows 대체 명령은 [UI 컴포넌트 안내](docs/UI_COMPONENTS.md)를 읽습니다. 설정 변경 후 개발 서버는 npm.cmd start -- --clear로 재시작하고, 기존 development build는 네이티브 의존성 변경을 반영해 재빌드합니다.
