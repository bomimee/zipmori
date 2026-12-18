import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { defaultAvatarStyle, listMemberAvatars } from '@/features/avatar/avatars';
import type { AvatarStyle } from '@/features/avatar/avatarOptions';
import { listMemberProfiles, profilePhotoUrl } from '@/features/profile/profile';
import { useHousehold } from './HouseholdProvider';

const empty: ReadonlyMap<string, string> = new Map();
const MemberNamesContext = createContext<ReadonlyMap<string, string>>(empty);
const PhotoLinksContext = createContext<ReadonlyMap<string, string>>(empty);
const noAvatars: ReadonlyMap<string, AvatarStyle> = new Map();
const noIds: readonly string[] = [];
const MemberIdsContext = createContext<readonly string[]>(noIds);
const MemberAvatarsContext = createContext<ReadonlyMap<string, AvatarStyle>>(noAvatars);
const ReloadContext = createContext<() => void>(() => undefined);

/**
 * S18: nicknames of the active members of the household in use, read again whenever the household list is
 * (selection, foreground), with signed links to the photos they show (S18-J). Until they arrive, or if they cannot be
 * read, members keep their fallback labels and their avatars.
 */
export function MemberNamesProvider({ children }: { children: ReactNode }) {
  const { selected, revision } = useHousehold();
  const householdId = selected?.id ?? '';
  const [loaded, setLoaded] = useState<{ householdId: string; ids: readonly string[]; names: ReadonlyMap<string, string> } | null>(null);
  const [links, setLinks] = useState<{ householdId: string; urls: ReadonlyMap<string, string> } | null>(null);
  const [avatars, setAvatars] = useState<{ householdId: string; styles: ReadonlyMap<string, AvatarStyle> } | null>(null);
  const [asked, setAsked] = useState(0);
  const reload = useCallback(() => setAsked((value) => value + 1), []);
  useEffect(() => {
    if (!householdId) return;
    let active = true;
    listMemberProfiles(householdId).then((rows) => {
      if (!active) return;
      setLoaded({
        householdId,
        ids: rows.map((row) => row.user_id),
        names: new Map(rows.flatMap((row) => (row.display_name ? [[row.user_id, row.display_name] as const] : []))),
      });
      // S18-J: only the people who show their photo have one here; a link that cannot be made leaves their avatar.
      const photos = rows.flatMap((row) => (row.avatar_path ? [[row.user_id, row.avatar_path] as const] : []));
      void Promise.all(photos.map(async ([userId, path]) => [userId, await profilePhotoUrl(path)] as const)).then((signed) => {
        if (active) setLinks({ householdId, urls: new Map(signed.flatMap(([userId, url]) => (url ? [[userId, url] as const] : []))) });
      }, () => undefined);
    }, () => undefined);
    // S21-B: avatars come separately, so a server without them still shows names; members then get their default.
    listMemberAvatars(householdId).then((rows) => {
      if (active) setAvatars({ householdId, styles: new Map(rows.flatMap((row) => (row.avatar_style ? [[row.user_id, row.avatar_style] as const] : []))) });
    }, () => undefined);
    return () => { active = false; };
  }, [householdId, revision, asked]);
  const current = loaded && loaded.householdId === householdId ? loaded : null;
  return <ReloadContext.Provider value={reload}>
    <MemberNamesContext.Provider value={current?.names ?? empty}>
      <PhotoLinksContext.Provider value={links?.householdId === householdId ? links.urls : empty}>
        <MemberAvatarsContext.Provider value={avatars?.householdId === householdId ? avatars.styles : noAvatars}>
          <MemberIdsContext.Provider value={current?.ids ?? noIds}>{children}</MemberIdsContext.Provider>
        </MemberAvatarsContext.Provider>
      </PhotoLinksContext.Provider>
    </MemberNamesContext.Provider>
  </ReloadContext.Provider>;
}

/** Pass to `memberLabel(userId, me, names)`. */
export const useMemberNames = () => useContext(MemberNamesContext);

/** FAM001_ProfileImage, S18-J: a signed link to the photo a member shows, or undefined when they show their avatar. */
export function usePhotoOf() {
  const links = useContext(PhotoLinksContext);
  return useCallback((userId: string) => links.get(userId), [links]);
}

/** S21-B: the active members' user IDs in joining order (empty until they load). */
export const useMemberIds = () => useContext(MemberIdsContext);

/** S21-B: each member's avatar, or the default drawn from their user ID until they choose one. */
export function useAvatarOf() {
  const styles = useContext(MemberAvatarsContext);
  return useCallback((userId: string) => styles.get(userId) ?? defaultAvatarStyle(userId), [styles]);
}

/** Reads the names (and avatars) again, e.g. after this account saves a new nickname (SET-001) or avatar. */
export const useReloadMemberNames = () => useContext(ReloadContext);
