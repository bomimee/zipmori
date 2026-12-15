-- S17-D: the two notification read policies ask for the caller's id once per statement instead of once per row.
-- The server's Performance Advisor (lint auth_rls_initplan, 2026-12-15) warned that read_own_notification_settings
-- (S16) and read_own_notifications (S17-A) call auth.uid() bare, so it can be evaluated for every row it filters.
-- Wrapped in its own SELECT it becomes an init plan, as every other policy already does. The rows each person reads
-- do not change: same tables, command, role and conditions; only how the caller's id is read.

alter policy read_own_notification_settings on public.notification_settings
  using (user_id = (select auth.uid()));

alter policy read_own_notifications on public.notifications
  using (recipient_id = (select auth.uid()) and (snoozed_until is null or snoozed_until <= now())
    and zipmori_private.notification_visible(household_id, kind, subject_id));
