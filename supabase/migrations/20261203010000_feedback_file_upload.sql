-- Additive file upload question support (limit 5 MB) for Feedback Forms.
-- Adds private `feedback-uploads` Storage bucket + RLS policies, extends
-- `question_type` check constraints with `'file_upload'`, and updates
-- `feedback_validate_question`, `submit_feedback`, and `admin_feedback_summary`.

-- ---------------------------------------------------------------------------
-- 1. Private Storage Bucket & Immutable RLS Policies
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'feedback-uploads',
  'feedback-uploads',
  false,
  5242880,
  array[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/rtf',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/csv',
    'text/plain'
  ]
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "feedback_uploads_select_self_or_admin" on storage.objects;
create policy "feedback_uploads_select_self_or_admin"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'feedback-uploads'
    and (
      (
        auth.uid()::text = (storage.foldername(name))[1]
        and exists (select 1 from public.feedback_form_config c where c.id = 1 and c.is_visible)
      )
      or public.is_admin(auth.uid())
    )
  );

drop policy if exists "feedback_uploads_insert_self" on storage.objects;
create policy "feedback_uploads_insert_self"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'feedback-uploads'
    and auth.uid()::text = (storage.foldername(name))[1]
    and exists (select 1 from public.feedback_form_config c where c.id = 1 and c.is_visible)
  );

-- Deliberately no UPDATE or DELETE policies for non-admins: submitted files
-- stay read-only and immutable once uploaded.

-- ---------------------------------------------------------------------------
-- 2. Extend question_type Check Constraints
-- ---------------------------------------------------------------------------

alter table public.feedback_questions
  drop constraint if exists feedback_questions_question_type_check;

alter table public.feedback_questions
  add constraint feedback_questions_question_type_check
  check (
    question_type in (
      'short_answer',
      'paragraph',
      'multiple_choice',
      'checkboxes',
      'dropdown',
      'linear_scale',
      'star_rating',
      'file_upload'
    )
  );

alter table public.feedback_submission_answers
  drop constraint if exists feedback_submission_answers_question_type_check;

alter table public.feedback_submission_answers
  add constraint feedback_submission_answers_question_type_check
  check (
    question_type in (
      'short_answer',
      'paragraph',
      'multiple_choice',
      'checkboxes',
      'dropdown',
      'linear_scale',
      'star_rating',
      'file_upload'
    )
  );

-- ---------------------------------------------------------------------------
-- 3. Update Question Validator Helper
-- ---------------------------------------------------------------------------

create or replace function public.feedback_validate_question(
  p_index integer,
  p_question jsonb
)
returns jsonb
language plpgsql
immutable
as $$
declare
  v_type text := coalesce(p_question ->> 'question_type', '');
  v_prompt text := coalesce(p_question ->> 'prompt', '');
  v_prompt_vi text := coalesce(p_question ->> 'prompt_vi', '');
  v_desc text := coalesce(p_question ->> 'description', '');
  v_desc_vi text := coalesce(p_question ->> 'description_vi', '');
  v_required boolean := coalesce((p_question ->> 'required')::boolean, false);
  v_config jsonb := coalesce(p_question -> 'config', '{}'::jsonb);
  v_mode text := coalesce(p_question ->> 'audience_mode', 'all');
  v_plans text[];
  v_segments text[];
  v_emails text[];
  v_opts jsonb;
  v_opt jsonb;
  v_opt_id text;
  v_opt_label text;
  v_opt_label_vi text;
  v_seen_ids text[] := '{}'::text[];
  v_norm_opts jsonb := '[]'::jsonb;
  v_allow_other boolean;
  v_min integer;
  v_max integer;
  v_min_label text;
  v_min_label_vi text;
  v_max_label text;
  v_max_label_vi text;
  v_max_bytes integer;
  v_file_cats text[];
begin
  if v_type not in ('short_answer','paragraph','multiple_choice','checkboxes','dropdown','linear_scale','star_rating','file_upload') then
    raise exception 'feedback_invalid_question:%:question_type', p_index using errcode = 'P0001';
  end if;

  if length(btrim(v_prompt)) = 0 and length(btrim(v_prompt_vi)) = 0 then
    raise exception 'feedback_invalid_question:%:prompt_required', p_index using errcode = 'P0001';
  end if;
  if char_length(v_prompt) > 500 or char_length(v_prompt_vi) > 500 then
    raise exception 'feedback_invalid_question:%:prompt_length', p_index using errcode = 'P0001';
  end if;
  if char_length(v_desc) > 1000 or char_length(v_desc_vi) > 1000 then
    raise exception 'feedback_invalid_question:%:description_length', p_index using errcode = 'P0001';
  end if;

  if v_type = 'short_answer' then
    v_config := jsonb_build_object('max_length', 300);
  elsif v_type = 'paragraph' then
    v_config := jsonb_build_object('max_length', 5000);
  elsif v_type in ('multiple_choice', 'checkboxes', 'dropdown') then
    v_opts := v_config -> 'options';
    if v_opts is null or jsonb_typeof(v_opts) <> 'array' or jsonb_array_length(v_opts) < 2 then
      raise exception 'feedback_invalid_question:%:options_min_two', p_index using errcode = 'P0001';
    end if;
    if jsonb_array_length(v_opts) > 50 then
      raise exception 'feedback_invalid_question:%:options_max_fifty', p_index using errcode = 'P0001';
    end if;

    for v_opt in select value from jsonb_array_elements(v_opts) loop
      v_opt_id := btrim(coalesce(v_opt ->> 'id', ''));
      v_opt_label := coalesce(v_opt ->> 'label', '');
      v_opt_label_vi := coalesce(v_opt ->> 'label_vi', '');
      if length(v_opt_id) = 0 or char_length(v_opt_id) > 64 or v_opt_id = any(v_seen_ids) then
        raise exception 'feedback_invalid_question:%:option_id_invalid', p_index using errcode = 'P0001';
      end if;
      if length(btrim(v_opt_label)) = 0 and length(btrim(v_opt_label_vi)) = 0 then
        raise exception 'feedback_invalid_question:%:option_label_required', p_index using errcode = 'P0001';
      end if;
      if char_length(v_opt_label) > 200 or char_length(v_opt_label_vi) > 200 then
        raise exception 'feedback_invalid_question:%:option_label_length', p_index using errcode = 'P0001';
      end if;
      v_seen_ids := array_append(v_seen_ids, v_opt_id);
      v_norm_opts := v_norm_opts || jsonb_build_array(jsonb_build_object(
        'id', v_opt_id,
        'label', v_opt_label,
        'label_vi', v_opt_label_vi
      ));
    end loop;

    v_allow_other := case
      when v_type = 'dropdown' then false
      else coalesce((v_config ->> 'allow_other')::boolean, false)
    end;
    v_config := jsonb_build_object('options', v_norm_opts, 'allow_other', v_allow_other);
  elsif v_type = 'linear_scale' then
    begin
      v_min := coalesce((v_config ->> 'min')::integer, 1);
      v_max := coalesce((v_config ->> 'max')::integer, 5);
    exception when others then
      raise exception 'feedback_invalid_question:%:scale_bounds_invalid', p_index using errcode = 'P0001';
    end;
    if v_min < 0 or v_min > 1 or v_max < 2 or v_max > 10 or v_min >= v_max then
      raise exception 'feedback_invalid_question:%:scale_bounds_invalid', p_index using errcode = 'P0001';
    end if;
    v_min_label := coalesce(v_config ->> 'min_label', '');
    v_min_label_vi := coalesce(v_config ->> 'min_label_vi', '');
    v_max_label := coalesce(v_config ->> 'max_label', '');
    v_max_label_vi := coalesce(v_config ->> 'max_label_vi', '');
    if char_length(v_min_label) > 100 or char_length(v_min_label_vi) > 100
       or char_length(v_max_label) > 100 or char_length(v_max_label_vi) > 100 then
      raise exception 'feedback_invalid_question:%:scale_label_length', p_index using errcode = 'P0001';
    end if;
    v_config := jsonb_build_object(
      'min', v_min,
      'max', v_max,
      'min_label', v_min_label,
      'min_label_vi', v_min_label_vi,
      'max_label', v_max_label,
      'max_label_vi', v_max_label_vi
    );
  elsif v_type = 'star_rating' then
    begin
      v_max := coalesce((v_config ->> 'max')::integer, 5);
    exception when others then
      raise exception 'feedback_invalid_question:%:star_max_invalid', p_index using errcode = 'P0001';
    end;
    if v_max < 3 or v_max > 10 then
      raise exception 'feedback_invalid_question:%:star_max_invalid', p_index using errcode = 'P0001';
    end if;
    v_config := jsonb_build_object('max', v_max);
  elsif v_type = 'file_upload' then
    begin
      v_max_bytes := coalesce((v_config ->> 'max_size_bytes')::integer, 5242880);
    exception when others then
      raise exception 'feedback_invalid_question:%:file_max_size_invalid', p_index using errcode = 'P0001';
    end;
    if v_max_bytes < 1 or v_max_bytes > 5242880 then
      raise exception 'feedback_invalid_question:%:file_max_size_invalid', p_index using errcode = 'P0001';
    end if;
    if v_config ? 'allowed_categories' and jsonb_typeof(v_config -> 'allowed_categories') <> 'array' then
      raise exception 'feedback_invalid_question:%:file_categories_invalid', p_index using errcode = 'P0001';
    end if;
    select coalesce(array_agg(distinct x), '{}'::text[]) into v_file_cats
    from jsonb_array_elements_text(coalesce(v_config -> 'allowed_categories', '[]'::jsonb)) as x
    where length(btrim(x)) > 0;
    if not (v_file_cats <@ array['image', 'pdf', 'document', 'spreadsheet', 'text']::text[]) then
      raise exception 'feedback_invalid_question:%:file_categories_invalid', p_index using errcode = 'P0001';
    end if;
    v_config := jsonb_build_object(
      'max_size_bytes', v_max_bytes,
      'allowed_categories', to_jsonb(v_file_cats)
    );
  end if;

  if v_mode not in ('all', 'targeted') then
    raise exception 'feedback_invalid_question:%:audience_mode', p_index using errcode = 'P0001';
  end if;

  select coalesce(array_agg(distinct x), '{}'::text[]) into v_plans
  from jsonb_array_elements_text(coalesce(p_question -> 'audience_plans', '[]'::jsonb)) as x
  where length(btrim(x)) > 0;

  select coalesce(array_agg(distinct x), '{}'::text[]) into v_segments
  from jsonb_array_elements_text(coalesce(p_question -> 'audience_segments', '[]'::jsonb)) as x
  where length(btrim(x)) > 0;

  select coalesce(array_agg(distinct lower(btrim(x))), '{}'::text[]) into v_emails
  from jsonb_array_elements_text(coalesce(p_question -> 'audience_emails', '[]'::jsonb)) as x
  where length(btrim(x)) > 0;

  if not (v_plans <@ array['free', 'student', 'professional']::text[]) then
    raise exception 'feedback_invalid_question:%:audience_plans', p_index using errcode = 'P0001';
  end if;
  if not (v_segments <@ array['purchased_pack', 'spent_pack', 'paying_customer', 'non_paying']::text[]) then
    raise exception 'feedback_invalid_question:%:audience_segments', p_index using errcode = 'P0001';
  end if;

  if v_mode = 'all' then
    v_plans := '{}'::text[];
    v_segments := '{}'::text[];
    v_emails := '{}'::text[];
  elsif (cardinality(v_plans) + cardinality(v_segments) + cardinality(v_emails)) = 0 then
    raise exception 'feedback_invalid_question:%:audience_empty_target', p_index using errcode = 'P0001';
  end if;

  return jsonb_build_object(
    'question_type', v_type,
    'prompt', v_prompt,
    'prompt_vi', v_prompt_vi,
    'description', v_desc,
    'description_vi', v_desc_vi,
    'required', v_required,
    'config', v_config,
    'audience_mode', v_mode,
    'audience_plans', to_jsonb(v_plans),
    'audience_segments', to_jsonb(v_segments),
    'audience_emails', to_jsonb(v_emails)
  );
end;
$$;

revoke execute on function public.feedback_validate_question(integer, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Update submit_feedback RPC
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

  -- Fast idempotent check before heavy validation.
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
-- 5. Update admin_feedback_summary RPC
-- ---------------------------------------------------------------------------

create or replace function public.admin_feedback_summary(
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_search text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_search text := lower(btrim(coalesce(p_search, '')));
  v_total_submissions integer := 0;
  v_unique_respondents integer := 0;
  v_questions jsonb := '[]'::jsonb;
  v_bucket record;
  v_live public.feedback_questions;
  v_use_live boolean;
  v_prompt text;
  v_prompt_vi text;
  v_config jsonb;
  v_audience_mode text;
  v_audience_plans text[];
  v_audience_segments text[];
  v_audience_emails_count integer;
  v_presented integer;
  v_answered integer;
  v_option_counts jsonb;
  v_other_count integer;
  v_other_pct numeric;
  v_other_samples jsonb;
  v_scale_average numeric;
  v_scale_dist jsonb;
  v_text_answers jsonb;
  v_file_answers jsonb;
  v_min integer;
  v_max integer;
  v_opt jsonb;
  v_opt_id text;
  v_opt_cnt integer;
  v_extra_opt record;
  v_seen_opt_ids text[];
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'admins only' using errcode = '42501';
  end if;

  select count(*)::integer, count(distinct s.user_id)::integer
  into v_total_submissions, v_unique_respondents
  from public.feedback_submissions s
  where (p_from is null or s.created_at >= p_from)
    and (p_to is null or s.created_at <= p_to)
    and (v_search = '' or strpos(s.search_text, v_search) > 0);

  for v_bucket in
    with filtered_subs as (
      select s.id, s.submitter_email
      from public.feedback_submissions s
      where (p_from is null or s.created_at >= p_from)
        and (p_to is null or s.created_at <= p_to)
        and (v_search = '' or strpos(s.search_text, v_search) > 0)
    ),
    answer_buckets as (
      select
        a.question_id,
        a.question_type,
        count(*)::integer as presented_count,
        count(*) filter (where a.is_answered)::integer as answered_count,
        max(a.created_at) as last_at,
        (array_agg(a.question_snapshot order by a.created_at desc))[1] as latest_snap
      from public.feedback_submission_answers a
      join filtered_subs fs on fs.id = a.submission_id
      group by a.question_id, a.question_type
    ),
    active_without_answers as (
      select
        q.id as question_id,
        q.question_type,
        0::integer as presented_count,
        0::integer as answered_count,
        q.created_at as last_at,
        null::jsonb as latest_snap
      from public.feedback_questions q
      where not q.is_archived
        and not exists (
          select 1 from answer_buckets b
          where b.question_id = q.id and b.question_type = q.question_type
        )
    ),
    combined as (
      select * from answer_buckets
      union all
      select * from active_without_answers
    )
    select
      c.*,
      coalesce(q.is_archived, true) as is_archived,
      case when q.id is not null and not q.is_archived and q.question_type = c.question_type then 0 else 1 end as group_rank,
      coalesce(q.sort_order, 2147483647) as active_sort
    from combined c
    left join public.feedback_questions q on q.id = c.question_id
    order by group_rank asc, active_sort asc, c.last_at desc
  loop
    select * into v_live from public.feedback_questions where id = v_bucket.question_id;
    v_use_live := found and not v_live.is_archived and v_live.question_type = v_bucket.question_type;

    if v_use_live then
      v_prompt := v_live.prompt;
      v_prompt_vi := v_live.prompt_vi;
      v_config := v_live.config;
      v_audience_mode := v_live.audience_mode;
      v_audience_plans := v_live.audience_plans;
      v_audience_segments := v_live.audience_segments;
      v_audience_emails_count := cardinality(v_live.audience_emails);
    else
      v_prompt := coalesce(v_bucket.latest_snap ->> 'prompt', '');
      v_prompt_vi := coalesce(v_bucket.latest_snap ->> 'prompt_vi', '');
      v_config := coalesce(v_bucket.latest_snap -> 'config', '{}'::jsonb);
      v_audience_mode := coalesce(v_live.audience_mode, 'all');
      v_audience_plans := coalesce(v_live.audience_plans, '{}'::text[]);
      v_audience_segments := coalesce(v_live.audience_segments, '{}'::text[]);
      v_audience_emails_count := coalesce(cardinality(v_live.audience_emails), 0);
    end if;

    v_presented := v_bucket.presented_count;
    v_answered := v_bucket.answered_count;
    v_option_counts := null;
    v_other_count := 0;
    v_other_pct := 0;
    v_other_samples := '[]'::jsonb;
    v_scale_average := null;
    v_scale_dist := null;
    v_text_answers := null;
    v_file_answers := null;

    if v_bucket.question_type in ('multiple_choice', 'checkboxes', 'dropdown') then
      v_option_counts := '[]'::jsonb;
      v_seen_opt_ids := '{}'::text[];

      for v_opt in select value from jsonb_array_elements(coalesce(v_config -> 'options', '[]'::jsonb)) loop
        v_opt_id := v_opt ->> 'id';
        v_seen_opt_ids := array_append(v_seen_opt_ids, v_opt_id);
        select count(*)::integer into v_opt_cnt
        from public.feedback_submission_answers a
        join public.feedback_submissions s on s.id = a.submission_id
        where a.question_id is not distinct from v_bucket.question_id
          and a.question_type = v_bucket.question_type
          and a.is_answered
          and (p_from is null or s.created_at >= p_from)
          and (p_to is null or s.created_at <= p_to)
          and (v_search = '' or strpos(s.search_text, v_search) > 0)
          and (
            (v_bucket.question_type in ('multiple_choice', 'dropdown') and a.answer_value ->> 'option_id' = v_opt_id)
            or (
              v_bucket.question_type = 'checkboxes'
              and (a.answer_value -> 'option_ids') @> to_jsonb(v_opt_id)
            )
          );

        v_option_counts := v_option_counts || jsonb_build_array(jsonb_build_object(
          'id', v_opt_id,
          'label', coalesce(v_opt ->> 'label', ''),
          'label_vi', coalesce(v_opt ->> 'label_vi', ''),
          'count', v_opt_cnt,
          'pct', case when v_answered > 0 then round((v_opt_cnt::numeric / v_answered) * 100, 1) else 0 end
        ));
      end loop;

      -- Include historical option IDs removed after answers were recorded.
      for v_extra_opt in
        select
          id,
          max(label) as label,
          max(label_vi) as label_vi,
          count(*)::integer as cnt
        from (
          select
            a.answer_value ->> 'option_id' as id,
            coalesce(a.answer_value ->> 'option_label', '') as label,
            coalesce(a.answer_value ->> 'option_label_vi', '') as label_vi
          from public.feedback_submission_answers a
          join public.feedback_submissions s on s.id = a.submission_id
          where v_bucket.question_type in ('multiple_choice', 'dropdown')
            and a.question_id is not distinct from v_bucket.question_id
            and a.question_type = v_bucket.question_type
            and a.is_answered
            and length(coalesce(a.answer_value ->> 'option_id', '')) > 0
            and not (a.answer_value ->> 'option_id' = any(v_seen_opt_ids))
            and (p_from is null or s.created_at >= p_from)
            and (p_to is null or s.created_at <= p_to)
            and (v_search = '' or strpos(s.search_text, v_search) > 0)
          union all
          select
            opt ->> 'id' as id,
            coalesce(opt ->> 'label', '') as label,
            coalesce(opt ->> 'label_vi', '') as label_vi
          from public.feedback_submission_answers a
          join public.feedback_submissions s on s.id = a.submission_id,
          lateral jsonb_array_elements(coalesce(a.answer_value -> 'options', '[]'::jsonb)) as opt
          where v_bucket.question_type = 'checkboxes'
            and a.question_id is not distinct from v_bucket.question_id
            and a.question_type = v_bucket.question_type
            and a.is_answered
            and not ((opt ->> 'id') = any(v_seen_opt_ids))
            and (p_from is null or s.created_at >= p_from)
            and (p_to is null or s.created_at <= p_to)
            and (v_search = '' or strpos(s.search_text, v_search) > 0)
        ) removed
        group by id
      loop
        v_option_counts := v_option_counts || jsonb_build_array(jsonb_build_object(
          'id', v_extra_opt.id,
          'label', v_extra_opt.label,
          'label_vi', v_extra_opt.label_vi,
          'count', v_extra_opt.cnt,
          'pct', case when v_answered > 0 then round((v_extra_opt.cnt::numeric / v_answered) * 100, 1) else 0 end
        ));
      end loop;

      select
        count(*)::integer,
        coalesce((
          select jsonb_agg(txt) from (
            select a2.answer_value ->> 'other_text' as txt
            from public.feedback_submission_answers a2
            join public.feedback_submissions s2 on s2.id = a2.submission_id
            where a2.question_id is not distinct from v_bucket.question_id
              and a2.question_type = v_bucket.question_type
              and a2.is_answered
              and coalesce((a2.answer_value ->> 'other_selected')::boolean, false)
              and length(btrim(coalesce(a2.answer_value ->> 'other_text', ''))) > 0
              and (p_from is null or s2.created_at >= p_from)
              and (p_to is null or s2.created_at <= p_to)
              and (v_search = '' or strpos(s2.search_text, v_search) > 0)
            order by a2.created_at desc
            limit 50
          ) smpl
        ), '[]'::jsonb)
      into v_other_count, v_other_samples
      from public.feedback_submission_answers a
      join public.feedback_submissions s on s.id = a.submission_id
      where a.question_id is not distinct from v_bucket.question_id
        and a.question_type = v_bucket.question_type
        and a.is_answered
        and coalesce((a.answer_value ->> 'other_selected')::boolean, false)
        and (p_from is null or s.created_at >= p_from)
        and (p_to is null or s.created_at <= p_to)
        and (v_search = '' or strpos(s.search_text, v_search) > 0);

      v_other_pct := case when v_answered > 0 then round((v_other_count::numeric / v_answered) * 100, 1) else 0 end;

    elsif v_bucket.question_type in ('linear_scale', 'star_rating') then
      v_min := case when v_bucket.question_type = 'star_rating' then 1 else coalesce((v_config ->> 'min')::integer, 1) end;
      v_max := coalesce((v_config ->> 'max')::integer, 5);

      select round(avg((a.answer_value ->> 'number')::numeric), 2)
      into v_scale_average
      from public.feedback_submission_answers a
      join public.feedback_submissions s on s.id = a.submission_id
      where a.question_id is not distinct from v_bucket.question_id
        and a.question_type = v_bucket.question_type
        and a.is_answered
        and (p_from is null or s.created_at >= p_from)
        and (p_to is null or s.created_at <= p_to)
        and (v_search = '' or strpos(s.search_text, v_search) > 0);

      select coalesce(jsonb_agg(
        jsonb_build_object(
          'value', gs.val,
          'count', coalesce(cnts.cnt, 0),
          'pct', case when v_answered > 0 then round((coalesce(cnts.cnt, 0)::numeric / v_answered) * 100, 1) else 0 end
        )
        order by gs.val asc
      ), '[]'::jsonb)
      into v_scale_dist
      from generate_series(v_min, v_max) as gs(val)
      left join (
        select (a.answer_value ->> 'number')::integer as val, count(*)::integer as cnt
        from public.feedback_submission_answers a
        join public.feedback_submissions s on s.id = a.submission_id
        where a.question_id is not distinct from v_bucket.question_id
          and a.question_type = v_bucket.question_type
          and a.is_answered
          and (p_from is null or s.created_at >= p_from)
          and (p_to is null or s.created_at <= p_to)
          and (v_search = '' or strpos(s.search_text, v_search) > 0)
        group by (a.answer_value ->> 'number')::integer
      ) cnts on cnts.val = gs.val;

    elsif v_bucket.question_type in ('short_answer', 'paragraph') then
      select coalesce(jsonb_agg(row_obj), '[]'::jsonb)
      into v_text_answers
      from (
        select jsonb_build_object(
          'submission_id', s.id,
          'text', coalesce(a.answer_value ->> 'text', ''),
          'submitter_email', s.submitter_email,
          'created_at', s.created_at
        ) as row_obj
        from public.feedback_submission_answers a
        join public.feedback_submissions s on s.id = a.submission_id
        where a.question_id is not distinct from v_bucket.question_id
          and a.question_type = v_bucket.question_type
          and a.is_answered
          and (p_from is null or s.created_at >= p_from)
          and (p_to is null or s.created_at <= p_to)
          and (v_search = '' or strpos(s.search_text, v_search) > 0)
        order by s.created_at desc, s.id desc
        limit 50
      ) t;

    elsif v_bucket.question_type = 'file_upload' then
      select coalesce(jsonb_agg(row_obj), '[]'::jsonb)
      into v_file_answers
      from (
        select jsonb_build_object(
          'submission_id', s.id,
          'file_name', coalesce(a.answer_value ->> 'file_name', ''),
          'mime_type', coalesce(a.answer_value ->> 'mime_type', ''),
          'size_bytes', coalesce((a.answer_value ->> 'size_bytes')::integer, 0),
          'storage_path', coalesce(a.answer_value ->> 'storage_path', ''),
          'submitter_email', s.submitter_email,
          'created_at', s.created_at
        ) as row_obj
        from public.feedback_submission_answers a
        join public.feedback_submissions s on s.id = a.submission_id
        where a.question_id is not distinct from v_bucket.question_id
          and a.question_type = v_bucket.question_type
          and a.is_answered
          and (p_from is null or s.created_at >= p_from)
          and (p_to is null or s.created_at <= p_to)
          and (v_search = '' or strpos(s.search_text, v_search) > 0)
        order by s.created_at desc, s.id desc
        limit 50
      ) t;
    end if;

    v_questions := v_questions || jsonb_build_array(jsonb_build_object(
      'question_id', v_bucket.question_id,
      'question_type', v_bucket.question_type,
      'is_archived', (not v_use_live and v_bucket.is_archived),
      'type_changed', (v_live.id is not null and not v_live.is_archived and v_live.question_type <> v_bucket.question_type),
      'prompt', v_prompt,
      'prompt_vi', v_prompt_vi,
      'config', v_config,
      'audience_mode', v_audience_mode,
      'audience_plans', to_jsonb(v_audience_plans),
      'audience_segments', to_jsonb(v_audience_segments),
      'audience_emails_count', v_audience_emails_count,
      'presented_count', v_presented,
      'answered_count', v_answered,
      'option_counts', v_option_counts,
      'other_count', v_other_count,
      'other_pct', v_other_pct,
      'other_samples', v_other_samples,
      'scale_average', v_scale_average,
      'scale_distribution', v_scale_dist,
      'text_answers', v_text_answers,
      'file_answers', v_file_answers
    ));
  end loop;

  return jsonb_build_object(
    'total_submissions', v_total_submissions,
    'unique_respondents', v_unique_respondents,
    'questions', v_questions
  );
end;
$$;

revoke execute on function public.admin_feedback_summary(timestamptz, timestamptz, text) from public, anon;
grant execute on function public.admin_feedback_summary(timestamptz, timestamptz, text) to authenticated;
