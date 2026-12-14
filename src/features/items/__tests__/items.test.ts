import { supabase } from '@/lib/supabase';
import {
  createItem, createItemsInBox, defaultItemFilters, hasBatchErrors, isUnusableBoxError, parseItemNames, repeatedNames, validateBatch, deleteItem, emptyItemDraft, getItem, isCalendarDate, isMissingPlaceError, isStaleItemError,
  itemErrorMessage, listItems, moveItem, parseTags, updateItem, validateItemDraft, verifyItemLocation, type ItemSummary,
} from '../items';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));

const place = { id: 'room', trail: [{ id: 'room', name: '작은 방' }] };
const summary = (id: string, name: string, updatedAt = '2026-12-11T01:00:00.123456+00:00'): ItemSummary => ({
  id, location_id: 'room', name, category: 'OTHER', quantity: 1, tags: [], version: 1, updated_at: updatedAt,
  location_path: place.trail, total_count: 60,
});

beforeEach(() => jest.mocked(supabase!.rpc).mockReset());

test('TC-004: only a name and a location are required; optional fields are checked as the server does', () => {
  expect(validateItemDraft(emptyItemDraft, null)).toEqual({
    name: '물건 이름은 1~100자로 입력해 주세요.', location: '보관 장소를 선택해 주세요.',
  });
  expect(validateItemDraft({ ...emptyItemDraft, name: '여권' }, place)).toEqual({});
  // 100 emoji are 200 UTF-16 units but 100 characters for PostgreSQL.
  expect(validateItemDraft({ ...emptyItemDraft, name: '📦'.repeat(100), tags: Array.from({ length: 10 }, (_, i) => `t${i}`).join(',') }, place)).toEqual({});
  expect(validateItemDraft({
    ...emptyItemDraft, name: '📦'.repeat(101), quantity: '1000000', brand: '가'.repeat(101), modelName: '가'.repeat(101),
    description: '가'.repeat(1001), purchaseDate: '2026-02-30', tags: Array.from({ length: 11 }, (_, i) => `t${i}`).join(','),
  }, place)).toEqual({
    name: '물건 이름은 1~100자로 입력해 주세요.', quantity: '수량은 0~999999 사이의 숫자로 입력해 주세요.',
    brand: '브랜드는 100자 이하로 입력해 주세요.', modelName: '모델명은 100자 이하로 입력해 주세요.',
    description: '메모는 1000자 이하로 입력해 주세요.', purchaseDate: '구매일은 2026-03-01처럼 실제 날짜로 입력해 주세요.',
    tags: '태그는 10개까지 입력할 수 있어요.',
  });
  expect(validateItemDraft({ ...emptyItemDraft, name: '물건', quantity: '-1', tags: '가'.repeat(31) }, place)).toEqual({
    quantity: '수량은 0~999999 사이의 숫자로 입력해 주세요.', tags: '태그는 하나에 30자 이하로 입력해 주세요.',
  });
  expect(validateItemDraft({ ...emptyItemDraft, name: '물건', quantity: '0' }, place)).toEqual({});
});

test('tags and dates are normalised like the server', () => {
  expect(parseTags(' 겨울 , ,겨울, Kitchen, kitchen ,여행')).toEqual(['겨울', 'Kitchen', '여행']);
  expect(parseTags('')).toEqual([]);
  expect(isCalendarDate('2024-02-29')).toBe(true);
  expect(isCalendarDate('2026-02-29')).toBe(false);
  expect(isCalendarDate('2026-3-1')).toBe(false);
  expect(isCalendarDate('1899-12-31')).toBe(false);
});

test('commands send trimmed values, numbers, nulls and the supplied request UUID', async () => {
  jest.mocked(supabase!.rpc).mockResolvedValue({ data: { household_id: 'home', item_id: 'item', version: 1 }, error: null } as never);
  const draft = {
    ...emptyItemDraft, householdId: 'home', locationId: 'room', name: ' 여권 ', quantity: ' 2 ', brand: '  ', tags: ' 서류, 여행 ,서류',
    purchaseDate: ' 2026-03-01 ',
  };
  await createItem(draft, 'same-request');
  const fields = {
    p_location_id: 'room', p_name: '여권', p_category: 'OTHER', p_quantity: 2, p_description: null, p_brand: null,
    p_model_name: null, p_purchase_date: '2026-03-01', p_tags: ['서류', '여행'],
  };
  expect(supabase!.rpc).toHaveBeenLastCalledWith('create_item', { p_request_id: 'same-request', p_household_id: 'home', ...fields });

  await updateItem({ ...draft, itemId: 'item', expectedVersion: 3 }, 'edit');
  expect(supabase!.rpc).toHaveBeenLastCalledWith('update_item', {
    p_request_id: 'edit', p_household_id: 'home', p_item_id: 'item', p_expected_version: 3, ...fields,
  });
  await moveItem({ householdId: 'home', itemId: 'item', expectedVersion: 4, locationId: 'box' }, 'move');
  expect(supabase!.rpc).toHaveBeenLastCalledWith('move_item', {
    p_request_id: 'move', p_household_id: 'home', p_item_id: 'item', p_expected_version: 4, p_location_id: 'box',
  });
  await verifyItemLocation({ householdId: 'home', itemId: 'item', locationId: 'box' }, 'verify');
  expect(supabase!.rpc).toHaveBeenLastCalledWith('verify_item_location', {
    p_request_id: 'verify', p_household_id: 'home', p_item_id: 'item', p_expected_location_id: 'box',
  });
  await deleteItem({ householdId: 'home', itemId: 'item', expectedVersion: 5 }, 'remove');
  expect(supabase!.rpc).toHaveBeenLastCalledWith('delete_item', {
    p_request_id: 'remove', p_household_id: 'home', p_item_id: 'item', p_expected_version: 5,
  });
});

test('lists send filters and continue after the last row of a full page in the chosen order', async () => {
  const full = Array.from({ length: 50 }, (_, index) => summary(`id-${index}`, `물건 ${index}`));
  jest.mocked(supabase!.rpc)
    .mockResolvedValueOnce({ data: full, error: null } as never)
    .mockResolvedValueOnce({ data: full, error: null } as never)
    .mockResolvedValueOnce({ data: [summary('last', '마지막')], error: null } as never);
  const recent = await listItems({ householdId: 'home', filters: defaultItemFilters });
  expect(supabase!.rpc).toHaveBeenLastCalledWith('list_items', {
    p_household_id: 'home', p_query: null, p_category: null, p_location_id: null, p_include_children: true, p_sort: 'UPDATED',
    p_after_updated_at: null, p_after_name: null, p_after_id: null, p_limit: 50,
  });
  expect(recent.next).toEqual({ updatedAt: '2026-12-11T01:00:00.123456+00:00', name: null, id: 'id-49' });

  const filters = { query: ' 여권 ', category: 'DOCUMENT' as const, location: place, includeChildren: false, sort: 'NAME' as const };
  const byName = await listItems({ householdId: 'home', filters });
  expect(byName.next).toEqual({ updatedAt: null, name: '물건 49', id: 'id-49' });
  const last = await listItems({ householdId: 'home', filters, after: byName.next });
  expect(supabase!.rpc).toHaveBeenLastCalledWith('list_items', {
    p_household_id: 'home', p_query: '여권', p_category: 'DOCUMENT', p_location_id: 'room', p_include_children: false, p_sort: 'NAME',
    p_after_updated_at: null, p_after_name: '물건 49', p_after_id: 'id-49', p_limit: 50,
  });
  expect(last.next).toBeNull();
});

test('a missing item and server errors become safe Korean messages', async () => {
  jest.mocked(supabase!.rpc).mockResolvedValueOnce({ data: [], error: null } as never);
  const missing = await getItem('home', 'gone').catch((error: unknown) => error);
  expect(missing).toEqual({ code: 'PT404', message: 'NOT_FOUND' });
  expect(isStaleItemError(missing)).toBe(true);

  const gonePlace = { code: 'PT404', message: 'LOCATION_NOT_FOUND' };
  expect(itemErrorMessage(gonePlace)).toContain('장소를 다시 선택');
  expect(isStaleItemError(gonePlace)).toBe(false);
  expect(isMissingPlaceError(gonePlace)).toBe(true);
  expect(itemErrorMessage({ code: '22023', message: 'LOCATION_REQUIRED' })).toBe('보관 장소를 선택해 주세요.');
  expect(itemErrorMessage({ code: 'PT409', message: 'ITEM_MOVED' })).toContain('방금 이 물건을 옮겼어요');
  expect(itemErrorMessage({ code: 'PT409', message: 'ITEM_CHANGED' })).toContain('최신 내용');
  expect(itemErrorMessage({ code: '42501', message: 'FORBIDDEN' })).toContain('권한');
  expect(itemErrorMessage(new TypeError('Network request failed'))).toBe('네트워크를 확인하고 다시 시도해 주세요.');
  expect(itemErrorMessage({ code: 'PGRST202', message: 'Could not find the function public.list_items' })).toBe('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.');
  expect(itemErrorMessage({ code: 'XX000', message: 'internal detail' })).not.toContain('internal');
});

test('ITM-004: lines become names without blanks; 0, 1, 50 and 51 names and long rows are checked like the server', () => {
  expect(parseItemNames('  양말 \r\n\n 장갑\n   \n목도리  ')).toEqual(['양말', '장갑', '목도리']);
  expect(parseItemNames(' \n\n')).toEqual([]);
  const box = { id: 'box', trail: [{ id: 'box', name: '상자' }] };
  const names = (n: number) => Array.from({ length: n }, (_, i) => `물건 ${i + 1}`);
  expect(validateBatch([], box)).toEqual({ names: '등록할 물건 이름을 한 줄에 하나씩 입력해 주세요.', rows: {} });
  expect(hasBatchErrors(validateBatch(names(1), box))).toBe(false);
  expect(hasBatchErrors(validateBatch(names(50), box))).toBe(false);
  expect(validateBatch(names(51), box).names).toBe('한 번에 50개까지 등록할 수 있어요. 지금 51개예요.');
  expect(validateBatch(['📦'.repeat(100), '📦'.repeat(101), ' '], null)).toEqual({
    box: '물건을 담을 상자를 선택해 주세요.',
    rows: { 1: '물건 이름은 1~100자로 입력해 주세요.', 2: '물건 이름은 1~100자로 입력해 주세요.' },
  });
  expect(repeatedNames(['양말', ' 양말', '장갑', 'Cap', 'cap'])).toEqual(['양말', 'Cap', 'cap']);
});

test('ITM004_BTN_SaveAll sends every trimmed name in one command and maps batch errors', async () => {
  const receipt = { household_id: 'home', location_id: 'box', count: 2, item_ids: ['a', 'b'] };
  jest.mocked(supabase!.rpc).mockResolvedValueOnce({ data: receipt, error: null } as never);
  await expect(createItemsInBox({ householdId: 'home', locationId: 'box', names: [' 양말 ', '장갑'], category: 'CLOTHING' }, 'batch-request'))
    .resolves.toEqual(receipt);
  expect(supabase!.rpc).toHaveBeenCalledWith('create_items_in_box', {
    p_request_id: 'batch-request', p_household_id: 'home', p_location_id: 'box', p_names: ['양말', '장갑'], p_category: 'CLOTHING',
  });
  jest.mocked(supabase!.rpc).mockResolvedValueOnce({ data: null, error: { code: '22023', message: 'BATCH_TOO_LARGE' } } as never);
  await expect(createItemsInBox({ householdId: 'home', locationId: 'box', names: ['x'], category: 'OTHER' }, 'r')).rejects.toEqual({ code: '22023', message: 'BATCH_TOO_LARGE' });
  expect(itemErrorMessage({ code: '22023', message: 'BATCH_TOO_LARGE' })).toBe('한 번에 50개까지 등록할 수 있어요.');
  expect(itemErrorMessage({ code: '22023', message: 'BATCH_EMPTY' })).toBe('등록할 물건 이름을 한 줄에 하나씩 입력해 주세요.');
  expect(itemErrorMessage({ code: '22023', message: 'BOX_REQUIRED' })).toBe('상자 유형의 장소에만 한꺼번에 등록할 수 있어요. 상자를 다시 골라 주세요.');
  expect([{ message: 'BOX_REQUIRED' }, { message: 'LOCATION_NOT_FOUND' }, { code: 'PT409', message: 'CONFLICT' }].map(isUnusableBoxError))
    .toEqual([true, true, false]);
});
