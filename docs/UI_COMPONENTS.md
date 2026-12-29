# 집모리 UI 컴포넌트

사용자 선택에 따라 React Native Reusables를 사용한다. 웹용 shadcn/ui 설치 지침은 이 문서로 대체한다.

## 현재 설정

- NativeWind 4.2.7 + Tailwind CSS 3.4.17, Expo 호환 Reanimated 4.7.1·Worklets 0.13.3
- 공식 생성 요소: Button·Text·Input·Card·Icon·Switch(S17, `@rn-primitives/switch`)·Progress(S21-C, `@rn-primitives/progress`), `src/components/ui/`
- import: `@/components/ui/button` 등. `@/*`는 `src/*`
- `src/shared/ui/components.tsx`는 생성 요소를 조합하는 앱 공통 레이아웃·한국어 폼/상태 어댑터
- NativeWind: babel.config.js·metro.config.js·tailwind.config.js·global.css·nativewind-env.d.ts
- components.json의 aliases와 global.css 경로를 실제 구조와 일치시킨다
- `src/lib/utils.ts`의 cn이 조건부 클래스와 충돌 병합을 담당한다
- 루트 app/_layout.tsx가 CSS를 import하고 마지막에 PortalHost를 렌더한다
- 현재 밝은 테마만 제공한다. 2026-12-16 테마를 '포근한 오두막'으로 바꾸기로 확정했다([결정 기록](DECISIONS.md) '디자인 방향' 절). S21-A에서 코드의 색과 제목 글꼴을 바꿨다. 48px 입력/버튼·오류 안내는 유지한다
- 비밀번호 입력은 `src/shared/ui/PasswordField.tsx`에서 기존 Input·Button과 공식 Icon의 Lucide Eye/EyeOff를 조합한다. 기본 마스킹·48px 전환 버튼·한국어 접근성 이름을 제공하며 인증 모드를 바꾸면 다시 가린다. SVG는 Expo SDK 호환 `react-native-svg 15.16.0`, 아이콘은 `lucide-react-native ^1.77.0`을 사용한다.
- 런타임 아이콘은 `lucide-react-native/icons/eye`·`eye-off`의 공식 개별 export를 사용한다. Metro가 전체 아이콘 카탈로그를 포함하지 않도록 패키지 루트의 런타임 import는 피한다. 공식 Icon의 루트 type import는 유지한다.
- 성공 안내는 공통 `StatusMessage`의 `role="status"`·`accessibilityLiveRegion="polite"`를 사용한다. `accessibilityRole="status"`는 TypeScript에서 허용돼도 Android 네이티브 enum이 거절해 화면이 중단된다.
- 진행 막대는 공식 Progress를 쓴다(2026-12-16 `add progress --styling-library nativewind`, 기존 파일 덮어쓰기 없음). 네이티브 막대가 Reanimated로 움직여서 Jest는 Reanimated 4의 공식 리졸버(`jest.config.js`의 `resolver: 'react-native-reanimated/jest/resolver'`)로 웹 빌드를 쓴다. 스티커북의 막대는 옆 문장과 같은 내용이라 화면 읽기에서 숨긴다.
- 켜고 끄는 설정은 공통 `ToggleRow`를 쓴다. 공식 Switch에 라벨·설명 문구, 48px 행, `hitSlop`, "라벨, 설명" 접근성 이름과 `checked`·`disabled` 상태를 붙인다(SET-002). Switch는 2026-12-11 공식 CLI(`add switch --styling-library nativewind`)로 추가했다. 같은 CLI의 `doctor`가 알리는 `Missing Files: Theme`는 Reusables 예제의 React Navigation 테마 파일(`lib/theme.ts`)이 없다는 뜻이다. 이 앱의 테마는 global.css·tailwind.config.js·`src/shared/ui/theme.ts`에 있어 Switch 동작과 무관하다.
- 체크박스의 네모는 공통 `CheckMark`(`src/shared/ui/CheckMark.tsx`)로 그린다(장보기 S23-G, 집안일 S24-H). 그림일 뿐이라 화면 읽기에서 숨기고, 이름과 `checked`는 감싼 Reusables `Button`(`role="checkbox"`)에 준다. 공식 Checkbox는 새 패키지(`@rn-primitives/checkbox`)가 필요해 추가하지 않았다. 끝난 줄은 `ListRow`의 `done`으로 줄을 긋는다.
- 그림 하나를 고르는 칸은 공통 `PictureChoiceGroup`을 쓴다(S23-K, TSK002_Picture). 처음에는 고른 그림과 낱말, '그림 고르기' 버튼만 보이고, 누르면 '없음'과 타일(그림 위에 낱말, 68×64 이상)이 라디오 묶음으로 열린다. 고른 뒤에도 열려 있어 화면 읽기의 초점이 사라지지 않고, '그림 닫기'로 접는다. 타일은 Reusables 버튼에 `role="radio"`·`a11yState({ checked })`를 주고, 웹에서 기본 크기 클래스가 스타일을 이기지 않게 `h-auto px-1 py-1.5 sm:h-auto`를 함께 준다. 그림은 꾸밈(`Emoji`, aria-hidden)이라 화면 읽기는 낱말을 읽는다.

## 새 요소를 추가하는 방법

먼저 이미 설치된 요소를 재사용한다. 없으면 필요한 요소만 공식 CLI로 추가한다. 전체 설치나 기존 파일의 무조건 덮어쓰기는 하지 않는다.

```powershell
npx.cmd @react-native-reusables/cli@latest add button --styling-library nativewind
```

초기 기본 요소 설치에서 Windows Reusables CLI 0.7.1의 내부 npx 호출이 실패했다. 그때는 아래와 같이 같은 공식 네이티브 레지스트리를 기반 CLI로 처리했다. 다른 요소는 URL의 button을 해당 공식 이름으로 바꾼다. 이 명령은 웹용 shadcn 레지스트리를 설치하는 명령이 아니다.

```powershell
npm.cmd exec --yes --package=shadcn@latest -- shadcn add --yes https://reactnativereusables.com/r/nativewind/button.json
```

코드를 받은 뒤 생성 파일·추가 의존성·lockfile을 확인한다. `src/components/ui/`에는 기본 요소, 업무 검증과 한국어 문구는 기능이나 `src/shared/ui/`에 둔다. 기존 요소와 같은 버튼·입력을 직접 새로 만들지 않는다.

2026-11-23 Icon 추가는 기본 공식 CLI가 성공했다. Icon 레지스트리는 의존성을 자동 설치하지 않았으므로 `npx.cmd expo install react-native-svg lucide-react-native`로 SDK 호환 SVG와 아이콘 의존성을 추가했다. 기존 기본 요소는 덮어쓰지 않았다. SVG 네이티브 모듈이 없는 development build는 재빌드가 필요하다.

## 스타일과 검증

의미별 색상 클래스(bg-primary, text-foreground 등)를 우선 사용한다. 테마는 global.css·tailwind.config.js에서 관리하며 기존 StyleSheet 토큰을 바꿀 때는 src/shared/ui/theme.ts도 맞춘다. NativeWind 5 RC·Uniwind 전환은 별도 결정 없이 진행하지 않는다.

```powershell
npm.cmd start -- --clear
npm.cmd run check
npm.cmd run check:deps
npm.cmd run export:all
```

Metro/Babel 변경 후 개발 서버를 재시작한다. Reanimated·Worklets 등 네이티브 의존성이 달라졌으므로 기존 development build는 재빌드한다. Android/iOS 번들 통과는 실기기 스타일·애니메이션·키보드 확인을 대체하지 않는다.

Jest는 Expo preset의 변환 설정을 유지하며 @rn-primitives·NativeWind·CSS interop의 JSX 변환을 추가 허용한다. 기본 UI를 mock으로 바꾸지 않고 실제 생성 컴포넌트를 통해 비활성 버튼·재시도·입력 오류 보존을 확인한다. 새 설정 파일도 린트한다.

Lucide 1.77.0의 React Native export는 `.mjs`이므로 Jest의 `moduleNameMapper`에서 패키지의 실제 CommonJS 빌드를 사용한다. 아이콘을 mock으로 교체하지 않으며 앱/Metro의 네이티브 import는 유지한다. 인증 화면 테스트도 Windows 첫 렌더링을 고려해 기존 화면 통합 모음과 같은 30초 제한을 사용한다.

### 웹에서 Reusables 버튼 안의 요소 (S21-H, 2026-12-16 확인)

웹에서는 Reusables 버튼의 Tailwind 클래스가 같은 속성의 StyleSheet 스타일보다 이긴다. 네이티브에서는 `style`이 이긴다. 그래서 버튼 안에 그림·여러 줄 글을 넣을 때 아래 두 가지를 지킨다.

- **SVG 크기**: 버튼의 `[&_svg:not([class*='size-'])]:size-4` 클래스가 안의 SVG를 16px로 줄인다. SVG에 `style={{ width, height }}`를 인라인으로 준다(`Avatar`). 개발 서버에서 이 스타일을 빼면 버튼 안 얼굴이 28px에서 16px로 줄었다.
- **정렬**: 버튼의 `justify-center` 클래스가 `justifyContent: 'flex-start'`를 이긴다. 안의 내용이 버튼 너비를 채우게 한다(`ListRow`의 `flexGrow: 1`). 그래야 글이 가운데로 몰리지 않는다.
- **상태 전하기**(S21-L): react-native-web은 `accessibilityState`를 읽지 않는다. 체크·선택·불러오는 중 상태는 `accessibilityState` 대신 `{...a11yState({ checked })}`(`@/shared/ui/a11y`)로 준다. 웹에는 `aria-checked`·`aria-pressed`(선택)·`aria-busy`가 더해진다. 끈 상태는 `disabled` 속성만 주면 웹에서도 전해진다.
- **꾸밈 숨기기**: `accessibilityElementsHidden`(iOS)과 `importantForAccessibility`(Android)는 웹에서 아무 일도 하지 않는다. 꾸밈 그림에는 `aria-hidden`도 준다(`AssigneeFaces`, 이름 없는 `Avatar`, `StickerArt`).
- **배치 클래스 덮어쓰기**(S21-I): 버튼 안 배치를 바꿔야 하면 `style`과 함께 같은 배치를 `className`으로도 준다. Reusables 버튼은 `cn`(tailwind-merge)으로 기본 클래스와 합치므로 뒤에 준 클래스가 이긴다. 달력 칸은 `h-auto sm:h-auto flex-col gap-0 px-0 py-1 whitespace-normal`이다. `sm:` 접두사가 붙은 기본 클래스(`sm:h-9`)도 따로 덮어야 한다.
- **글에 맞춰 자라는 높이**(S23-D): 기본 크기 클래스 `h-10`·`sm:h-9`가 `height: 'auto'`를 이긴다. 글이 여러 줄이 될 수 있는 버튼에는 `h-auto sm:h-auto`도 준다(`ListRow`, 세로 칩 `ChipButton stacked`). 주지 않으면 웹에서 높이가 `minHeight`에 묶이고 글이 아래 요소 위로 흘러넘친다. 여백도 같다: 세로 칩은 스타일과 같은 값을 `px-2 py-1.5`로도 준다. `/ui-preview`의 '버튼 안 배치' 카드에 긴 예시 줄과 세로 칩이 있다.
- **아이콘 크기**: lucide `Icon`을 버튼 안에 넣을 때는 `size` 값과 같은 `size-[Npx]` 클래스를 준다(`PasswordField`). 클래스 이름에 `size-`가 있으면 16px 규칙이 빠진다.
- **터치 높이**: 버튼·칩·글 링크(`Pressable`)는 모두 최소 48px이다. 글만 있는 `Pressable`은 글자 높이만큼만 눌리므로 `minHeight: 48`을 준다(글 링크, 동의 체크 `Agreement`).
- **작은 컨트롤**(S21-J): 웹은 `hitSlop`을 무시한다. 스위치처럼 48px보다 작은 컨트롤은 감싼 줄을 누르는 영역으로 만든다(`ToggleRow`). 그 줄에는 `accessible={false}`와 `tabIndex={-1}`을 줘 역할 없는 두 번째 탭 정지가 생기지 않게 한다.
- 확인은 개발용 `/ui-preview`의 '디자인 요소'·'버튼 안 배치' 카드에서 한다(예시 스위치 포함). 예시 사람·하트·날짜만 쓰고 로그인이 필요 없다. Claude in Chrome이 없으면 설치된 Chrome을 빈 임시 프로필의 headless로 띄워 DevTools 프로토콜로 잴 수 있다(로컬 주소만).

공식 참고: [Reusables 설치](https://reactnativereusables.com/docs/installation/manual), [공식 레지스트리](https://reactnativereusables.com/docs/create-your-own-registry), [NativeWind 설치](https://www.nativewind.dev/docs/getting-started/installation).
