import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button as ReusableButton } from '@/components/ui/button';
import { Text as ReusableText } from '@/components/ui/text';
import { HouseholdCover } from '@/features/household/HouseholdCover';
import { listHouseholdMembers, type Household } from '@/features/household/household';
import { countUnreadNotifications } from '@/features/notifications/notifications';
import { useLoaded } from '@/shared/data';
import { a11yState } from '@/shared/ui/a11y';
import { Button, Heading } from '@/shared/ui/components';
import { colors, spacing } from '@/shared/ui/theme';
import { getHomeSummary, homeErrorMessage } from './home';

/** What waits in a space; a part that cannot be read is left out, since the space can be chosen without it. */
async function describeSpace({ householdId, sameName }: { householdId: string; sameName: boolean }): Promise<string> {
  const [members, summary, unread] = await Promise.allSettled([
    sameName ? listHouseholdMembers(householdId) : Promise.resolve([]), getHomeSummary(householdId), countUnreadNotifications(householdId),
  ]);
  return [
    members.status === 'fulfilled' && members.value.length > 0 && `가족 ${members.value.length}명`,
    summary.status === 'fulfilled' && `오늘 집안일 ${summary.value.today_task_count}개`,
    unread.status === 'fulfilled' && unread.value > 0 && `새 알림 ${unread.value}개`,
  ].filter(Boolean).join(' · ');
}

function Space({ household, sameName, checked, disabled, onPress }: {
  household: Household; sameName: boolean; checked: boolean; disabled: boolean; onPress: () => void;
}) {
  const { status, value } = useLoaded(describeSpace, { householdId: household.id, sameName }, homeErrorMessage);
  const detail = status === 'loading' ? '확인하고 있어요' : value ?? '';
  // On the web the button's classes beat the style, so what differs from them is said in classes as well.
  return <ReusableButton variant="outline" role="radio" className={`h-auto rounded-2xl bg-card p-3 sm:h-auto ${checked ? 'border-2 border-primary' : ''}`}
    accessibilityLabel={[household.name, detail].filter(Boolean).join(', ')} {...a11yState({ checked, disabled })} disabled={disabled} onPress={onPress}
    style={[styles.space, checked && styles.checked, disabled && { opacity: 0.45 }]}>
    <View style={styles.inSpace}>
      <HouseholdCover path={household.photo_path ?? null} name={household.name} size={52} />
      <View style={styles.words}>
        <ReusableText numberOfLines={2} style={styles.name}>{household.name}</ReusableText>
        {!!detail && <ReusableText className="text-muted-foreground" style={styles.detail}>{detail}</ReusableText>}
      </View>
      {checked && <ReusableText style={styles.now}>보는 중</ReusableText>}
    </View>
  </ReusableButton>;
}

/**
 * S24-G: the family spaces I am in, from the home. Choosing one shows it right away; the one in use only closes the
 * sheet. Mounted while it is open, so what waits in each space is read anew each time.
 */
export function HouseholdSheet({ households, selectedId, disabled, onSelect, onManage, onClose }: {
  households: readonly Household[]; selectedId: string; disabled: boolean;
  onSelect: (householdId: string) => void; onManage: () => void; onClose: () => void;
}) {
  const { bottom } = useSafeAreaInsets();
  return <Modal visible transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
    <View style={styles.fill}>
      {/* The button below closes it for a screen reader and the keyboard; this is the usual press beside a sheet. */}
      <Pressable testID="household-sheet-outside" style={styles.outside} accessible={false} tabIndex={-1} importantForAccessibility="no" onPress={onClose} />
      <View accessibilityViewIsModal style={[styles.sheet, { paddingBottom: spacing.medium + bottom }]}>
        <Heading>어느 집을 볼까요?</Heading>
        <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
          <View role="radiogroup" accessibilityLabel="가족 공간" style={styles.listContent}>
            {households.map((household) => <Space key={household.id} household={household} checked={household.id === selectedId} disabled={disabled}
              sameName={households.some((other) => other.id !== household.id && other.name.trim() === household.name.trim())} onPress={() => onSelect(household.id)} />)}
          </View>
        </ScrollView>
        <View style={styles.buttons}>
          <View style={styles.half}><Button variant="outline" label="가족 공간 관리" onPress={onManage} /></View>
          <View style={styles.half}><Button variant="outline" label="닫기" onPress={onClose} /></View>
        </View>
      </View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(59, 42, 32, 0.45)' },
  outside: { flex: 1 },
  sheet: { maxHeight: '80%', width: '100%', maxWidth: 640, alignSelf: 'center', padding: spacing.large, gap: spacing.medium, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: colors.background },
  list: { flexGrow: 0, flexShrink: 1 },
  listContent: { gap: spacing.small },
  space: { height: 'auto', minHeight: 76, justifyContent: 'flex-start', padding: 12, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  checked: { borderWidth: 2, borderColor: colors.primary },
  inSpace: { flexDirection: 'row', alignItems: 'center', gap: 12, flexGrow: 1, flexShrink: 1 },
  words: { flex: 1, gap: 2 },
  name: { fontSize: 16, fontWeight: '600', color: colors.text },
  detail: { fontSize: 14, color: colors.muted },
  now: { fontSize: 14, fontWeight: '700', color: colors.sageText },
  buttons: { flexDirection: 'row', gap: spacing.small },
  half: { flex: 1 },
});
