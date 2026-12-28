-- S18-O: a withdrawn account's id in other people's receipts (D-08: nothing keeps the id once it is purged).
-- A command keeps its answer so that a retry gets the same one. Three answers name someone else: who was removed
-- from the household (remove_household_member), who became its admin (transfer_household_admin) and who was thanked
-- (send_task_thanks). A receipt goes with the account that asked, so when the person it names is purged first, the
-- id stayed. Now the purge blanks it, and the receipt keeps the rest.

-- As in S18-D, with the receipts at the end. No foreign key holds an id in here.
create or replace function zipmori_private.forget_account_ids(account uuid) returns void
language plpgsql set search_path = '' as $$
declare
  id_text jsonb := to_jsonb(account::text);
begin
  update public.task_events set detail = jsonb_set(detail, '{user_id}', 'null'::jsonb)
    where detail -> 'user_id' = id_text;
  update public.task_events e set detail = jsonb_set(e.detail, '{assignees}', (
      select coalesce(jsonb_agg(a.value order by a.ordinality), '[]'::jsonb)
      from jsonb_array_elements(e.detail -> 'assignees') with ordinality a where a.value <> id_text))
    where jsonb_typeof(e.detail -> 'assignees') = 'array' and e.detail -> 'assignees' @> jsonb_build_array(id_text);
  update public.task_rules r set assignees = array_remove(r.assignees, account), updated_at = now()
    where account = any(r.assignees);
  update public.task_rules r set steps = (
      select coalesce(jsonb_agg(case when s.value -> 'assignee_id' = id_text
        then jsonb_set(s.value, '{assignee_id}', 'null'::jsonb) else s.value end order by s.ordinality), '[]'::jsonb)
      from jsonb_array_elements(r.steps) with ordinality s), updated_at = now()
    where r.steps @> jsonb_build_array(jsonb_build_object('assignee_id', id_text));
  -- Whatever the field is called, so a later command's answer is covered too.
  update zipmori_private.commands c set result = (
      select jsonb_object_agg(field.key, case when field.value = id_text then 'null'::jsonb else field.value end)
      from jsonb_each(c.result) field)
    where jsonb_typeof(c.result) = 'object'
      and jsonb_path_exists(c.result, '$.* ? (@ == $id)', jsonb_build_object('id', id_text));
end;
$$;

-- Receipts naming an account that is already gone.
update zipmori_private.commands c set result = c.result || gone.blanked
from (
  select r.actor_id, r.command, r.request_id, jsonb_object_agg(field.key, null::text) as blanked
  from zipmori_private.commands r cross join lateral jsonb_each_text(r.result) field
  where r.command in ('remove_household_member', 'transfer_household_admin', 'send_task_thanks')
    and field.key in ('user_id', 'previous_admin_id', 'admin_id', 'recipient_id') and field.value is not null
    and not exists (select 1 from auth.users u where u.id::text = field.value)
  group by r.actor_id, r.command, r.request_id
) gone
where (c.actor_id, c.command, c.request_id) = (gone.actor_id, gone.command, gone.request_id);
