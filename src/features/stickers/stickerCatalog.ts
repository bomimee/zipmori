// S21-C: the stickers a household unlocks with hearts. The server keeps the same ids and the hearts each needs
// (supabase/migrations/20261216000300_hearts_stickers.sql); the app keeps the names and the drawings.
export type StickerKind = 'FURNITURE' | 'STORAGE' | 'DECOR';

export const stickerKinds: Record<StickerKind, string> = { FURNITURE: '가구', STORAGE: '보관', DECOR: '소품' };

export const stickerCatalog = [
  { id: 'plant', name: '화분', kind: 'DECOR' },
  { id: 'frame', name: '액자', kind: 'DECOR' },
  { id: 'lamp', name: '스탠드', kind: 'FURNITURE' },
  { id: 'sofa', name: '소파', kind: 'FURNITURE' },
  { id: 'bookshelf', name: '책장', kind: 'STORAGE' },
  { id: 'cat', name: '고양이', kind: 'DECOR' },
  { id: 'drawer', name: '서랍장', kind: 'STORAGE' },
  { id: 'rug', name: '러그', kind: 'DECOR' },
  { id: 'clock', name: '벽시계', kind: 'DECOR' },
  { id: 'table', name: '식탁', kind: 'FURNITURE' },
  { id: 'fireplace', name: '벽난로', kind: 'FURNITURE' },
  { id: 'tree', name: '트리', kind: 'DECOR' },
] as const satisfies readonly { id: string; name: string; kind: StickerKind }[];

export type StickerId = (typeof stickerCatalog)[number]['id'];

/** How the household earns hearts, as the user confirmed on 2026-12-16; the server holds the same values. */
export const heartRules = [
  { source: 'TASK', label: '할 일 완료', hearts: 1 },
  { source: 'CONSUMABLE', label: '소모품 교체', hearts: 2 },
  { source: 'DEADLINE', label: '만료일 갱신', hearts: 2 },
] as const;

export type HeartSource = (typeof heartRules)[number]['source'];
