-- ============================================================================
-- 0010 — Fix: trigger functions must not reference a record field that does not
--        exist on the triggering table
--
-- Symptom: inserting a question failed with
--   "record \"new\" has no field \"question_id\""
--
-- Cause: reject_published_version_edit() is attached to both `questions` and
-- `question_options` and chose its branch with a SQL CASE expression. A CASE is
-- prepared as ONE expression, so PL/pgSQL resolves the record references in
-- EVERY branch before evaluating the condition. On `questions`, the unused
-- `new.question_id` branch fails to resolve and the insert dies.
--
-- Fix: branch with PL/pgSQL IF/ELSIF, which only evaluates the taken branch.
--
-- Same pass hardens assert_exactly_one_correct(), which read
-- coalesce(new.question_id, old.question_id) in a DECLARE default. That is one
-- expression touching both records, and the trigger fires on INSERT (where OLD
-- is a null row) and DELETE (where NEW is). It has not failed, but it is the
-- same shape as the bug above, so it now branches on TG_OP explicitly.
--
-- Rule for this codebase: in a trigger function shared across tables, or firing
-- on more than one operation, select the record with IF/ELSIF on TG_OP or
-- TG_TABLE_NAME. Never with CASE or COALESCE across NEW and OLD.
-- ============================================================================

create or replace function public.reject_published_version_edit()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_version_id  uuid;
  v_question_id uuid;
  v_published   boolean;
begin
  if tg_table_name = 'questions' then
    if tg_op = 'DELETE' then
      v_version_id := old.bank_version_id;
    else
      v_version_id := new.bank_version_id;
    end if;
  else
    if tg_op = 'DELETE' then
      v_question_id := old.question_id;
    else
      v_question_id := new.question_id;
    end if;

    select q.bank_version_id into v_version_id
      from public.questions q
     where q.id = v_question_id;
  end if;

  if v_version_id is not null then
    select is_published into v_published
      from public.bank_versions
     where id = v_version_id;

    if v_published then
      raise exception 'ERR_VERSION_IMMUTABLE: bank version % is published', v_version_id
        using errcode = 'check_violation';
    end if;
  end if;

  -- A BEFORE DELETE trigger must return OLD, or the delete is silently
  -- cancelled.
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create or replace function public.assert_exactly_one_correct()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_question_id uuid;
  v_correct     integer;
begin
  if tg_op = 'DELETE' then
    v_question_id := old.question_id;
  else
    v_question_id := new.question_id;
  end if;

  -- The question may have been deleted, cascading to its options. There is
  -- nothing to assert about a question that no longer exists.
  if not exists (select 1 from public.questions where id = v_question_id) then
    return null;
  end if;

  select count(*) into v_correct
    from public.question_options
   where question_id = v_question_id and is_correct;

  if v_correct <> 1 then
    raise exception
      'ERR_SINGLE_CORRECT: question % has % correct options, expected exactly 1',
      v_question_id, v_correct
      using errcode = 'check_violation';
  end if;

  return null;
end;
$$;

-- ----------------------------------------------------------------------------
-- Prove both paths, in the shapes that failed: insert a question and its
-- options into an unpublished version, then confirm a published version
-- rejects edits. Rolled back via an exception at the end of the block.
-- ----------------------------------------------------------------------------
do $$
declare
  v_course   uuid;
  v_bank     uuid;
  v_version  uuid;
  v_question uuid;
begin
  insert into public.courses (course_code, course_name)
  values ('__trigger_probe__', 'probe') returning id into v_course;

  insert into public.question_banks (course_id, title)
  values (v_course, 'probe') returning id into v_bank;

  insert into public.bank_versions (bank_id, version_no)
  values (v_bank, 0) returning id into v_version;

  -- This is the insert that used to fail.
  insert into public.questions (bank_version_id, order_index, text_md)
  values (v_version, 0, 'probe question') returning id into v_question;

  insert into public.question_options (question_id, order_index, text_md, is_correct)
  values (v_question, 0, 'right', true), (v_question, 1, 'wrong', false);

  set constraints all immediate;

  update public.bank_versions
     set is_published = true, published_at = now()
   where id = v_version;

  begin
    update public.question_options set text_md = 'edited' where question_id = v_question;
    raise exception 'PROBE FAILED: a published version accepted an option edit';
  exception when check_violation then
    raise notice 'ok — questions and question_options triggers both resolve correctly';
  end;

  -- Undo the probe. Deleting the course cascades to bank, version, question and
  -- options; the version must be un-published first or the immutability trigger
  -- will (correctly) block the cascade.
  update public.bank_versions set is_published = false, published_at = null
   where id = v_version;
  delete from public.courses where id = v_course;
end;
$$;
