# 가족 하트·스티커·방 꾸미기 계약 (S21-C·D)

기준: `supabase/migrations/20261216000300_hearts_stickers.sql`(S21-C)과 `20261216000400_room_stickers.sql`(S21-D, [방 꾸미기](#방-꾸미기-s21-d)). 정책은 [DECISIONS.md](DECISIONS.md)의 '디자인 방향' 절과 'S21-C 하트와 스티커' 절을 따른다. 하트 규칙(개수·하루 최대·스티커 기준)은 **사용자 확인 전 임시 가정**이다. **2026-12-16 실제 서버에 적용했고 카탈로그 점검을 통과했다([배포 절차](RELEASE.md) 2절 적용 기록). 실제 JWT·실기기 확인은 남아 있다.** 이 문서의 네 표는 앱 권한이 없지만 RLS는 꺼진 채 적용됐다(같은 기록의 '발견'). 28번이 2026-12-16에 켰다([표의 RLS](#표의-rls-s21-e)). 할 일(S09~S11)·소모품(S12)·만료일(S13) 테이블에 트리거를 걸므로 그 뒤, 25번(S21-B) 다음에 적용한다.

## 원칙

- 하트는 가족 공간의 것이다. 누가 모았는지는 저장하지 않고, 사람별 개수나 순위도 없다.
- 하트는 이미 있는 명령이 일을 마칠 때 쌓인다. 명령은 그대로 두고, 그 명령이 쓰는 행에 트리거를 건다. 그래서 다시 보낸 요청(같은 요청 ID의 영수증 재생)은 하트를 다시 주지 않는다.
- 앱은 합계만 읽는다. 어떤 일에서 하트가 왔는지는 내보내지 않아서, 나만 보기 만료일을 갱신해도 다른 가족은 합계가 늘어난 것만 본다.

## 하트가 쌓이는 때 (임시 가정)

| 일 | 하트 | 한 번만 쌓이는 단위 | 되돌림 |
| --- | --- | --- | --- |
| 할 일 완료 (`change_task_status` COMPLETE) | 1 | 할 일 회차(occurrence). 반복 할 일은 회차마다 따로 | 완료 취소(REOPEN)하면 그 하트를 지운다. 다시 완료하면 그날 기준으로 다시 쌓인다 |
| 소모품 교체 (`replace_consumable`) | 2 | 교체 기록 1건(회차마다 하나) | 교체는 취소가 없다 |
| 만료일 갱신 (`renew_deadline`) | 2 | 갱신 기록 1건(회차마다 하나) | 갱신은 취소가 없다 |

- **하루 최대**: 가족 공간의 하루(가족 시간대, `household_today`)에 10개. 넘치는 일은 0개로 기록된다. 오늘 쌓인 하트를 완료 취소로 돌려놓으면 그만큼 다시 쌓을 수 있다. 다른 날 쌓인 하트를 돌려놓아도 오늘 개수는 그대로다.
- **동시 완료**: 명령이 가족 공간 행과 대상 행을 잠그므로 두 번째 완료는 `ALREADY_DONE`·`ALREADY_REPLACED`·`ALREADY_RENEWED`로 거절되고 하트도 없다. 기록 표의 기본키(가족, 종류, 대상)가 한 번 더 막는다. `award_hearts`도 가족 공간 행을 잠가 하루 최대를 정확히 센다.
- 마친 할 일을 나중에 지워도 하트는 그대로다.
- 이 마이그레이션 전에 마친 일은 하트가 없다. 적용한 날부터 0개에서 쌓인다.

## 스티커

| id | 이름(앱) | 분류(앱) | 필요한 누적 하트 |
| --- | --- | --- | --- |
| `plant` | 화분 | 소품 | 0 (처음부터) |
| `frame` | 액자 | 소품 | 5 |
| `lamp` | 스탠드 | 가구 | 10 |
| `sofa` | 소파 | 가구 | 20 |
| `bookshelf` | 책장 | 보관 | 30 |
| `cat` | 고양이 | 소품 | 40 |
| `drawer` | 서랍장 | 보관 | 50 |
| `rug` | 러그 | 소품 | 60 |
| `clock` | 벽시계 | 소품 | 80 |
| `table` | 식탁 | 가구 | 100 |
| `fireplace` | 벽난로 | 가구 | 120 |
| `tree` | 트리 | 소품 | 150 |

- 서버는 id와 필요한 하트만 안다. 이름·분류·그림은 앱(`src/features/stickers/stickerCatalog.ts`, `StickerArt.tsx`)에 있다. 두 목록이 같은지는 DB 테스트와 점검 SQL이 본다.
- 하트가 기준에 처음 닿으면 그때를 `household_stickers`에 남긴다. 한 번 열린 스티커는 하트가 줄어도 닫히지 않는다.
- 기준에 닿았지만 아직 기록이 없는 스티커(나중 마이그레이션이 더한 스티커 등)도 열린 것으로 보이고, 다음 하트 때 시각이 기록된다.

## 테이블 (모두 `zipmori_private`, 앱 권한 없음)

| 테이블 | 내용 |
| --- | --- |
| `stickers` | id, hearts_needed |
| `heart_awards` | household_id, source_type(`TASK`·`CONSUMABLE`·`DEADLINE`), source_id, hearts(0~2), earned_on(가족의 날짜), created_at. 기본키 (household_id, source_type, source_id). 사람 열이 없다 |
| `household_stickers` | household_id, sticker_id, unlocked_at. 기본키 (household_id, sticker_id) |

- 가족 공간은 지우지 않고 닫기만 해서(`deleted_at`) 기록은 남지만, 닫힌 가족 공간은 아무도 읽지 못한다. 계정 탈퇴는 이 표에 지울 개인 데이터가 없다.

## 함수

| 함수 | 내용 |
| --- | --- |
| `get_sticker_book(household)` | `{hearts, today, daily_limit, stickers: [{id, hearts_needed, unlocked, unlocked_at}]}`. 스티커는 필요한 하트 순. 가구 없음 `22023 VALIDATION_ERROR`, 활성 구성원이 아니면 `42501 NOT_MEMBER`(나간 사람·닫힌 가족 공간 포함). 로그인한 사용자만 실행 |
| `zipmori_private.award_hearts(household, type, source, base)` | 트리거만 쓴다. 하루 최대 안에서 하트를 주고 새로 닿은 스티커를 기록한다 |
| 트리거 `task_hearts`(`task_occurrences`의 status가 DONE으로 들어가거나 나올 때), `replacement_hearts`(`consumable_replacements` INSERT), `renewal_hearts`(`deadline_renewals` INSERT) | 위 표대로 쌓고 되돌린다 |

## 앱

- 홈 마지막 카드 '함께 모은 하트': 합계·오늘 개수·다음 스티커까지 남은 하트와 막대, '스티커북 보기'. 알림 배지처럼 힌트라서 못 읽으면(서버에 26번이 없을 때 등) 설명 문장으로 대신하고, 스티커북에서 오류를 보여 준다.
- `/stickers` '우리집 스티커북': 합계, 하트 모으는 법, 스티커 칸(이름·분류·상태). 잠긴 스티커는 모래색 실루엣으로 그린다. 열린 지 7일이 안 된 스티커는 '새로 열림'으로 표시한다.
- 새 스티커가 열려도 알림은 보내지 않는다(임시 가정).
- **완료 직후 안내(S21-G)**: 할 일 완료(목록·상세·단계 화면), 소모품 교체(목록·상세), 만료일 갱신 직후에 `get_sticker_book`을 한 번 읽는다. 결과 문장에 하트 안내를 붙인다(`src/features/stickers/heartNotice.ts`). 명령은 얻은 하트를 돌려주지 않아서, 읽은 값으로 다음처럼 정한다.
  - 오늘 개수가 하루 최대보다 작으면: '가족 하트 +1 (오늘 3/10).'처럼 쓴다. 서버는 `least(기본, 최대 − 오늘)`만큼 주므로, 최대에 못 미쳤다면 기본 개수를 다 받은 것이다.
  - 최대에 닿았으면: '오늘 모을 수 있는 하트 10개를 다 모았어요.'라고 쓴다. 이번 일이 마지막 하트였는지 0개였는지 모르므로, 어느 쪽이든 맞는 문장만 쓴다.
  - 이번 하트로 기준을 넘은 스티커의 기록 시각이 2분 안이면 '새 스티커 '소파'가 열렸어요!'를 더한다.
  - 못 읽으면 아무것도 더하지 않는다. 일은 이미 끝났다.
  - 완료 취소·시작·다른 수정에는 붙이지 않는다.
- 홈 카드는 S21-D부터 '우리집'이라는 이름으로 꾸민 방 그림을 함께 보이고 '꾸미기'로 방을 연다(아래 절).

## 검증

- `scripts/sticker-db.test.mjs`(PGlite, 3개): 앱 목록과 서버 목록, 할 일·반복 회차·교체·갱신의 1회 적립과 재생·중복 거절, 완료 취소 회수, 하루 최대와 날짜 경계, 스티커 기록과 유지, 나만 보기 만료일이 합계 밖으로 새지 않음, 가구 밖·익명·나간 사람·닫힌 가족 공간 차단, 앱 역할의 직접 접근 차단.
- 점검 SQL [S21-C 점검](../supabase/verification/s21c_hearts_stickers_check.sql). 실제 서버 적용·실제 JWT·실기기 화면은 아직 확인하지 않았다.

## 방 꾸미기 (S21-D)

기준: `supabase/migrations/20261216000400_room_stickers.sql`. **2026-12-16 실제 서버에 적용했고 카탈로그 점검을 통과했다(26번 다음).** 실제 JWT·실기기 확인은 남아 있다.

- **방**: 가족 공간마다 방 하나다(임시 가정). 방별 장면과 S06 보관 장소 잇기는 사용자 확인 뒤 정한다.
- **놓기**: 열린 스티커(`get_sticker_book`의 `unlocked`과 같은 기준)만 놓는다. 스티커마다 방에 한 번만 있다. 자리는 방 너비·높이의 백분율(0~100)인 스티커 가운데 점이다. 새로 놓으면 바닥 가운데(50, 70)에 놓인다.
- **옮기기·뒤집기·다시 넣기**: 가족 공간의 활성 구성원 누구나 누구의 스티커든 한다(임시 가정). 본 그대로의 `version`이 맞아야 하고, 다른 가족이 먼저 바꿨으면 `PT409 STICKER_CHANGED`로 거절된다. 다시 넣은 스티커는 다시 놓을 수 있다.
- **기록**: 놓은 사람(`placed_by`)과 마지막으로 바꾼 사람(`updated_by`)을 남긴다. 나간 사람이 놓은 스티커는 그대로 남고, 계정이 삭제되면 두 열이 비워져 '탈퇴한 구성원'으로 보인다(외래 키 `on delete set null`).
- 하트가 줄어 기준 아래가 돼도 열린 스티커는 닫히지 않으므로, 방에 놓인 스티커도 그대로 있다.

| 명령 | 내용 |
| --- | --- |
| `place_sticker(request, household, sticker, x, y)` | 놓는다. 모르는 스티커·범위 밖 자리 `22023`, 잠긴 스티커 `PT409 STICKER_LOCKED`, 이미 있으면 `PT409 ALREADY_PLACED`. 영수증 `{household_id, sticker_id, x, y, flipped, version}` |
| `move_sticker(request, household, sticker, expected_version, x, y, flipped)` | 옮기거나 뒤집는다. 없으면 `PT404`, 바뀌었으면 `PT409 STICKER_CHANGED` |
| `remove_sticker(request, household, sticker, expected_version)` | 스티커북에 다시 넣는다. 영수증 `{household_id, sticker_id, removed: true}` |
| `list_room_stickers(household)` | 놓인 스티커, 먼저 놓은 순서(나중 것이 위에 그려진다). 구성원이 아니면 `42501 NOT_MEMBER` |

- 세 명령은 다른 명령처럼 가족 공간 행을 잠그고, 같은 요청 ID를 다시 보내면 첫 영수증을 돌려준다. 가족 밖·나간 사람·닫힌 가족 공간은 `42501`이다. 표 `zipmori_private.room_stickers`에는 앱 권한이 없다.
- **앱**: `/room` '우리집 꾸미기'(홈 카드의 '꾸미기', 스티커북의 '우리집 꾸미기'). 방에서 스티커를 누르면 고른 스티커 칸이 열리고 위·아래·왼쪽·오른쪽(10%씩)·좌우 뒤집기·스티커북에 다시 넣기 버튼이 있다. 화면 읽기는 스티커마다 '이름, 자리(왼쪽 위 등), 놓은 사람'을 읽는다. 홈 카드의 방 그림은 놓인 스티커 이름을 한 문장으로 읽는 그림이다. 방을 못 읽으면(서버에 27번이 없을 때 등) 홈에서는 그림을 빼고, 꾸미기 화면에서 오류와 다시 불러오기를 보인다.
- **검증**: `scripts/room-db.test.mjs`(PGlite, 2개): 놓기·재생·중복·잠김·범위, 다른 가족의 스티커 옮기기와 오래된 화면 거절, 다시 넣기와 다시 놓기, 하트가 줄어도 남음, 가구 밖·익명·직접 접근 차단, 나간 사람의 스티커와 계정 삭제 뒤 비워진 사람 열, 닫힌 가족 공간. 점검 SQL [S21-D 점검](../supabase/verification/s21d_room_sticker_check.sql). 실제 서버·실기기는 아직 확인하지 않았다.

## 표의 RLS (S21-E)

기준: `supabase/migrations/20261216000500_sticker_tables_rls.sql`. **2026-12-16 실제 서버에 적용했고(27번 다음) 카탈로그 점검을 통과했다([배포 절차](RELEASE.md) 2절 28번 적용 기록).**

- 26·27번은 이 문서의 네 표(`stickers`·`heart_awards`·`household_stickers`·`room_stickers`)를 RLS 없이 만들었다. 앱 역할의 권한은 모두 회수했으므로 그때도 직접 읽을 길은 없었다. 2026-12-16 서버 적용 뒤 읽기 전용 조회로 발견했다.
- 28번은 네 표에 다른 `zipmori_private` 표처럼 RLS를 켜고 정책은 두지 않는다. 그러면 나중에 표 권한을 실수로 주어도 앱 역할에는 행이 보이지 않는다.
- 명령과 트리거는 표 소유자로 읽고 쓰므로 그대로 동작한다. 앱 동작과 응답 형식은 바뀌지 않는다.
- **검증**: `scripts/sticker-rls-db.test.mjs`(PGlite, 2개).
  - 28번 전에는 실수로 준 SELECT 권한만으로 다른 가족의 하트·방 행이 보인다. 28번 뒤에는 0행이다.
  - 같은 가족의 스티커북·방·옮기기·하트 적립은 그대로다.
  - 모든 `zipmori_private` 표의 RLS가 켜져 있다.
- **점검 SQL**: [S21-E 점검](../supabase/verification/s21e_sticker_rls_check.sql)은 네 표가 RLS를 켜고 정책이 없는지, `zipmori_private`의 다른 표도 모두 RLS를 켰는지, 이력을 본다. 앞으로 RLS 없이 만든 비공개 표도 이 점검이 false로 잡는다.
