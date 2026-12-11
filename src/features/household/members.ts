import type { HouseholdMember } from './household';

/** How a member is named until profiles exist: '나' or the first 8 characters of their account id. */
export const memberLabel = (userId: string | null, actorId: string | undefined) =>
  !userId ? '알 수 없는 구성원' : userId === actorId ? '나' : `구성원 ${userId.slice(0, 8)}`;

/** Active members with the signed-in member first, the rest in joining order. */
export const orderMembers = (members: readonly HouseholdMember[], actorId: string | undefined) =>
  [...members].sort((a, b) => Number(b.user_id === actorId) - Number(a.user_id === actorId));
