/**
 * S21-B: the parts of a character avatar and their choices. The database accepts exactly these
 * (zipmori_private.valid_avatar_style); scripts/member-avatar-db.test.mjs keeps the two lists in step. No imports, so
 * Node can read this file in that test.
 */
export const avatarParts = {
  hair: [
    { value: 'short', label: '짧은 머리' }, { value: 'long', label: '긴 머리' }, { value: 'bun', label: '올림머리' },
    { value: 'spiky', label: '삐죽머리' }, { value: 'bob', label: '단발' },
  ],
  hair_color: [
    { value: 'black', label: '검정', color: '#1F1A17' }, { value: 'brown', label: '흑갈색', color: '#4A2E24' },
    { value: 'chestnut', label: '밤색', color: '#6B3A2A' }, { value: 'ash', label: '잿빛', color: '#8A7F76' },
    { value: 'ginger', label: '주황', color: '#B5652F' },
  ],
  skin: [
    { value: 'fair', label: '밝은', color: '#F8DCC6' }, { value: 'light', label: '연한', color: '#F6D7BF' },
    { value: 'warm', label: '따뜻한', color: '#EFC9A8' }, { value: 'tan', label: '그을린', color: '#D9A77E' },
    { value: 'deep', label: '짙은', color: '#A8714B' },
  ],
  outfit: [
    { value: 'terracotta', label: '테라코타', color: '#C8643B', tint: '#F6DCCF' },
    { value: 'sage', label: '세이지', color: '#7A9A7E', tint: '#DDE7D8' },
    { value: 'mustard', label: '겨자', color: '#D9A441', tint: '#F6E6BF' },
    { value: 'sky', label: '하늘', color: '#7FA8BF', tint: '#D6E2E6' },
    { value: 'plum', label: '자두', color: '#9B6B8F', tint: '#EBDCE6' },
  ],
  accessory: [
    { value: 'none', label: '없음' }, { value: 'ribbon', label: '리본' }, { value: 'glasses', label: '안경' },
    { value: 'cap', label: '모자' }, { value: 'flower', label: '꽃' },
  ],
} as const;

export type AvatarPart = keyof typeof avatarParts;
export type AvatarStyle = { [P in AvatarPart]: (typeof avatarParts)[P][number]['value'] };
export const avatarPartNames: readonly AvatarPart[] = ['hair', 'hair_color', 'skin', 'outfit', 'accessory'];
