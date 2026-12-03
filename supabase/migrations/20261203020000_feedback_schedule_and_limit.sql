-- Open/close schedule (`opens_at`, `closes_at`) and submission limit
-- (`allow_multiple_submissions`) for Feedback Forms, independent of `is_visible`.

-- ---------------------------------------------------------------------------
-- 1. Extend feedback_form_config
-- ---------------------------------------------------------------------------

alter table public.feedback_form_config
  add column if not exists opens_at timestamptz,
  add column if not exists closes_at timestamptz,
  add column if not exists allow_multiple_submissions boolean not null default true;

alter table public.feedback_form_config
  drop constraint if exists feedback_form_config_window_valid;

alter table public.feedback_form_config
  add constraint feedback_form_config_window_valid
  check (opens_at is null or closes_at is null or closes_at > opens_at);

-- ---------------------------------------------------------------------------
-- 2. Tighten Storage INSERT Policy (keep SELECT unchanged for history)
-- ---------------------------------------------------------------------------

drop policy if exists "feedback_uploads_insert_self" on storage.objects;
create policy "feedback_uploads_insert_self"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'feedback-uploads'
    and auth.uid()::text = (storage.foldername(name))[1]
    and exists (
      select 1 from public.feedback_form_config c
      where c.id = 1
        and c.is_visible
        and (c.opens_at is null or now() >= c.opens_at)
        and (c.closes_at is null or now() <= c.closes_at)
        and (
          c.allow_multiple_submissions
          or not exists (
            select 1 from public.feedback_submissions s
            where s.user_id = auth.uid()
          )
        )
    )
  );

-- ---------------------------------------------------------------------------
-- 3. Update my_feedback_state RPC
-- ---------------------------------------------------------------------------

create or replace function public.my_feedback_state()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_cfg public.feedback_form_config;
  v_ctx record;
  v_past_count integer := 0;
  v_questions jsonb := '[]'::jsonb;
  v_has_questions boolean := false;
  v_can_access boolean := false;
  v_submission_status text := 'hidden';
  v_can_submit boolean := false;
begin
  if v_user is null then
    return jsonb_build_object(
      'is_visible', false,
      'can_access_section', false,
      'can_submit', false,
      'submission_status', 'hidden',
      'past_submission_count', 0,
      'form', null,
      'questions', '[]'::jsonb
    );
  end if;

  select * into v_cfg from public.feedback_form_config where id = 1;
  if not found or not v_cfg.is_visible then
    return jsonb_build_object(
      'is_visible', false,
      'can_access_section', false,
      'can_submit', false,
      'submission_status', 'hidden',
      'past_submission_count', 0,
      'form', null,
      'questions', '[]'::jsonb
    );
  end if;

  select * into v_ctx from public.feedback_user_context(v_user);

  select count(*)::integer into v_past_count
  from public.feedback_submissions s
  where s.user_id = v_user;

  if v_ctx.effective_plan is not null then
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'id', q.id,
        'question_type', q.question_type,
        'prompt', q.prompt,
        'prompt_vi', q.prompt_vi,
        'description', q.description,
        'description_vi', q.description_vi,
        'required', q.required,
        'sort_order', q.sort_order,
        'config', q.config
      )
      order by q.sort_order asc, q.created_at asc
    ), '[]'::jsonb)
    into v_questions
    from public.feedback_questions q
    where not q.is_archived
      and public.feedback_question_matches_user(
        q.audience_mode,
        q.audience_plans,
        q.audience_segments,
        q.audience_emails,
        v_ctx.effective_plan,
        v_ctx.purchased_pack,
        v_ctx.spent_pack,
        v_ctx.paying_customer,
        v_ctx.email
      );
  end if;

  v_has_questions := jsonb_array_length(v_questions) > 0;
  v_can_access := (v_has_questions or v_past_count > 0);

  if not v_has_questions then
    v_submission_status := 'no_questions';
  elsif v_cfg.opens_at is not null and now() < v_cfg.opens_at then
    v_submission_status := 'not_open_yet';
  elsif v_cfg.closes_at is not null and now() > v_cfg.closes_at then
    v_submission_status := 'closed';
  elsif not v_cfg.allow_multiple_submissions and v_past_count > 0 then
    v_submission_status := 'already_submitted';
  else
    v_submission_status := 'open';
  end if;

  v_can_submit := (v_submission_status = 'open');

  return jsonb_build_object(
    'is_visible', true,
    'can_access_section', v_can_access,
    'can_submit', v_can_submit,
    'submission_status', v_submission_status,
    'past_submission_count', v_past_count,
    'form', jsonb_build_object(
      'title', v_cfg.title,
      'title_vi', v_cfg.title_vi,
      'description', v_cfg.description,
      'description_vi', v_cfg.description_vi,
      'updated_at', v_cfg.updated_at,
      'opens_at', v_cfg.opens_at,
      'closes_at', v_cfg.closes_at,
      'allow_multiple_submissions', v_cfg.allow_multiple_submissions
    ),
    'questions', v_questions
  );
end;
$$;

revoke execute on function public.my_feedback_state() from public, anon;
grant execute on function public.my_feedback_state() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Update submit_feedback RPC (preserves file_upload + adds schedule/limit)
-- ---------------------------------------------------------------------------

create or replace function public.submit_feedback(
  p_submission_key uuid,
  p_answers jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_cfg public.feedback_form_config;
  v_ctx record;
  v_existing_id uuid;
  v_existing_at timestamptz;
  v_sub_id uuid;
  v_sub_at timestamptz;
  v_answers_map jsonb := coalesce(p_answers, '{}'::jsonb);
  v_key text;
  v_eligible_ids uuid[] := '{}'::uuid[];
  v_q public.feedback_questions;
  v_raw jsonb;
  v_val jsonb;
  v_is_answered boolean;
  v_answer_count integer := 0;
  v_question_count integer := 0;
  v_search_parts text[] := '{}'::text[];
  v_prepared jsonb := '[]'::jsonb;
  v_text text;
  v_opt_id text;
  v_opt_match jsonb;
  v_opt_ids text[];
  v_norm_opts jsonb;
  v_other_selected boolean;
  v_other_text text;
  v_num numeric;
  v_int integer;
  v_min integer;
  v_max integer;
  v_limit integer;
  v_allow_other boolean;
  v_item jsonb;
  v_storage_path text;
  v_file_name text;
  v_mime_type text;
  v_size_bytes integer;
  v_max_bytes integer;
  v_file_cat text;
  v_file_cats text[];
begin
  if v_user is null then
    raise exception 'feedback_auth_required' using errcode = 'P0001';
  end if;

  if p_submission_key is null then
    raise exception 'feedback_validation_failed:submission_key' using errcode = 'P0001';
  end if;

  if jsonb_typeof(v_answers_map) <> 'object' then
    raise exception 'feedback_validation_failed:answers_shape' using errcode = 'P0001';
  end if;

  -- Fast idempotent check before schedule/limit & heavy validation.
  select id, created_at into v_existing_id, v_existing_at
  from public.feedback_submissions
  where user_id = v_user and submission_key = p_submission_key;
  if found then
    return jsonb_build_object(
      'submission_id', v_existing_id,
      'created_at', v_existing_at,
      'duplicate', true
    );
  end if;

  select * into v_cfg from public.feedback_form_config where id = 1;
  if not found or not v_cfg.is_visible then
    raise exception 'feedback_unavailable' using errcode = 'P0001';
  end if;

  if v_cfg.opens_at is not null and now() < v_cfg.opens_at then
    raise exception 'feedback_not_open_yet' using errcode = 'P0001';
  end if;

  if v_cfg.closes_at is not null and now() > v_cfg.closes_at then
    raise exception 'feedback_closed' using errcode = 'P0001';
  end if;

  if not v_cfg.allow_multiple_submissions then
    perform pg_advisory_xact_lock(hashtext('feedback_submit:' || v_user::text));
    select id, created_at into v_existing_id, v_existing_at
    from public.feedback_submissions
    where user_id = v_user and submission_key = p_submission_key;
    if found then
      return jsonb_build_object(
        'submission_id', v_existing_id,
        'created_at', v_existing_at,
        'duplicate', true
      );
    end if;
    if exists (
      select 1 from public.feedback_submissions s
      where s.user_id = v_user
    ) then
      raise exception 'feedback_already_submitted' using errcode = 'P0001';
    end if;
  end if;

  select * into v_ctx from public.feedback_user_context(v_user);
  if not found then
    raise exception 'feedback_auth_required' using errcode = 'P0001';
  end if;

  v_search_parts := array_append(v_search_parts, lower(coalesce(v_ctx.email, '')));
  if v_ctx.display_name is not null and length(btrim(v_ctx.display_name)) > 0 then
    v_search_parts := array_append(v_search_parts, lower(v_ctx.display_name));
  end if;

  for v_q in
    select * from public.feedback_questions q
    where not q.is_archived
      and public.feedback_question_matches_user(
        q.audience_mode,
        q.audience_plans,
        q.audience_segments,
        q.audience_emails,
        v_ctx.effective_plan,
        v_ctx.purchased_pack,
        v_ctx.spent_pack,
        v_ctx.paying_customer,
        v_ctx.email
      )
    order by q.sort_order asc, q.created_at asc
  loop
    v_eligible_ids := array_append(v_eligible_ids, v_q.id);
    v_question_count := v_question_count + 1;
    v_raw := coalesce(v_answers_map -> (v_q.id::text), '{}'::jsonb);
    if jsonb_typeof(v_raw) <> 'object' then
      raise exception 'feedback_validation_failed:answer_object' using errcode = 'P0001';
    end if;

    v_val := '{}'::jsonb;
    v_is_answered := false;

    if v_q.question_type in ('short_answer', 'paragraph') then
      v_text := btrim(coalesce(v_raw ->> 'text', ''));
      v_limit := case when v_q.question_type = 'short_answer' then 300 else 5000 end;
      if length(v_text) = 0 then
        if v_q.required then
          raise exception 'feedback_validation_failed:required' using errcode = 'P0001';
        end if;
      else
        if char_length(v_text) > v_limit then
          raise exception 'feedback_validation_failed:text_too_long' using errcode = 'P0001';
        end if;
        v_is_answered := true;
        v_val := jsonb_build_object('text', v_text);
        v_search_parts := array_append(v_search_parts, lower(v_text));
      end if;

    elsif v_q.question_type in ('multiple_choice', 'dropdown') then
      v_allow_other := case
        when v_q.question_type = 'dropdown' then false
        else coalesce((v_q.config ->> 'allow_other')::boolean, false)
      end;
      v_other_selected := coalesce((v_raw ->> 'other_selected')::boolean, false);
      v_other_text := btrim(coalesce(v_raw ->> 'other_text', ''));
      v_opt_id := btrim(coalesce(v_raw ->> 'option_id', ''));

      if v_other_selected then
        if not v_allow_other then
          raise exception 'feedback_validation_failed:other_not_allowed' using errcode = 'P0001';
        end if;
        if length(v_other_text) = 0 then
          raise exception 'feedback_validation_failed:other_text_required' using errcode = 'P0001';
        end if;
        if char_length(v_other_text) > 300 then
          raise exception 'feedback_validation_failed:other_text_too_long' using errcode = 'P0001';
        end if;
        v_is_answered := true;
        v_val := jsonb_build_object('other_selected', true, 'other_text', v_other_text);
        v_search_parts := array_append(v_search_parts, lower(v_other_text));
      elsif length(v_opt_id) > 0 then
        select opt into v_opt_match
        from jsonb_array_elements(coalesce(v_q.config -> 'options', '[]'::jsonb)) as opt
        where opt ->> 'id' = v_opt_id
        limit 1;
        if v_opt_match is null then
          raise exception 'feedback_validation_failed:invalid_option' using errcode = 'P0001';
        end if;
        v_is_answered := true;
        v_val := jsonb_build_object(
          'option_id', v_opt_id,
          'option_label', coalesce(v_opt_match ->> 'label', ''),
          'option_label_vi', coalesce(v_opt_match ->> 'label_vi', '')
        );
        v_search_parts := array_append(
          v_search_parts,
          lower(coalesce(v_opt_match ->> 'label', '') || ' ' || coalesce(v_opt_match ->> 'label_vi', ''))
        );
      elsif v_q.required then
        raise exception 'feedback_validation_failed:required' using errcode = 'P0001';
      end if;

    elsif v_q.question_type = 'checkboxes' then
      v_allow_other := coalesce((v_q.config ->> 'allow_other')::boolean, false);
      v_other_selected := coalesce((v_raw ->> 'other_selected')::boolean, false);
      v_other_text := btrim(coalesce(v_raw ->> 'other_text', ''));
      if v_raw ? 'option_ids' and jsonb_typeof(v_raw -> 'option_ids') <> 'array' then
        raise exception 'feedback_validation_failed:invalid_option' using errcode = 'P0001';
      end if;
      select coalesce(array_agg(distinct x), '{}'::text[]) into v_opt_ids
      from jsonb_array_elements_text(coalesce(v_raw -> 'option_ids', '[]'::jsonb)) as x
      where length(btrim(x)) > 0;

      v_norm_opts := '[]'::jsonb;
      if cardinality(v_opt_ids) > 0 then
        foreach v_opt_id in array v_opt_ids loop
          select opt into v_opt_match
          from jsonb_array_elements(coalesce(v_q.config -> 'options', '[]'::jsonb)) as opt
          where opt ->> 'id' = v_opt_id
          limit 1;
          if v_opt_match is null then
            raise exception 'feedback_validation_failed:invalid_option' using errcode = 'P0001';
          end if;
          v_norm_opts := v_norm_opts || jsonb_build_array(jsonb_build_object(
            'id', v_opt_id,
            'label', coalesce(v_opt_match ->> 'label', ''),
            'label_vi', coalesce(v_opt_match ->> 'label_vi', '')
          ));
          v_search_parts := array_append(
            v_search_parts,
            lower(coalesce(v_opt_match ->> 'label', '') || ' ' || coalesce(v_opt_match ->> 'label_vi', ''))
          );
        end loop;
      end if;

      if v_other_selected then
        if not v_allow_other then
          raise exception 'feedback_validation_failed:other_not_allowed' using errcode = 'P0001';
        end if;
        if length(v_other_text) = 0 then
          raise exception 'feedback_validation_failed:other_text_required' using errcode = 'P0001';
        end if;
        if char_length(v_other_text) > 300 then
          raise exception 'feedback_validation_failed:other_text_too_long' using errcode = 'P0001';
        end if;
        v_search_parts := array_append(v_search_parts, lower(v_other_text));
      end if;

      if cardinality(v_opt_ids) = 0 and not v_other_selected then
        if v_q.required then
          raise exception 'feedback_validation_failed:required' using errcode = 'P0001';
        end if;
      else
        v_is_answered := true;
        v_val := jsonb_build_object(
          'option_ids', to_jsonb(v_opt_ids),
          'options', v_norm_opts,
          'other_selected', v_other_selected
        ) || case when v_other_selected then jsonb_build_object('other_text', v_other_text) else '{}'::jsonb end;
      end if;

    elsif v_q.question_type in ('linear_scale', 'star_rating') then
      v_min := case when v_q.question_type = 'star_rating' then 1 else coalesce((v_q.config ->> 'min')::integer, 1) end;
      v_max := coalesce((v_q.config ->> 'max')::integer, 5);
      if not (v_raw ? 'number') or (v_raw -> 'number') = 'null'::jsonb then
        if v_q.required then
          raise exception 'feedback_validation_failed:required' using errcode = 'P0001';
        end if;
      else
        begin
          v_num := (v_raw ->> 'number')::numeric;
        exception when others then
          raise exception 'feedback_validation_failed:invalid_number' using errcode = 'P0001';
        end;
        if v_num <> trunc(v_num) then
          raise exception 'feedback_validation_failed:invalid_number' using errcode = 'P0001';
        end if;
        v_int := v_num::integer;
        if v_int < v_min or v_int > v_max then
          raise exception 'feedback_validation_failed:invalid_number' using errcode = 'P0001';
        end if;
        v_is_answered := true;
        v_val := jsonb_build_object('number', v_int);
      end if;

    elsif v_q.question_type = 'file_upload' then
      v_storage_path := btrim(coalesce(v_raw ->> 'storage_path', ''));
      v_file_name := btrim(coalesce(v_raw ->> 'file_name', ''));
      v_mime_type := lower(btrim(coalesce(v_raw ->> 'mime_type', '')));

      if length(v_storage_path) = 0 and length(v_file_name) = 0 then
        if v_q.required then
          raise exception 'feedback_validation_failed:required' using errcode = 'P0001';
        end if;
      else
        if char_length(v_storage_path) < 5 or char_length(v_storage_path) > 512
           or not (v_storage_path like (v_user::text || '/%'))
           or position('..' in v_storage_path) > 0
           or position(chr(92) in v_storage_path) > 0 then
          raise exception 'feedback_validation_failed:invalid_file' using errcode = 'P0001';
        end if;

        if char_length(v_file_name) < 1 or char_length(v_file_name) > 255 then
          raise exception 'feedback_validation_failed:invalid_file' using errcode = 'P0001';
        end if;

        if not (v_raw ? 'size_bytes') or (v_raw -> 'size_bytes') = 'null'::jsonb then
          raise exception 'feedback_validation_failed:invalid_file' using errcode = 'P0001';
        end if;
        begin
          v_num := (v_raw ->> 'size_bytes')::numeric;
        exception when others then
          raise exception 'feedback_validation_failed:invalid_file' using errcode = 'P0001';
        end;
        if v_num <> trunc(v_num) or v_num <= 0 then
          raise exception 'feedback_validation_failed:invalid_file' using errcode = 'P0001';
        end if;
        if v_num > 2147483647 then
          raise exception 'feedback_validation_failed:file_too_large' using errcode = 'P0001';
        end if;
        v_size_bytes := v_num::integer;

        v_max_bytes := least(coalesce((v_q.config ->> 'max_size_bytes')::integer, 5242880), 5242880);
        if v_size_bytes > v_max_bytes then
          raise exception 'feedback_validation_failed:file_too_large' using errcode = 'P0001';
        end if;

        v_file_cat := case
          when v_mime_type in ('image/jpeg', 'image/png', 'image/webp', 'image/gif') then 'image'
          when v_mime_type = 'application/pdf' then 'pdf'
          when v_mime_type in (
            'application/msword',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'application/rtf'
          ) then 'document'
          when v_mime_type in (
            'application/vnd.ms-excel',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'text/csv'
          ) then 'spreadsheet'
          when v_mime_type = 'text/plain' then 'text'
          else null
        end;
        if v_file_cat is null then
          raise exception 'feedback_validation_failed:file_type_not_allowed' using errcode = 'P0001';
        end if;

        select coalesce(array_agg(x), '{}'::text[]) into v_file_cats
        from jsonb_array_elements_text(coalesce(v_q.config -> 'allowed_categories', '[]'::jsonb)) as x
        where length(btrim(x)) > 0;
        if cardinality(v_file_cats) > 0 and not (v_file_cat = any(v_file_cats)) then
          raise exception 'feedback_validation_failed:file_type_not_allowed' using errcode = 'P0001';
        end if;

        v_is_answered := true;
        v_val := jsonb_build_object(
          'storage_path', v_storage_path,
          'file_name', v_file_name,
          'mime_type', v_mime_type,
          'size_bytes', v_size_bytes
        );
        v_search_parts := array_append(v_search_parts, lower(v_file_name));
      end if;
    end if;

    if v_is_answered then
      v_answer_count := v_answer_count + 1;
    end if;

    v_prepared := v_prepared || jsonb_build_array(jsonb_build_object(
      'question_id', v_q.id,
      'sort_order', v_q.sort_order,
      'question_type', v_q.question_type,
      'question_snapshot', jsonb_build_object(
        'prompt', v_q.prompt,
        'prompt_vi', v_q.prompt_vi,
        'description', v_q.description,
        'description_vi', v_q.description_vi,
        'required', v_q.required,
        'config', v_q.config
      ),
      'answer_value', v_val,
      'is_answered', v_is_answered
    ));
  end loop;

  if v_question_count = 0 then
    raise exception 'feedback_no_questions' using errcode = 'P0001';
  end if;

  -- Reject answers for questions outside caller's eligible set.
  for v_key in select jsonb_object_keys(v_answers_map) loop
    begin
      if not (v_key::uuid = any(v_eligible_ids)) then
        raise exception 'feedback_ineligible_question' using errcode = 'P0001';
      end if;
    exception when invalid_text_representation then
      raise exception 'feedback_ineligible_question' using errcode = 'P0001';
    end;
  end loop;

  begin
    insert into public.feedback_submissions (
      submission_key,
      user_id,
      submitter_email,
      submitter_name,
      customer_context,
      form_snapshot,
      answer_count,
      question_count,
      search_text
    )
    values (
      p_submission_key,
      v_user,
      coalesce(v_ctx.email, ''),
      v_ctx.display_name,
      jsonb_build_object(
        'effective_plan', v_ctx.effective_plan,
        'purchased_pack', v_ctx.purchased_pack,
        'spent_pack', v_ctx.spent_pack,
        'paying_customer', v_ctx.paying_customer
      ),
      jsonb_build_object(
        'title', v_cfg.title,
        'title_vi', v_cfg.title_vi,
        'description', v_cfg.description,
        'description_vi', v_cfg.description_vi
      ),
      v_answer_count,
      v_question_count,
      btrim(array_to_string(v_search_parts, ' '))
    )
    on conflict (user_id, submission_key) do nothing
    returning id, created_at into v_sub_id, v_sub_at;
  exception when unique_violation then
    v_sub_id := null;
  end;

  if v_sub_id is null then
    select id, created_at into v_sub_id, v_sub_at
    from public.feedback_submissions
    where user_id = v_user and submission_key = p_submission_key;

    return jsonb_build_object(
      'submission_id', v_sub_id,
      'created_at', v_sub_at,
      'duplicate', true
    );
  end if;

  for v_item in select value from jsonb_array_elements(v_prepared) loop
    insert into public.feedback_submission_answers (
      submission_id,
      question_id,
      sort_order,
      question_type,
      question_snapshot,
      answer_value,
      is_answered,
      created_at
    )
    values (
      v_sub_id,
      (v_item ->> 'question_id')::uuid,
      (v_item ->> 'sort_order')::integer,
      v_item ->> 'question_type',
      v_item -> 'question_snapshot',
      v_item -> 'answer_value',
      (v_item ->> 'is_answered')::boolean,
      v_sub_at
    );
  end loop;

  return jsonb_build_object(
    'submission_id', v_sub_id,
    'created_at', v_sub_at,
    'duplicate', false
  );
end;
$$;

revoke execute on function public.submit_feedback(uuid, jsonb) from public, anon;
grant execute on function public.submit_feedback(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Replace admin_save_feedback_form (avoid overload ambiguity)
-- ---------------------------------------------------------------------------

drop function if exists public.admin_save_feedback_form(text, text, text, text, boolean, jsonb);

create or replace function public.admin_save_feedback_form(
  p_title text,
  p_title_vi text,
  p_description text,
  p_description_vi text,
  p_is_visible boolean,
  p_questions jsonb,
  p_opens_at timestamptz default null,
  p_closes_at timestamptz default null,
  p_allow_multiple_submissions boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_title text := coalesce(p_title, '');
  v_title_vi text := coalesce(p_title_vi, '');
  v_desc text := coalesce(p_description, '');
  v_desc_vi text := coalesce(p_description_vi, '');
  v_is_visible boolean := coalesce(p_is_visible, false);
  v_questions jsonb := coalesce(p_questions, '[]'::jsonb);
  v_allow_multiple boolean := coalesce(p_allow_multiple_submissions, true);
  v_len integer;
  v_idx integer;
  v_raw jsonb;
  v_norm jsonb;
  v_qid uuid;
  v_keep_ids uuid[] := '{}'::uuid[];
  v_existing public.feedback_questions;
  v_plans text[];
  v_segments text[];
  v_emails text[];
  v_cfg public.feedback_form_config;
  v_old_q public.feedback_questions;
begin
  if not public.is_admin(v_actor) then
    raise exception 'admins only' using errcode = '42501';
  end if;

  if length(btrim(v_title)) = 0 and length(btrim(v_title_vi)) = 0 then
    raise exception 'feedback_invalid_form:title_required' using errcode = 'P0001';
  end if;
  if char_length(v_title) > 200 or char_length(v_title_vi) > 200 then
    raise exception 'feedback_invalid_form:title_length' using errcode = 'P0001';
  end if;
  if char_length(v_desc) > 2000 or char_length(v_desc_vi) > 2000 then
    raise exception 'feedback_invalid_form:description_length' using errcode = 'P0001';
  end if;
  if p_opens_at is not null and p_closes_at is not null and p_closes_at <= p_opens_at then
    raise exception 'feedback_invalid_form:window_invalid' using errcode = 'P0001';
  end if;
  if jsonb_typeof(v_questions) <> 'array' then
    raise exception 'feedback_invalid_form:questions_array' using errcode = 'P0001';
  end if;

  v_len := jsonb_array_length(v_questions);
  if v_is_visible and v_len = 0 then
    raise exception 'feedback_empty_cannot_publish' using errcode = 'P0001';
  end if;

  for v_idx in 0 .. v_len - 1 loop
    v_raw := v_questions -> v_idx;
    v_norm := public.feedback_validate_question(v_idx, v_raw);

    select coalesce(array_agg(x), '{}'::text[]) into v_plans
    from jsonb_array_elements_text(v_norm -> 'audience_plans') as x;
    select coalesce(array_agg(x), '{}'::text[]) into v_segments
    from jsonb_array_elements_text(v_norm -> 'audience_segments') as x;
    select coalesce(array_agg(x), '{}'::text[]) into v_emails
    from jsonb_array_elements_text(v_norm -> 'audience_emails') as x;

    v_qid := null;
    if length(btrim(coalesce(v_raw ->> 'id', ''))) > 0 then
      begin
        v_qid := (v_raw ->> 'id')::uuid;
      exception when invalid_text_representation then
        v_qid := null;
      end;
    end if;

    if v_qid is not null then
      select * into v_existing
      from public.feedback_questions
      where id = v_qid and not is_archived;
      if found then
        v_keep_ids := array_append(v_keep_ids, v_qid);
        if v_existing.question_type is distinct from (v_norm ->> 'question_type')
           or v_existing.prompt is distinct from (v_norm ->> 'prompt')
           or v_existing.prompt_vi is distinct from (v_norm ->> 'prompt_vi')
           or v_existing.description is distinct from (v_norm ->> 'description')
           or v_existing.description_vi is distinct from (v_norm ->> 'description_vi')
           or v_existing.required is distinct from (v_norm ->> 'required')::boolean
           or v_existing.sort_order is distinct from v_idx
           or v_existing.config is distinct from (v_norm -> 'config')
           or v_existing.audience_mode is distinct from (v_norm ->> 'audience_mode')
           or v_existing.audience_plans is distinct from v_plans
           or v_existing.audience_segments is distinct from v_segments
           or v_existing.audience_emails is distinct from v_emails
        then
          update public.feedback_questions
          set
            question_type = v_norm ->> 'question_type',
            prompt = v_norm ->> 'prompt',
            prompt_vi = v_norm ->> 'prompt_vi',
            description = v_norm ->> 'description',
            description_vi = v_norm ->> 'description_vi',
            required = (v_norm ->> 'required')::boolean,
            sort_order = v_idx,
            config = v_norm -> 'config',
            audience_mode = v_norm ->> 'audience_mode',
            audience_plans = v_plans,
            audience_segments = v_segments,
            audience_emails = v_emails
          where id = v_qid;
        end if;
        continue;
      end if;
    end if;

    insert into public.feedback_questions (
      id,
      question_type,
      prompt,
      prompt_vi,
      description,
      description_vi,
      required,
      sort_order,
      config,
      audience_mode,
      audience_plans,
      audience_segments,
      audience_emails,
      is_archived
    )
    values (
      coalesce(v_qid, gen_random_uuid()),
      v_norm ->> 'question_type',
      v_norm ->> 'prompt',
      v_norm ->> 'prompt_vi',
      v_norm ->> 'description',
      v_norm ->> 'description_vi',
      (v_norm ->> 'required')::boolean,
      v_idx,
      v_norm -> 'config',
      v_norm ->> 'audience_mode',
      v_plans,
      v_segments,
      v_emails,
      false
    )
    returning id into v_qid;

    v_keep_ids := array_append(v_keep_ids, v_qid);
  end loop;

  for v_old_q in
    select * from public.feedback_questions
    where not is_archived and not (id = any(v_keep_ids))
  loop
    if exists (select 1 from public.feedback_submission_answers a where a.question_id = v_old_q.id) then
      update public.feedback_questions set is_archived = true where id = v_old_q.id;
    else
      delete from public.feedback_questions where id = v_old_q.id;
    end if;
  end loop;

  select * into v_cfg from public.feedback_form_config where id = 1;
  if v_cfg.title is distinct from v_title
     or v_cfg.title_vi is distinct from v_title_vi
     or v_cfg.description is distinct from v_desc
     or v_cfg.description_vi is distinct from v_desc_vi
     or v_cfg.is_visible is distinct from v_is_visible
     or v_cfg.opens_at is distinct from p_opens_at
     or v_cfg.closes_at is distinct from p_closes_at
     or v_cfg.allow_multiple_submissions is distinct from v_allow_multiple
  then
    update public.feedback_form_config
    set
      title = v_title,
      title_vi = v_title_vi,
      description = v_desc,
      description_vi = v_desc_vi,
      is_visible = v_is_visible,
      opens_at = p_opens_at,
      closes_at = p_closes_at,
      allow_multiple_submissions = v_allow_multiple,
      updated_by = v_actor
    where id = 1;
  end if;

  return public.admin_get_feedback_form();
end;
$$;

revoke execute on function public.admin_save_feedback_form(text, text, text, text, boolean, jsonb, timestamptz, timestamptz, boolean) from public, anon;
grant execute on function public.admin_save_feedback_form(text, text, text, text, boolean, jsonb, timestamptz, timestamptz, boolean) to authenticated;
