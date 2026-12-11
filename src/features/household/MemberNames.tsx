import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { listMemberProfiles } from '@/features/profile/profile';
import { useHousehold } from './HouseholdProvider';

const empty: ReadonlyMap<string, string> = new Map();
const MemberNamesContext = createContext<ReadonlyMap<string, string>>(empty);
const MemberPhotosContext = createContext<ReadonlyMap<string, string>>(empty);
const ReloadContext = createContext<() => void>(() => undefined);

/**
 * S18: nicknames of the active members of the household in use, read again whenever the household list is
 * (selection, foreground), with their photo paths. Until they arrive, or if they cannot be read, members keep their fallback labels.
 */
export function MemberNamesProvider({ children }: { children: ReactNode }) {
  const { selected, revision } = useHousehold();
  const householdId = selected?.id ?? '';
  const [loaded, setLoaded] = useState<{ householdId: string; names: ReadonlyMap<string, string>; photos: ReadonlyMap<string, string> } | null>(null);
  const [asked, setAsked] = useState(0);
  const reload = useCallback(() => setAsked((value) => value + 1), []);
  useEffect(() => {
    if (!householdId) return;
    let active = true;
    listMemberProfiles(householdId).then((rows) => {
      if (active) setLoaded({
        householdId,
        names: new Map(rows.flatMap((row) => (row.display_name ? [[row.user_id, row.display_name] as const] : []))),
        photos: new Map(rows.flatMap((row) => (row.avatar_path ? [[row.user_id, row.avatar_path] as const] : []))),
      });
    }, () => undefined);
    return () => { active = false; };
  }, [householdId, revision, asked]);
  const current = loaded && loaded.householdId === householdId ? loaded : null;
  return <ReloadContext.Provider value={reload}>
    <MemberNamesContext.Provider value={current?.names ?? empty}>
      <MemberPhotosContext.Provider value={current?.photos ?? empty}>{children}</MemberPhotosContext.Provider>
    </MemberNamesContext.Provider>
  </ReloadContext.Provider>;
}

/** Pass to `memberLabel(userId, me, names)`. */
export const useMemberNames = () => useContext(MemberNamesContext);

/** FAM001_ProfileImage: each member's current photo path (storage path, signed when shown). */
export const useMemberPhotos = () => useContext(MemberPhotosContext);

/** Reads the names again, e.g. after this account saves a new nickname (SET-001). */
export const useReloadMemberNames = () => useContext(ReloadContext);
