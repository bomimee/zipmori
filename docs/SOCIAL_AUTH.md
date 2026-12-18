# 소셜 로그인 (S18-C)

COM001_BTN_Social의 계약과 외부 설정 절차다. 제공자는 Google·카카오·네이버다(D-03, 2026-12-14 사용자 확정). 결정 근거는 [결정 기록](DECISIONS.md)의 S18-C 절에 있다.

**상태(2026-12-14)**: 앱 흐름과 네이버 변환 함수는 로컬 자동 테스트만 통과했다. 아래 외부 설정은 하지 않았다. 2026-12-15에 `naver-oauth` 함수만 비밀 없이 배포했다(JWT 검증 끔, 호출하면 503 설정 안 됨). 실제 로그인 왕복은 미검증이다. 설정과 배포는 건마다 사용자 승인 후 한다.

## 구성

| 제공자 | Supabase 제공자 | 앱 버튼 | 이메일 |
| --- | --- | --- | --- |
| Google | 기본 제공자 `google` | Google로 계속하기 | Google이 확인한 이메일 |
| 카카오 | 기본 제공자 `kakao` | 카카오로 계속하기 | 비즈 앱일 때만(아니면 이메일 없이) |
| 네이버 | 사용자 지정 OAuth2 제공자 `custom:naver` + Edge Function `naver-oauth` | 네이버로 계속하기 | 넘기지 않음 |

- **앱 빌드 변수** `EXPO_PUBLIC_AUTH_PROVIDERS`: 이 환경에서 켠 제공자만 쉼표로 적는다(예: `google,kakao,naver`). 비우면 소셜 버튼이 없다. 서버에서 켜지 않은 제공자를 적으면 버튼은 보이지만 '이 로그인 방법은 아직 준비되지 않았어요'로 끝난다.
- **돌아오는 주소**: 휴대폰은 `zipmori://auth-callback`, 웹은 `<웹 주소>/auth-callback`이다.

## 앱 흐름

1. **로그인**:
   - 휴대폰은 시스템 브라우저 시트(`openAuthSessionAsync`)에서 PKCE로 로그인하고, 받은 세션을 앱 클라이언트로 옮긴다.
   - 웹은 페이지 전체가 제공자로 갔다가 `/auth-callback`으로 돌아온다.
   - 시트를 닫거나 동의를 거부하면 '○○ 로그인을 취소했어요'만 보인다.
2. **처음 소셜 로그인한 계정**:
   - 앱 전체를 덮는 '가입 마무리'에서 닉네임(제공자 이름으로 시작, 1~30자)과 이용약관·개인정보 수집·이용 동의를 받는다.
   - 동의 시각은 계정 메타데이터 `zipmori_terms_agreed_at`에 남는다. 이메일 가입도 같은 키에 남긴다.
   - '다른 계정으로 로그인'은 이 기기에서만 로그아웃한다. 계정은 남고, 다음 로그인 때 다시 묻는다.
3. **같은 사람의 여러 로그인**:
   - 처음 쓰는 방법은 새 계정을 만든다. Supabase는 제공자가 확인한 같은 이메일이면 기존 계정에 자동으로 붙이는데, 이 경우는 예외다.
   - 이메일 계정에 카카오·네이버를 붙이려면, 그 계정으로 로그인한 뒤 계정 설정(SET-003)의 '로그인 방법'에서 '연결하기'를 누른다.
4. **연결 해제**: '로그인 방법'에서 소셜 로그인을 뺀다. 들어오는 방법이 하나만 남으면 해제 버튼이 없다. Auth도 마지막 방법의 해제는 거절한다.
5. **탈퇴 전 다시 로그인(S18-D)**: 탈퇴는 10분 안에 로그인한 세션만 받는다([탈퇴](ACCOUNT_DELETION.md)).
   - 휴대폰은 이 계정에 연결된 제공자로 같은 PKCE 흐름을 다시 거친다. 제공자에 다시 묻도록 Google은 `prompt=select_account`, 카카오는 `prompt=login`, 네이버는 `auth_type=reauthenticate`(변환 함수가 넘김)를 붙인다.
   - 다른 계정으로 돌아오면 그 세션은 버리고 거절한다.
   - 웹은 화면 안에서 다시 로그인하지 않는다. 로그아웃 후 다시 로그인하라고 안내한다.
   - Supabase가 사용자 지정 제공자(`custom:naver`)에 이 값을 넘기는지는 실제 왕복에서 확인해야 한다(미검증).

| 오류(Supabase `error_code`) | 앱 안내 |
| --- | --- |
| `access_denied`(코드 없음) | 로그인을 취소했어요 |
| `identity_already_exists` | 이미 다른 집모리 계정에 연결돼 있어요. 그 계정으로 로그인해 주세요 |
| `manual_linking_disabled` | 이 환경에서는 아직 로그인 연결을 쓸 수 없어요 |
| `single_identity_not_deletable` | 마지막 남은 로그인 방법은 해제할 수 없어요 |
| `signup_disabled` | 지금은 새 계정을 만들 수 없어요 |
| `email_exists` | 같은 이메일로 가입한 계정이 있어요. 이메일로 로그인한 뒤 연결해 주세요 |
| `provider_disabled` | 이 로그인 방법은 아직 준비되지 않았어요 |

## 네이버 변환 함수 `naver-oauth`

Supabase의 일반 OAuth2 제공자는 계정 ID를 최상위 `sub`에서 읽는다. 코드 교환 때 `state`도 보내지 않는다. 네이버는 ID를 `response.id` 아래에 넣고, 토큰 교환 때 `state`를 다시 요구한다. 그래서 Supabase가 부르는 세 주소를 이 함수가 받아 맞춰 준다. 저장하는 상태는 없다.

| 경로 | 부르는 쪽 | 하는 일 |
| --- | --- | --- |
| `GET /authorize` | 브라우저(Supabase가 보냄) | client_id·`redirect_uri`(Supabase Auth 콜백과 정확히 같아야 함)·state를 확인한다. 그다음 네이버 인가 화면으로 보낸다. 네이버의 돌아올 주소는 이 함수의 `/callback`이다. `auth_type`은 `reauthenticate`·`reprompt`만 넘긴다. |
| `GET /callback` | 브라우저(네이버가 보냄) | 네이버 코드를 state와 함께 봉인(AES-GCM, 5분)한다. 그 값을 `code`로 Supabase Auth 콜백에 넘긴다. 다른 곳으로는 보내지 않는다. 거부는 `access_denied`, 그 밖은 `server_error`로만 전한다. |
| `POST /token` | Supabase Auth 서버 | 클라이언트 ID·비밀을 확인한다(Basic 헤더 또는 본문). 봉인한 코드를 열어 state와 함께 네이버 토큰을 받는다. 돌려주는 접근 토큰도 봉인 값(최대 10분)이다. 네이버 refresh token은 돌려주지 않는다. |
| `GET /userinfo` | Supabase Auth 서버 | 봉인 토큰으로 네이버 프로필을 읽는다. `{ sub, name, nickname, picture(https만) }`로 바꿔 준다. 이메일은 넣지 않는다. `picture`는 S18-J '프로필 사진 가져오기'에 쓰인다. |

- **함수 비밀**:
  - `NAVER_CLIENT_ID`·`NAVER_CLIENT_SECRET`: 네이버 앱의 값.
  - `NAVER_BRIDGE_KEY`: 32바이트 난수의 base64. 예: `openssl rand -base64 32`.
  - `SUPABASE_URL`은 런타임이 준다. 셋 중 하나라도 없으면 503을 돌려준다.
- **로그**: 코드·토큰·프로필을 남기지 않는다. 네이버에 닿지 못하면 502(`temporarily_unavailable`)를 돌려준다.
- `supabase/config.toml`에서 `verify_jwt=false`다. 브라우저와 Auth 서버는 사용자 JWT 없이 부르기 때문이다. 경로마다 필요한 증거(Auth 콜백, 클라이언트 비밀, 봉인 값)를 직접 확인한다.
- **알려진 한계**:
  - Supabase 사용자 지정 도메인을 쓰면 함수가 만드는 Auth 콜백 주소(`<SUPABASE_URL>/auth/v1/callback`)와 달라진다. 그때는 함수 수정이 필요하다.
  - 네이버가 Supabase의 긴 state 값을 그대로 받는지는 실제 왕복에서 확인해야 한다.

## 외부 설정 순서 (환경마다, 승인 후)

`<project>`는 Supabase 프로젝트 주소(`https://<ref>.supabase.co`)다. 값(키·비밀)은 이 문서와 저장소에 적지 않는다.

1. **Supabase Auth 공통**:
   - URL Configuration의 Redirect URLs에 `zipmori://auth-callback`과 웹의 `<웹 주소>/auth-callback`(연결은 `?next=settings`가 붙는다)을 더한다. 넓은 wildcard는 쓰지 않는다.
   - '로그인 연결'을 쓰려면 Auth 설정에서 manual linking을 켠다.
   - Supabase는 대시보드에 넣은 값만 쓴다. 저장소의 `.env`에 적은 제공자 값은 메모일 뿐이라 같은 값을 대시보드에 넣고 **Save**까지 눌러야 한다(2026-12-18 설정 때 저장되지 않은 값이 두 번 있었다).
   - 웹 주소가 Site URL과 같은 호스트(예: `localhost`)면 포트가 달라도 돌아올 수 있었다(2026-12-18 관측: Site URL `http://localhost:3000`, 등록 없이 `http://localhost:8081/auth-callback`으로 돌아옴). 앱 scheme(`zipmori://`)은 이 규칙에 들지 않으니 꼭 등록한다.
2. **Google**:
   - Google Cloud Console에서 OAuth 동의 화면을 만든다.
   - OAuth 클라이언트(웹 애플리케이션)를 만들고, 승인된 리디렉션 URI에 `<project>/auth/v1/callback`을 넣는다.
   - Supabase의 Google 제공자에 클라이언트 ID·비밀을 넣고 켠다.
3. **카카오**:
   - Kakao Developers에서 앱을 만든다. 플랫폼 키의 REST API 키가 Client ID다.
   - 같은 곳의 카카오 로그인 Client Secret을 만들고 활성화한다.
   - 카카오 로그인 Redirect URI에 `<project>/auth/v1/callback`을 넣는다. 카카오 로그인을 켜고 State를 ON으로 한다.
   - 동의 항목은 `profile_nickname`·`profile_image`이고, `account_email`은 비즈 앱일 때만 쓴다.
   - Supabase는 카카오에 `account_email profile_image profile_nickname`을 늘 함께 요청한다(2026-12-18 관측). 카카오 앱에 이메일 동의 항목이 없으면 카카오가 KOE205로 거절할 수 있다(미검증). 그때는 비즈 앱으로 전환해 이메일을 선택 동의로 둔다.
   - 비즈 앱이 아니면 Supabase 카카오 제공자에서 'Allow users without an email'을 켠다.
   - Supabase의 카카오 제공자에 Client ID·Secret을 넣고 켠다.
4. **네이버**:
   - 네이버 개발자센터에서 애플리케이션을 등록하고 사용 API로 '네이버 로그인'을 고른다. 별명·프로필 사진은 선택 항목이다.
   - 서비스 환경은 **PC 웹**이다. 앱도 브라우저에서 네이버 로그인 페이지를 열기 때문이다. 안드로이드·iOS 환경(다운로드 URL·패키지·SHA-256)은 네이버 SDK용이라 쓰지 않는다. 서비스 URL은 로그인에 쓰이지 않아 개발 중에는 개발 서버 주소를 두고, 검수 요청 전에 스토어 페이지 등 실제 서비스 주소로 바꾼다.
   - 앱이 '개발 중'이면 등록자와 멤버관리의 테스트 계정만 로그인할 수 있다(일반 공개는 검수 후, 미확인 일반 지식).
   - 로그인 오픈 API 서비스 환경의 Callback URL에 `<project>/functions/v1/naver-oauth/callback`을 넣는다.
   - 함수 비밀 세 개를 정하고 `naver-oauth`를 배포한다(`verify_jwt=false`). `NAVER_BRIDGE_KEY`는 32바이트 난수의 base64(44자)여야 한다. 다른 길이면 함수가 모든 요청을 거절한다.
   - Supabase에 사용자 지정 OAuth2 제공자를 만든다(대시보드의 수동 설정 또는 관리 API).
     - 대시보드에서는 Configuration Method를 **Manual configuration**으로 고른다. Auto-discovery(OIDC)는 ID 토큰을 요구하고, Issuer에 `https://nid.naver.com`을 넣으면 discovery가 세 주소를 네이버 것으로 바꿔 이 함수를 건너뛴다. 종류와 identifier는 만든 뒤 바꿀 수 없어 지우고 다시 만든다.
     - Issuer URL은 비워 둔다. JWKS URI는 ID 토큰 검증용이라 이 함수에는 쓰이지 않는다.

     | 항목 | 값 |
     | --- | --- |
     | identifier | `custom:naver` |
     | 클라이언트 ID·비밀 | 네이버 값 그대로 |
     | authorization URL | `<project>/functions/v1/naver-oauth/authorize` |
     | token URL | `<project>/functions/v1/naver-oauth/token` |
     | userinfo URL | `<project>/functions/v1/naver-oauth/userinfo` |
     | scopes | 비움 |
     | PKCE | 대시보드에 스위치가 없어 기본값(켬)으로 둔다. 함수는 `code_challenge`·`code_verifier`를 읽지 않고 네이버로 넘기지 않는다(하네스 테스트) |
     | email optional | 켬 |

   - Free 플랜은 사용자 지정 제공자가 3개까지다.
5. **앱**: 그 환경의 빌드 변수 `EXPO_PUBLIC_AUTH_PROVIDERS`에 켠 제공자를 적고 다시 빌드한다(웹은 export).
6. **확인(실기기·실제 계정, 미검증)**: 제공자마다 아래를 확인한다.
   - 처음 가입 → 가입 마무리 → 홈
   - 다시 로그인하면 마무리를 묻지 않음
   - 취소
   - 이메일 계정에 연결 → 그 제공자로 로그인하면 같은 계정
   - 연결 해제
   - Android에서 브라우저 시트가 앱으로 돌아오는지
   - 웹의 `/auth-callback`

## 검사

- `scripts/naver-oauth.test.mjs`(하네스): 변환 함수의 경로·거절·봉인을 확인한다. 받은 코드·토큰·이메일이 봉인되지 않은 채 함수 밖으로 나가지 않는지도 본다.
- `src/features/auth/__tests__/socialAuth.test.ts`: PKCE 왕복, 세션 옮기기, 취소, 연결·해제, 오류 안내를 확인한다.
- 화면 테스트:
  - `AuthSocial.test.tsx`: 로그인 화면의 버튼
  - `SignupConsentGate.test.tsx`: 가입 마무리
  - `auth-callback-route.test.tsx`: `/auth-callback` 경로
  - `profile/__tests__/LoginMethods.test.tsx`: 로그인 방법 카드
