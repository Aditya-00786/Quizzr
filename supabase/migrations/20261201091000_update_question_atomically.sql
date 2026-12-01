-- ============================================================================
-- update_question — save an edited question in one transaction.
--
-- The editor used to save in three requests: update the question, delete its
-- options, insert the new ones. Each PostgREST request is its own transaction,
-- so the deferred "exactly one correct option" check ran at the end of the
-- DELETE — on a question that, for that moment, had no options — and refused
-- it. Every edit of an existing question failed. Doing all three in one call
-- lets the deferred check see only the finished question, as it was meant to.
--
-- SECURITY INVOKER, like import_questions: the caller's own RLS (author_banks)
-- and the published-version trigger apply unchanged.
-- ============================================================================

create or replace function public.update_question(
  p_question_id    uuid,
  p_text_md        text,
  p_time_limit_ms  integer,
  p_explanation_md text,
  p_options        jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_option jsonb;
  v_o      integer := 0;
begin
  if p_options is null or jsonb_typeof(p_options) <> 'array'
     or jsonb_array_length(p_options) < 2 or jsonb_array_length(p_options) > 6 then
    return jsonb_build_object('ok', false, 'error', 'ERR_BAD_OPTIONS');
  end if;

  update public.questions
     set text_md        = btrim(p_text_md),
         time_limit_ms  = p_time_limit_ms,
         explanation_md = nullif(btrim(coalesce(p_explanation_md, '')), '')
   where id = p_question_id;
  if not found then
    -- Not visible under RLS, or gone.
    return jsonb_build_object('ok', false, 'error', 'ERR_NOT_FOUND');
  end if;

  delete from public.question_options where question_id = p_question_id;

  for v_option in select value from jsonb_array_elements(p_options) loop
    insert into public.question_options (id, question_id, order_index, text_md, is_correct)
    values (
      public.uuid_generate_v7(),
      p_question_id,
      v_o,
      btrim(v_option ->> 'textMd'),
      (v_option ->> 'isCorrect') = 'true'
    );
    v_o := v_o + 1;
  end loop;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.update_question(uuid, text, integer, text, jsonb) from public, anon;
grant execute on function public.update_question(uuid, text, integer, text, jsonb) to authenticated;
