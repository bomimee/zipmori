# 냉장고 계약 (S24-B)

기준: [44번 마이그레이션](../supabase/migrations/20261228000200_fridge.sql), 소비기한 알림은 [45번](../supabase/migrations/20261228000300_fridge_alerts.sql). 결정은 [결정 기록](DECISIONS.md) S24-B 절에 있다.

가족 공간마다 냉장고가 하나 있다. 가족 누구나 무엇이 어느 칸에 있는지 적고, 소비기한은 원할 때만 넣는다. 장보기에서 산 것은 다시 적지 않고 옮겨 넣고, 다 먹은 것은 원하면 장보기에 다시 적는다. 냉장고는 하트를 주지 않고 활동 기록에 남지 않으며, 누가 넣었는지도 적지 않는다.

## 데이터

| 이름 | 내용 |
| --- | --- |
| `zipmori_private.fridge_items` | 가구, 이름(`title`), 칸(`place`), 소비기한(`use_by`, 없으면 null), 버전, 넣은 시각. 사람을 가리키는 열은 없다 |
| 제약 | 이름은 앞뒤 공백이 없는 한 줄 1~60자(`fridge_items_title_check`, 장보기와 같은 규칙). 칸은 `FRIDGE`(냉장)·`FREEZER`(냉동)·`PANTRY`(실온)(`fridge_items_place_check`). 소비기한은 2000-01-01~2100-12-31(`fridge_items_use_by_check`) |
| 인덱스 | `fridge_items_household`: 가구와 소비기한 |
| 외래 키 | 가구(`on delete cascade`) |
| `shopping_items.stored_at` | 장보기의 산 줄을 냉장고에 넣은 시각. **산 시각보다 앞서면 넣지 않은 것으로 본다**: 되돌렸다가 다시 산 줄은 다시 넣을 수 있다 |

표는 RLS가 켜져 있고 모든 역할의 권한을 뺐다. 읽기와 쓰기는 아래 함수로만 한다.

## 명령

모두 로그인한 계정만 부른다(`authenticated`, DEFINER, `search_path=''`). `anon`·`service_role`은 부르지 못한다. 가구의 활성 구성원이면 역할과 상관없이 누구나 쓴다.

| 명령 | 내용 |
| --- | --- |
| `add_fridge_item(request_id, household_id, title, place, use_by, shopping_item_id)` | 냉장고에 넣는다. `shopping_item_id`를 주면 장보기의 그 산 줄에서 온 것이고, 그 줄에 넣은 시각을 적는다. 이름은 고쳐 보내도 된다(줄의 이름은 그대로). 답: `{household_id, id, title, place, use_by, version}` |
| `update_fridge_item(request_id, household_id, item_id, expected_version, title, place, use_by)` | 이름·칸·소비기한을 고친다. 본 버전과 같을 때만 고치고 버전을 1 올린다. `use_by`가 null이면 소비기한을 지운다. 답은 위와 같다 |
| `finish_fridge_item(request_id, household_id, item_id, buy_again)` | 냉장고에서 뺀다(다 먹음, 버림, 잘못 적음). `buy_again`이면 같은 트랜잭션에서 이름을 장보기에 적는다. 답: `{household_id, id, finished: true, shopping}`. `shopping`은 적었으면 `ADDED`, 같은 이름이 이미 살 것에 있으면 `ALREADY`, 적지 않기로 했으면 null이다 |
| `get_fridge(household_id)` | `{items: [{id, title, place, use_by, days_left, version}]}`. 소비기한이 이른 순, 없는 것은 그 뒤에 넣은 순, 같으면 id 순. `days_left`는 가구의 오늘(Asia/Seoul)부터 센 날수이고 지났으면 음수다 |

`get_shopping_list`는 44번이 다시 만든다. '산 것'의 적은 줄마다 `stored`(냉장고에 넣었는지)가 더해지고, 소모품 표시는 null이다. 나머지는 그대로다([장보기 계약](SHOPPING_DB.md)).

거절:

| 코드 | 뜻 |
| --- | --- |
| `PT409 NOT_BOUGHT` | 그 줄은 산 것이 아니다(다른 가족이 되돌림) |
| `PT409 ALREADY_STORED` | 이번에 산 것을 이미 넣었다 |
| `PT409 FRIDGE_FULL` | 200개다 |
| `PT409 FRIDGE_ITEM_CHANGED` | 본 버전과 다르다(다른 가족이 먼저 고침) |
| `PT409 LIST_FULL` | 장보기에 적으려는데 살 것이 100개다. **아무것도 바뀌지 않아** 냉장고에 그대로 남는다 |
| `PT404 NOT_FOUND` | 없는 것, 다른 가구의 것, 소모품 표시 |
| `42501 FORBIDDEN` | 이 가구의 구성원이 아님(나간 사람, 닫힌 가족 공간 포함). `get_fridge`는 `42501 NOT_MEMBER` |
| `PT409 CONFLICT` | 같은 요청 UUID를 다른 내용으로 다시 씀 |
| `22023 VALIDATION_ERROR` | 빈 값, 규칙에 맞지 않는 이름·칸·날짜 |
| `28000 UNAUTHENTICATED` | 로그인하지 않음 |

같은 요청과 동시 요청:

- 같은 요청 UUID를 같은 내용으로 다시 보내면 처음 답을 그대로 돌려준다(P-08).
- 세 명령은 장보기 명령과 같은 가구 행을 잠그고 차례로 돈다. 두 사람이 같은 산 줄을 동시에 넣으면 한 사람은 `ALREADY_STORED`, 같은 것을 동시에 빼면 한 사람은 `NOT_FOUND`를 받는다.
- 이름은 겹쳐도 된다. 우유 두 팩의 소비기한이 다를 수 있다.

## 소비기한 알림 (S24-B-B)

가족 공간의 시계로 오전 9시가 지나면 하루에 한 번 냉장고를 보고, 소비기한이 **오늘인 것**과 **3일 뒤인 것**을 가족에게 알린다. 음식마다가 아니라 날짜마다 하나라서, 한 사람이 하루에 받는 것은 많아야 둘이다.

| 이름 | 내용 |
| --- | --- |
| 알림 종류 `FRIDGE` | `due_on`이 소비기한, `days_before`가 0 또는 3이다. 가리키는 원본·예약·활동·고마워요가 없다(`notifications_source`). 가구·받는 사람·날짜·며칠 전마다 하나다(`notifications_one_fridge_notice`) |
| `zipmori_private.fridge_days` | 가구마다 마지막으로 본 날(`looked_on`)과 시각. 알릴 것이 없었어도 적는다. 사람은 적지 않는다. RLS가 켜져 있고 모든 역할의 권한을 뺐다 |
| `queue_fridge_alerts(p_now, p_limit)` | worker의 단계(`service_role`만). 닫히지 않았고 오늘 아직 보지 않은 가구를 `p_limit`개까지 잡아, 받을 사람마다 알림함 행과 푸시 작업을 같은 트랜잭션에서 만들고 본 날을 적는다. 답은 가구마다 `SENT` 또는 `EMPTY`와 받은 사람 |
| `zipmori_private.fridge_due_title(household, day)` | 그 날짜의 것이 지금 무엇인지: '우유', 여럿이면 먼저 넣은 것부터 '우유 외 1개', 없으면 null. 로그인한 사람에게는 자기 가구의 것만 답한다 |

- **받는 사람**: 그때의 활성 구성원 모두. 스위치는 만료일·생일과 같은 `deadline_enabled`이고, 푸시 스위치와 방해금지도 그대로 따른다.
- **푸시가 나갈 때 다시 본다**(`claim_push_jobs`): 그 날짜의 것이 이제 없으면 보내지 않고(`SOURCE_CHANGED`), 방해금지로 다음 날까지 밀리면 '오늘'이라는 말이 틀리므로 보내지 않는다(`STALE`). 이름은 보내는 때의 것이다.
- **푸시 문구**: 제목 '소비기한 알림', 내용 '오늘이 소비기한이에요: 우유 외 1개' 또는 '소비기한이 3일 남았어요: 김치'. 누르면 냉장고가 열린다.
- **알림함**: 첫 줄은 그 날짜의 것이 지금 무엇인지다. 다 먹었거나 날짜를 바꿨으면 '이 날짜의 음식이 이제 없어요'다. 미루기와 바로 완료는 없다(`22023 NOT_SNOOZABLE`).
- **하지 않는 것**: 9시가 지난 뒤에 넣거나 날짜를 바꾼 것은 그날 알리지 않는다. worker가 하루 내내 멈춘 날의 알림은 다음 날 만들지 않는다. 지난 것을 날마다 다시 알리지 않는다.
- **두 번 만들지 않는 것**: 가구 행을 잠그고(`skip locked`) 본 날을 적으므로 worker 둘이 함께 돌아도 한 번이다. 겹쳐도 고유 인덱스가 막는다.

## 계정과 가구

- **나간 사람, 탈퇴한 사람**: 넣은 사람을 적지 않으므로 바뀌는 것이 없다. 요청 기록의 답에도 사람이 없다.
- **아무도 열 수 없게 된 가구**: 읽을 수 없고, 가구 정리가 그 가구의 것을 모두 지운다.
- **장보기 줄이 지워질 때**: 냉장고의 것은 줄을 가리키지 않으므로 그대로 남는다. 산 줄을 살 것으로 되돌려도 냉장고의 것은 남는다.

## 앱

`src/features/fridge/`. 장보기 탭(`src/features/shopping/ShoppingScreen.tsx`) 위쪽의 '🛒 살 것 / 🧊 냉장고'로 오간다. 어느 쪽인지는 주소에 있다: `/shopping`, `/shopping?view=fridge`. 소비기한 알림은 같은 냉장고를 따로 쌓이는 화면 `/fridge`(`app/fridge.tsx`)로 연다. 알림함에서 탭을 열면 탭 묶음이 하나 더 쌓여, 뒤로 가도 알림함으로 돌아오지 못한다.

- **넣기**(`FridgeView`): 맨 위 칸에 이름을 적으면 그 아래에 칸(냉장·냉동·실온)과 '＋ 소비기한 넣기 (선택)'이 나온다. 칸은 냉장으로 시작하고, 넣은 뒤에는 마지막에 고른 칸이 남는다. 소비기한은 다음 것을 적을 때 비워진다. 날짜는 빠른 선택(내일·3일 뒤·일주일 뒤·한 달 뒤)이나 달력으로 고른다.
- **목록**: '냉장고에 있는 것 N개'. 소비기한이 가까운 것이 위다. 둘째 줄은 '냉장 · 1월 7일 (목)까지 · D-3'이고, 3일 앞부터 지난 것까지는 경고색이다. 칸이 둘 이상이면 칸으로 걸러 볼 수 있다.
- **고치기**: 줄을 누르면 그 아래에 이름·칸·소비기한을 고치는 칸과 '냉장고에서 지우기'가 열린다. 다른 가족이 먼저 고쳤으면 알리고 목록을 다시 읽되 쓴 것은 남긴다.
- **다 먹었어요**: 줄 옆 버튼을 누르면 '장보기에 다시 적을까요?'를 묻는다. '장보기에 적기'와 '적지 않기'는 모두 냉장고에서 빼고, '취소'는 그대로 둔다.
- **장보기에서 넣기**(`ShoppingListView`): '산 것'의 적은 줄 가운데 아직 넣지 않은 것 아래에 '냉장고에 넣기'가 있다. 누르면 이름이 채워진 칸이 열린다. 넣으면 줄에 '냉장고에 넣음'이 붙고 버튼이 사라진다.
- 명령은 한 번에 하나이고, 답이 오면 화면에 바로 보인 뒤 목록을 다시 읽는다. 실패는 누른 줄 아래에 뜬다. 장보기와 같은 규칙이라 `src/shared/rowCommands.ts`로 함께 쓴다.

## 서버 적용 전 조건

운영 적용은 건마다 사용자 승인을 받는다.

1. **43번 다음에 적용한다.** LF 원문이어야 한다. 함수 재배포는 필요 없다.
2. [S24-B-A 점검](../supabase/verification/s24ba_fridge_check.sql)이 `s24ba_catalog_ok=true`인지 보고, 앞 단계의 점검도 다시 실행한다.

- 44번은 표 하나, 열 하나, 함수 다섯을 더하고 `get_shopping_list`를 다시 만든다. 있던 데이터는 바꾸지 않는다. 최근 7일 안에 산 줄은 적용한 뒤 바로 넣을 수 있다.
- 옛 앱은 `stored`를 읽지 않으므로 그대로 돈다.
- 44번이 없는 서버에 새 앱이 붙으면 '냉장고에 넣기'가 보이지 않고, 냉장고는 '서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.'를 보인다. 장보기는 그대로 쓴다.

소비기한 알림(45번):

1. **44번 다음에 적용한다.** LF 원문이어야 한다.
2. [S24-B-B 점검](../supabase/verification/s24bb_fridge_alerts_check.sql)이 `s24bb_catalog_ok=true`인지 보고, 앞 단계의 점검도 다시 실행한다.
3. **`notification-worker`를 다시 배포해야 알림이 나간다.** 순서는 어느 쪽이 먼저여도 된다. 45번이 없는 서버의 새 worker는 냉장고 단계만 건너뛰고(`fridge.unavailable`) 나머지는 그대로 돈다. 45번만 있고 worker가 옛것이면 아무 알림도 만들어지지 않는다.

- 45번은 표 하나와 함수 둘을 더하고, 알림의 제약 둘과 함수 여섯(`notification_readable`·`wants_notification`·`notification_source_state`·`list_notifications`·`snooze_notification`·`claim_push_jobs`)을 다시 만든다. 있던 알림은 바꾸지 않는다.
- 배포한 날에는 9시가 지났으면 바로 그날의 냉장고를 본다. 적용 전부터 있던 음식도 오늘이나 3일 뒤가 소비기한이면 알린다.

## 검증

- DB: `scripts/fridge-db.test.mjs`(PGlite, 8개), `scripts/fridge-alert-db.test.mjs`(10개), `scripts/shopping-db.test.mjs`의 `stored`. 점검 SQL: [S24-B-A 점검](../supabase/verification/s24ba_fridge_check.sql), [S24-B-B 점검](../supabase/verification/s24bb_fridge_alerts_check.sql).
- 앱: `src/features/fridge/__tests__/`, `src/features/shopping/__tests__/`의 S24-B 항목, `src/features/notifications/__tests__/`의 S24-B-B 항목.
- 확인하지 못한 것: 실제 서버의 오전 9시 발송, 실기기에 푸시가 오는 것, worker 둘이 같은 가구를 동시에 잡는 것(PGlite는 연결이 하나다).
- 결과와 남은 확인은 [상태 파일](../PROJECT_STATE.md)을 따른다.
