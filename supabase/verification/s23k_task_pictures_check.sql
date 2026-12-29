-- S23-K: read-only catalog check for 20261224000700_task_pictures.sql. No task, occurrence or member is read. Run
-- through Supabase SQL Editor or execute_sql after applying the migrations before it and this one. Objects, privileges
-- and function bodies only: this does not prove that a child knows a task by its picture or how the pictures look on a
-- phone (docs/TASK_DB.md).
with picture_column as (
  -- TSK002_Picture: a name from the set or none, with no default.
  select coalesce((select format_type(a.atttypid, a.atttypmod) = 'text' and not a.attnotnull and not a.atthasdef
      from pg_attribute a where a.attrelid = to_regclass('public.tasks') and a.attname = 'picture' and not a.attisdropped), false)
    and coalesce((select pg_get_constraintdef(c.oid) = 'CHECK ((picture = ANY (ARRAY[''BROOM''::text, ''SPONGE''::text, '
        || '''TOILET''::text, ''DISHES''::text, ''COOK''::text, ''LAUNDRY''::text, ''CLOTHES''::text, ''BED''::text, ''TRASH''::text, '
        || '''RECYCLE''::text, ''PLANT''::text, ''PET''::text, ''SHOPPING''::text, ''MONEY''::text, ''BATH''::text, ''TOOTH''::text, '
        || '''MEDICINE''::text, ''STUDY''::text, ''BOOK''::text, ''TOY''::text, ''SHOES''::text, ''EXERCISE''::text, ''CAR''::text, '
        || '''REPAIR''::text, ''STAR''::text])))'
      from pg_constraint c where c.conrelid = to_regclass('public.tasks') and c.conname = 'tasks_picture_check'), false) as ok
), functions(signature, arguments, result, security_definer, volatility, app) as (
  values
    ('public.create_task(uuid,uuid,text,text,text,date,time,uuid[],uuid,boolean,text)',
      'p_request_id uuid, p_household_id uuid, p_title text, p_description text, p_priority text, p_due_date date, p_due_time time without time zone, p_assignees uuid[], p_item_id uuid, p_notify boolean, p_picture text',
      'jsonb', true, 'v', true),
    ('public.update_task(uuid,uuid,uuid,integer,text,text,text,date,time,uuid[],uuid,boolean,text)',
      'p_request_id uuid, p_household_id uuid, p_occurrence_id uuid, p_expected_version integer, p_title text, p_description text, p_priority text, p_due_date date, p_due_time time without time zone, p_assignees uuid[], p_item_id uuid, p_notify boolean, p_picture text',
      'jsonb', true, 'v', true),
    ('public.list_tasks(uuid,text,text,text,uuid,text,date,time,uuid,integer)',
      'p_household_id uuid, p_view text DEFAULT ''ALL''::text, p_period text DEFAULT ''ALL''::text, p_status text DEFAULT ''ALL''::text, p_assignee uuid DEFAULT NULL::uuid, p_query text DEFAULT NULL::text, p_after_due_date date DEFAULT NULL::date, p_after_due_time time without time zone DEFAULT NULL::time without time zone, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50',
      'TABLE(occurrence_id uuid, task_id uuid, title text, priority text, due_date date, due_time time without time zone, status text, overdue boolean, assignees uuid[], item_id uuid, version integer, updated_at timestamp with time zone, total_count integer, step_count integer, done_step_count integer, repeating boolean, picture text)',
      false, 's', true),
    ('public.get_task(uuid,uuid)', 'p_household_id uuid, p_occurrence_id uuid',
      'TABLE(occurrence_id uuid, task_id uuid, title text, description text, priority text, notify boolean, due_date date, due_time time without time zone, status text, overdue boolean, assignees uuid[], item_id uuid, item_name text, started_at timestamp with time zone, started_by uuid, completed_at timestamp with time zone, completed_by uuid, created_by uuid, created_at timestamp with time zone, updated_at timestamp with time zone, version integer, step_count integer, done_step_count integer, repeat jsonb, picture text)',
      false, 's', true),
    ('public.list_home_tasks(uuid,text,integer)', 'p_household_id uuid, p_view text, p_limit integer DEFAULT 5',
      'TABLE(occurrence_id uuid, task_id uuid, title text, priority text, due_date date, due_time time without time zone, status text, overdue boolean, assignees uuid[], step_count integer, done_step_count integer, repeating boolean, total_count integer, picture text)',
      false, 's', true),
    ('zipmori_private.check_task_picture(text)', 'picture text', 'void', false, 'i', false),
    ('zipmori_private.save_task_edit(uuid,uuid,uuid,integer,text,text,text,date,time,uuid[],uuid,boolean,text,boolean)',
      'p_request_id uuid, p_household_id uuid, p_occurrence_id uuid, p_expected_version integer, p_title text, p_description text, p_priority text, p_due_date date, p_due_time time without time zone, p_assignees uuid[], p_item_id uuid, p_notify boolean, p_picture text, keep_picture boolean',
      'jsonb', false, 'v', false)
), function_checks as (
  -- The commands with a picture and the reads made again: signed-in accounts only. The helpers: the commands alone.
  -- None for anon, the service role or everyone, all with a pinned path.
  select f.signature,
    coalesce(p.oid is not null
      and p.prosecdef = f.security_definer
      and p.provolatile = f.volatility
      and coalesce('search_path=""' = any(p.proconfig), false)
      and pg_get_function_arguments(p.oid) = f.arguments
      -- S24-I (migration 47) makes list_tasks again with the rhythm after the picture. Its own check asks for that.
      and (pg_get_function_result(p.oid) = f.result
        or (f.signature like 'public.list\_tasks(%' and pg_get_function_result(p.oid) = left(f.result, -1) || ', rhythm jsonb)'))
      and has_function_privilege('authenticated', p.oid, 'EXECUTE') = f.app
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE'), false) as ok
  from functions f left join pg_proc p on p.oid = to_regprocedure(f.signature)
), replaced(signature) as (
  -- The commands as they were called before stay DEFINER with a pinned path; who may run them is checked by S09.
  values ('public.create_task(uuid,uuid,text,text,text,date,time,uuid[],uuid,boolean)'),
    ('public.update_task(uuid,uuid,uuid,integer,text,text,text,date,time,uuid[],uuid,boolean)')
), replaced_checks as (
  select r.signature, coalesce(p.oid is not null and p.prosecdef and p.provolatile = 'v'
    and coalesce('search_path=""' = any(p.proconfig), false) and pg_get_function_result(p.oid) = 'jsonb', false) as ok
  from replaced r left join pg_proc p on p.oid = to_regprocedure(r.signature)
), needles(signature, needle, times) as (
  values
    -- A picture is none or one of the set.
    ('zipmori_private.check_task_picture(text)', 'if picture not in (', 1),
    ('zipmori_private.check_task_picture(text)', '''STAR'') then', 1),
    ('zipmori_private.check_task_picture(text)', $s$raise exception using errcode = '22023', message = 'VALIDATION_ERROR';$s$, 1),
    -- Making a task with a picture checks it, keeps it on the task and tells a request without one as it always was.
    ('public.create_task(uuid,uuid,text,text,text,date,time,uuid[],uuid,boolean,text)', 'perform zipmori_private.check_task_picture(p_picture);', 1),
    ('public.create_task(uuid,uuid,text,text,text,date,time,uuid[],uuid,boolean,text)',
      $s$|| case when p_picture is null then '[]'::jsonb else jsonb_build_array(p_picture) end)::text, 'sha256');$s$, 1),
    ('public.create_task(uuid,uuid,text,text,text,date,time,uuid[],uuid,boolean,text)',
      $s$response := zipmori_private.replay(actor, 'create_task', p_request_id, payload);$s$, 1),
    ('public.create_task(uuid,uuid,text,text,text,date,time,uuid[],uuid,boolean,text)',
      'insert into public.tasks (household_id, title, description, priority, notify, item_id, picture, created_by, updated_by)', 1),
    ('public.create_task(uuid,uuid,text,text,text,date,time,uuid[],uuid,boolean,text)',
      'values (p_household_id, task_title, task_description, p_priority, p_notify, p_item_id, p_picture, actor, actor)', 1),
    -- The command as it was called before makes it without one.
    ('public.create_task(uuid,uuid,text,text,text,date,time,uuid[],uuid,boolean)',
      'return public.create_task(p_request_id, p_household_id, p_title, p_description, p_priority, p_due_date, p_due_time,', 1),
    ('public.create_task(uuid,uuid,text,text,text,date,time,uuid[],uuid,boolean)', 'p_assignees, p_item_id, p_notify, null::text);', 1),
    -- The edit checks the picture, keeps it or gives the one asked for under the locks of the edit, names a change of
    -- it in the history, and tells the request as it was called.
    ('zipmori_private.save_task_edit(uuid,uuid,uuid,integer,text,text,text,date,time,uuid[],uuid,boolean,text,boolean)',
      'perform zipmori_private.check_task_picture(p_picture);', 1),
    ('zipmori_private.save_task_edit(uuid,uuid,uuid,integer,text,text,text,date,time,uuid[],uuid,boolean,text,boolean)',
      $s$|| case when keep_picture then '[]'::jsonb else jsonb_build_array(p_picture) end)::text, 'sha256');$s$, 1),
    ('zipmori_private.save_task_edit(uuid,uuid,uuid,integer,text,text,text,date,time,uuid[],uuid,boolean,text,boolean)',
      $s$response := zipmori_private.replay(actor, 'update_task', p_request_id, payload);$s$, 1),
    ('zipmori_private.save_task_edit(uuid,uuid,uuid,integer,text,text,text,date,time,uuid[],uuid,boolean,text,boolean)',
      'current_occurrence := zipmori_private.lock_task_occurrence(p_household_id, p_occurrence_id);', 1),
    ('zipmori_private.save_task_edit(uuid,uuid,uuid,integer,text,text,text,date,time,uuid[],uuid,boolean,text,boolean)',
      'select * into current_task from public.tasks t where t.id = current_occurrence.task_id for update;', 1),
    ('zipmori_private.save_task_edit(uuid,uuid,uuid,integer,text,text,text,date,time,uuid[],uuid,boolean,text,boolean)',
      'next_picture := case when keep_picture then current_task.picture else p_picture end;', 1),
    ('zipmori_private.save_task_edit(uuid,uuid,uuid,integer,text,text,text,date,time,uuid[],uuid,boolean,text,boolean)',
      $s$if current_task.picture is distinct from next_picture then changed := array_append(changed, 'picture'); end if;$s$, 1),
    ('zipmori_private.save_task_edit(uuid,uuid,uuid,integer,text,text,text,date,time,uuid[],uuid,boolean,text,boolean)',
      'item_id = p_item_id, picture = next_picture, updated_by = actor, updated_at = now()', 1),
    ('public.update_task(uuid,uuid,uuid,integer,text,text,text,date,time,uuid[],uuid,boolean,text)',
      'p_title, p_description, p_priority, p_due_date, p_due_time, p_assignees, p_item_id, p_notify, p_picture, false);', 1),
    ('public.update_task(uuid,uuid,uuid,integer,text,text,text,date,time,uuid[],uuid,boolean)',
      'p_title, p_description, p_priority, p_due_date, p_due_time, p_assignees, p_item_id, p_notify, null::text, true);', 1),
    -- The reads give it from the task.
    ('public.list_tasks(uuid,text,text,text,uuid,text,date,time,uuid,integer)', 'o.task_id, t.title, t.picture, t.description,', 1),
    ('public.list_tasks(uuid,text,text,text,uuid,text,date,time,uuid,integer)', 'm.picture', 1),
    ('public.get_task(uuid,uuid)', 't.picture', 1),
    ('public.list_home_tasks(uuid,text,integer)', 'o.task_id, t.title, t.picture, t.priority,', 1),
    ('public.list_home_tasks(uuid,text,integer)', '(select count(*)::integer from picked), p.picture', 1)
), bodies as (
  select coalesce(bool_and(coalesce((length(p.prosrc) - length(replace(p.prosrc, n.needle, ''))) / length(n.needle) = n.times, false)), false) as ok
  from needles n left join pg_proc p on p.oid = to_regprocedure(n.signature)
), history as (
  select count(*) as entries,
    coalesce(bool_and(cardinality(statements) = 1 and md5(statements[1]) = '7fddb33465125634356a18a4f9e7a7c6' and octet_length(statements[1]) = 23344), false) as matches_local
  from supabase_migrations.schema_migrations where version = '20261224000700'
)
select
  (select ok from picture_column)
    and coalesce((select bool_and(ok) from function_checks), false)
    and coalesce((select bool_and(ok) from replaced_checks), false)
    and (select ok from bodies)
    and (select entries = 1 and matches_local from history) as s23k_catalog_ok,
  (select ok from picture_column) as picture_column_ok,
  (select count(*) filter (where ok) || '/' || count(*) from function_checks) as functions_ok,
  coalesce((select string_agg(signature, ', ') from function_checks where not ok), '') as failing_functions,
  coalesce((select string_agg(signature, ', ') from replaced_checks where not ok), '') as failing_replaced,
  (select ok from bodies) as bodies_ok,
  (select entries from history) as history_entries,
  (select matches_local from history) as history_matches_local,
  now() as checked_at;
