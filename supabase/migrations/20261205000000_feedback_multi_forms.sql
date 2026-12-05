-- Multi-form Feedback upgrade & two-level audience gating (feature 013-multi-feedback-xlsx):
--   * Evolves public.feedback_form_config in place from id=1 singleton to serial multi-form table,
--     preserving Form #1, existing questions, historical submissions, snapshots, Storage files, and audit trails.
--   * Adds form-level audience gating, sort_order, and is_archived (mutually exclusive with is_visible).
--   * Scopes feedback_questions (ON DELETE CASCADE) and feedback_submissions (ON DELETE RESTRICT) by form_id.
--   * Updates RLS + Storage policies, drops all 7 legacy single-form RPC overloads, and defines all
--     14 scoped User + Admin SECURITY DEFINER RPCs plus explicit xlsx_import audit logging.

-- ---------------------------------------------------------------------------
-- 1. Schema Evolution (Preserves existing Form #1 & history)
-- ---------------------------------------------------------------------------

alter table public.feedback_form_config
  drop constraint if exists feedback_form_config_id_check;

do $$
declare
  v_con text;
begin
  for v_con in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.feedback_form_config'::regclass
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ~* '\yid\s*=\s*1\y'
  loop
    execute format('alter table public.feedback_form_config drop constraint %I', v_con);
  end loop;
end;
$$;

create sequence if not exists public.feedback_form_config_id_seq as integer;
alter sequence public.feedback_form_config_id_seq owned by public.feedback_form_config.id;
select setval(
  'public.feedback_form_config_id_seq',
  greatest(coalesce((select max(id) from public.feedback_form_config), 1), 1),
  true
);

alter table public.feedback_form_config
  alter column id set default nextval('public.feedback_form_config_id_seq'),
  add column if not exists sort_order integer not null default 0,
  add column if not exists is_archived boolean not null default false,
  add column if not exists audience_mode text not null default 'all',
  add column if not exists audience_plans text[] not null default '{}'::text[],
  add column if not exists audience_segments text[] not null default '{}'::text[],
  add column if not exists audience_emails text[] not null default '{}'::text[];

alter table public.feedback_form_config
  drop constraint if exists feedback_form_config_archived_not_visible,
  drop constraint if exists feedback_form_config_audience_mode_check,
  drop constraint if exists feedback_form_config_audience_plans_valid,
  drop constraint if exists feedback_form_config_audience_segments_valid,
  drop constraint if exists feedback_form_config_audience_mode_match;

alter table public.feedback_form_config
  add constraint feedback_form_config_archived_not_visible
    check (not (is_archived and is_visible)),
  add constraint feedback_form_config_audience_mode_check
    check (audience_mode in ('all', 'targeted')),
  add constraint feedback_form_config_audience_plans_valid
    check (audience_plans <@ array['free', 'student', 'professional']::text[]),
  add constraint feedback_form_config_audience_segments_valid
    check (audience_segments <@ array['purchased_pack', 'spent_pack', 'paying_customer', 'non_paying']::text[]),
  add constraint feedback_form_config_audience_mode_match
    check (
      (
        audience_mode = 'all'
        and cardinality(audience_plans) = 0
        and cardinality(audience_segments) = 0
        and cardinality(audience_emails) = 0
      )
      or (
        audience_mode = 'targeted'
        and (cardinality(audience_plans) + cardinality(audience_segments) + cardinality(audience_emails)) > 0
      )
    );

create index if not exists feedback_form_config_order_idx
  on public.feedback_form_config (is_archived, sort_order, id);

alter table public.feedback_questions
  add column if not exists form_id integer default 1 references public.feedback_form_config(id) on delete cascade;

update public.feedback_questions
set form_id = 1
where form_id is null;

alter table public.feedback_questions
  alter column form_id set not null,
  alter column form_id drop default;

drop index if exists public.feedback_questions_active_order_idx;
create index if not exists feedback_questions_form_active_order_idx
  on public.feedback_questions (form_id, is_archived, sort_order, created_at);

alter table public.feedback_submissions
  add column if not exists form_id integer default 1 references public.feedback_form_config(id) on delete restrict;

update public.feedback_submissions
set
  form_id = coalesce(form_id, 1),
  form_snapshot = coalesce(form_snapshot, '{}'::jsonb) || jsonb_build_object('id', coalesce(form_id, 1))
where form_id is null or not (coalesce(form_snapshot, '{}'::jsonb) ? 'id');

alter table public.feedback_submissions
  alter column form_id set not null,
  alter column form_id drop default;

create index if not exists feedback_submissions_form_created_idx
  on public.feedback_submissions (form_id, created_at desc, id desc);

create index if not exists feedback_submissions_user_form_idx
  on public.feedback_submissions (user_id, form_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 2. Updated RLS & Storage Policies
-- ---------------------------------------------------------------------------

drop policy if exists "feedback_submissions_select_self" on public.feedback_submissions;
create policy "feedback_submissions_select_self"
  on public.feedback_submissions for select
  to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from public.feedback_form_config c
      where c.is_visible and not c.is_archived
    )
  );

drop policy if exists "feedback_answers_select_self" on public.feedback_submission_answers;
create policy "feedback_answers_select_self"
  on public.feedback_submission_answers for select
  to authenticated
  using (
    exists (
      select 1 from public.feedback_submissions s
      where s.id = submission_id and s.user_id = auth.uid()
    )
    and exists (
      select 1 from public.feedback_form_config c
      where c.is_visible and not c.is_archived
    )
  );

drop policy if exists "feedback_uploads_select_self_or_admin" on storage.objects;
create policy "feedback_uploads_select_self_or_admin"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'feedback-uploads'
    and (
      (
        auth.uid()::text = (storage.foldername(name))[1]
        and exists (
          select 1 from public.feedback_form_config c
          where c.is_visible and not c.is_archived
        )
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
    and exists (
      select 1 from public.feedback_form_config c
      where c.is_visible
        and not c.is_archived
        and (c.opens_at is null or now() >= c.opens_at)
        and (c.closes_at is null or now() <= c.closes_at)
        and (
          c.allow_multiple_submissions
          or not exists (
            select 1 from public.feedback_submissions s
            where s.form_id = c.id and s.user_id = auth.uid()
          )
        )
    )
  );

-- ---------------------------------------------------------------------------
-- 3. Shared Internal Audience Validator
-- ---------------------------------------------------------------------------

create or replace function public.feedback_validate_audience(
  p_prefix text,
  p_mode text,
  p_plans text[],
  p_segments text[],
  p_emails text[]
)
returns jsonb
language plpgsql
immutable
as $$
declare
  v_mode text := coalesce(p_mode, 'all');
  v_plans text[];
  v_segments text[];
  v_emails text[];
begin
  if v_mode not in ('all', 'targeted') then
    raise exception '%:audience_mode', p_prefix using errcode = 'P0001';
  end if;

  select coalesce(array_agg(distinct btrim(x)), '{}'::text[]) into v_plans
  from unnest(coalesce(p_plans, '{}'::text[])) as x
  where length(btrim(x)) > 0;

  select coalesce(array_agg(distinct btrim(x)), '{}'::text[]) into v_segments
  from unnest(coalesce(p_segments, '{}'::text[])) as x
  where length(btrim(x)) > 0;

  select coalesce(array_agg(distinct lower(btrim(x))), '{}'::text[]) into v_emails
  from unnest(coalesce(p_emails, '{}'::text[])) as x
  where length(btrim(x)) > 0;

  if not (v_plans <@ array['free', 'student', 'professional']::text[]) then
    raise exception '%:audience_plans', p_prefix using errcode = 'P0001';
  end if;
  if not (v_segments <@ array['purchased_pack', 'spent_pack', 'paying_customer', 'non_paying']::text[]) then
    raise exception '%:audience_segments', p_prefix using errcode = 'P0001';
  end if;

  if v_mode = 'all' then
    v_plans := '{}'::text[];
    v_segments := '{}'::text[];
    v_emails := '{}'::text[];
  elsif (cardinality(v_plans) + cardinality(v_segments) + cardinality(v_emails)) = 0 then
    raise exception '%:audience_empty_target', p_prefix using errcode = 'P0001';
  end if;

  return jsonb_build_object(
    'audience_mode', v_mode,
    'audience_plans', to_jsonb(v_plans),
    'audience_segments', to_jsonb(v_segments),
    'audience_emails', to_jsonb(v_emails)
  );
end;
$$;

revoke execute on function public.feedback_validate_audience(text, text, text[], text[], text[])
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Drop Legacy Single-Form Overloads
-- ---------------------------------------------------------------------------

drop function if exists public.submit_feedback(uuid, jsonb);
drop function if exists public.admin_get_feedback_form();
drop function if exists public.admin_save_feedback_form(text, text, text, text, boolean, jsonb, timestamptz, timestamptz, boolean);
drop function if exists public.admin_set_feedback_visibility(boolean);
drop function if exists public.admin_feedback_summary(timestamptz, timestamptz, text);
drop function if exists public.admin_feedback_submissions(timestamptz, timestamptz, text, integer, integer);
drop function if exists public.admin_feedback_export_batch(timestamptz, timestamptz, text, integer, integer);

-- ---------------------------------------------------------------------------
-- 5. User RPCs (Multi-Form State & Form-Scoped Submit)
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
  v_has_any_visible boolean := false;
  v_ctx record;
  v_total_past_count integer := 0;
  v_forms jsonb := '[]'::jsonb;
  v_cfg public.feedback_form_config;
  v_questions jsonb;
  v_form_past_count integer;
  v_status text;
  v_can_submit boolean;
begin
  if v_user is null then
    return jsonb_build_object(
      'is_visible', false,
      'has_any_visible_form', false,
      'can_access_section', false,
      'past_submission_count', 0,
      'forms', '[]'::jsonb
    );
  end if;

  select exists (
    select 1 from public.feedback_form_config c
    where c.is_visible and not c.is_archived
  ) into v_has_any_visible;

  if not v_has_any_visible then
    return jsonb_build_object(
      'is_visible', false,
      'has_any_visible_form', false,
      'can_access_section', false,
      'past_submission_count', 0,
      'forms', '[]'::jsonb
    );
  end if;

  select * into v_ctx from public.feedback_user_context(v_user);

  select count(*)::integer into v_total_past_count
  from public.feedback_submissions s
  where s.user_id = v_user;

  if v_ctx.effective_plan is not null then
    for v_cfg in
      select * from public.feedback_form_config c
      where c.is_visible
        and not c.is_archived
        and public.feedback_question_matches_user(
          c.audience_mode,
          c.audience_plans,
          c.audience_segments,
          c.audience_emails,
          v_ctx.effective_plan,
          v_ctx.purchased_pack,
          v_ctx.spent_pack,
          v_ctx.paying_customer,
          v_ctx.email
        )
      order by c.sort_order asc, c.id asc
    loop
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
      where q.form_id = v_cfg.id
        and not q.is_archived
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

      if jsonb_array_length(v_questions) = 0 then
        continue;
      end if;

      select count(*)::integer into v_form_past_count
      from public.feedback_submissions s
      where s.form_id = v_cfg.id and s.user_id = v_user;

      if v_cfg.opens_at is not null and now() < v_cfg.opens_at then
        v_status := 'not_open_yet';
      elsif v_cfg.closes_at is not null and now() > v_cfg.closes_at then
        v_status := 'closed';
      elsif not v_cfg.allow_multiple_submissions and v_form_past_count > 0 then
        v_status := 'already_submitted';
      else
        v_status := 'open';
      end if;

      v_can_submit := (v_status = 'open');

      v_forms := v_forms || jsonb_build_array(jsonb_build_object(
        'form', jsonb_build_object(
          'id', v_cfg.id,
          'title', v_cfg.title,
          'title_vi', v_cfg.title_vi,
          'description', v_cfg.description,
          'description_vi', v_cfg.description_vi,
          'sort_order', v_cfg.sort_order,
          'opens_at', v_cfg.opens_at,
          'closes_at', v_cfg.closes_at,
          'allow_multiple_submissions', v_cfg.allow_multiple_submissions,
          'updated_at', v_cfg.updated_at
        ),
        'questions', v_questions,
        'submission_status', v_status,
        'can_submit', v_can_submit,
        'past_submission_count', v_form_past_count
      ));
    end loop;
  end if;

  return jsonb_build_object(
    'is_visible', true,
    'has_any_visible_form', true,
    'can_access_section', (jsonb_array_length(v_forms) > 0 or v_total_past_count > 0),
    'past_submission_count', v_total_past_count,
    'forms', v_forms
  );
end;
$$;

revoke execute on function public.my_feedback_state() from public, anon;
grant execute on function public.my_feedback_state() to authenticated;

create or replace function public.submit_feedback(
  p_form_id integer,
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
  v_existing_form_id integer;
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

  if p_form_id is null then
    raise exception 'feedback_validation_failed:form_id' using errcode = 'P0001';
  end if;

  if p_submission_key is null then
    raise exception 'feedback_validation_failed:submission_key' using errcode = 'P0001';
  end if;

  if jsonb_typeof(v_answers_map) <> 'object' then
    raise exception 'feedback_validation_failed:answers_shape' using errcode = 'P0001';
  end if;

  select id, form_id, created_at
  into v_existing_id, v_existing_form_id, v_existing_at
  from public.feedback_submissions
  where user_id = v_user and submission_key = p_submission_key;
  if found then
    return jsonb_build_object(
      'submission_id', v_existing_id,
      'form_id', v_existing_form_id,
      'created_at', v_existing_at,
      'duplicate', true
    );
  end if;

  select * into v_cfg from public.feedback_form_config where id = p_form_id;
  if not found or v_cfg.is_archived or not v_cfg.is_visible then
    raise exception 'feedback_unavailable' using errcode = 'P0001';
  end if;

  if v_cfg.opens_at is not null and now() < v_cfg.opens_at then
    raise exception 'feedback_not_open_yet' using errcode = 'P0001';
  end if;

  if v_cfg.closes_at is not null and now() > v_cfg.closes_at then
    raise exception 'feedback_closed' using errcode = 'P0001';
  end if;

  if not v_cfg.allow_multiple_submissions then
    perform pg_advisory_xact_lock(
      hashtext('feedback_submit:' || p_form_id::text || ':' || v_user::text)
    );
    select id, form_id, created_at
    into v_existing_id, v_existing_form_id, v_existing_at
    from public.feedback_submissions
    where user_id = v_user and submission_key = p_submission_key;
    if found then
      return jsonb_build_object(
        'submission_id', v_existing_id,
        'form_id', v_existing_form_id,
        'created_at', v_existing_at,
        'duplicate', true
      );
    end if;
    if exists (
      select 1 from public.feedback_submissions s
      where s.form_id = p_form_id and s.user_id = v_user
    ) then
      raise exception 'feedback_already_submitted' using errcode = 'P0001';
    end if;
  end if;

  select * into v_ctx from public.feedback_user_context(v_user);
  if not found then
    raise exception 'feedback_auth_required' using errcode = 'P0001';
  end if;

  if not public.feedback_question_matches_user(
    v_cfg.audience_mode,
    v_cfg.audience_plans,
    v_cfg.audience_segments,
    v_cfg.audience_emails,
    v_ctx.effective_plan,
    v_ctx.purchased_pack,
    v_ctx.spent_pack,
    v_ctx.paying_customer,
    v_ctx.email
  ) then
    raise exception 'feedback_unavailable' using errcode = 'P0001';
  end if;

  v_search_parts := array_append(v_search_parts, lower(coalesce(v_ctx.email, '')));
  if v_ctx.display_name is not null and length(btrim(v_ctx.display_name)) > 0 then
    v_search_parts := array_append(v_search_parts, lower(v_ctx.display_name));
  end if;

  for v_q in
    select * from public.feedback_questions q
    where q.form_id = p_form_id
      and not q.is_archived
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
      form_id,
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
      p_form_id,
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
        'id', v_cfg.id,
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
    select id, form_id, created_at
    into v_sub_id, v_existing_form_id, v_sub_at
    from public.feedback_submissions
    where user_id = v_user and submission_key = p_submission_key;

    return jsonb_build_object(
      'submission_id', v_sub_id,
      'form_id', v_existing_form_id,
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
    'form_id', p_form_id,
    'created_at', v_sub_at,
    'duplicate', false
  );
end;
$$;

revoke execute on function public.submit_feedback(integer, uuid, jsonb) from public, anon;
grant execute on function public.submit_feedback(integer, uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Admin RPCs (12 Scoped Functions, MFA aal2 via public.is_admin)
-- ---------------------------------------------------------------------------

create or replace function public.admin_list_feedback_forms(
  p_include_archived boolean default true
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_forms jsonb := '[]'::jsonb;
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'admins only' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    to_jsonb(c) || jsonb_build_object(
      'question_count', (
        select count(*)::integer
        from public.feedback_questions q
        where q.form_id = c.id and not q.is_archived
      ),
      'total_submissions', (
        select count(*)::integer
        from public.feedback_submissions s
        where s.form_id = c.id
      ),
      'last_submission_at', (
        select max(s.created_at)
        from public.feedback_submissions s
        where s.form_id = c.id
      )
    )
    order by c.is_archived asc, c.sort_order asc, c.id asc
  ), '[]'::jsonb)
  into v_forms
  from public.feedback_form_config c
  where coalesce(p_include_archived, true) or not c.is_archived;

  return jsonb_build_object('forms', v_forms);
end;
$$;

revoke execute on function public.admin_list_feedback_forms(boolean) from public, anon;
grant execute on function public.admin_list_feedback_forms(boolean) to authenticated;

create or replace function public.admin_get_feedback_form(
  p_form_id integer
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_cfg public.feedback_form_config;
  v_questions jsonb := '[]'::jsonb;
  v_total integer := 0;
  v_counts jsonb := '{}'::jsonb;
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'admins only' using errcode = '42501';
  end if;

  select * into v_cfg from public.feedback_form_config where id = p_form_id;
  if not found then
    raise exception 'feedback_form_not_found' using errcode = 'P0001';
  end if;

  select coalesce(jsonb_agg(to_jsonb(q) order by q.sort_order asc, q.created_at asc), '[]'::jsonb)
  into v_questions
  from public.feedback_questions q
  where q.form_id = p_form_id and not q.is_archived;

  select count(*)::integer into v_total
  from public.feedback_submissions s
  where s.form_id = p_form_id;

  select coalesce(jsonb_object_agg(q_id, cnt), '{}'::jsonb)
  into v_counts
  from (
    select a.question_id::text as q_id, count(*)::integer as cnt
    from public.feedback_submission_answers a
    join public.feedback_questions q on q.id = a.question_id
    where q.form_id = p_form_id and not q.is_archived and a.is_answered
    group by a.question_id
  ) t;

  return jsonb_build_object(
    'form', to_jsonb(v_cfg),
    'questions', v_questions,
    'total_submissions', v_total,
    'question_response_counts', v_counts
  );
end;
$$;

revoke execute on function public.admin_get_feedback_form(integer) from public, anon;
grant execute on function public.admin_get_feedback_form(integer) to authenticated;

create or replace function public.admin_save_feedback_form(
  p_form_id integer,
  p_title text,
  p_title_vi text,
  p_description text,
  p_description_vi text,
  p_is_visible boolean,
  p_questions jsonb,
  p_opens_at timestamptz default null,
  p_closes_at timestamptz default null,
  p_allow_multiple_submissions boolean default true,
  p_audience_mode text default 'all',
  p_audience_plans text[] default '{}'::text[],
  p_audience_segments text[] default '{}'::text[],
  p_audience_emails text[] default '{}'::text[],
  p_import_mode text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_cfg public.feedback_form_config;
  v_title text := coalesce(p_title, '');
  v_title_vi text := coalesce(p_title_vi, '');
  v_desc text := coalesce(p_description, '');
  v_desc_vi text := coalesce(p_description_vi, '');
  v_is_visible boolean := coalesce(p_is_visible, false);
  v_questions jsonb := coalesce(p_questions, '[]'::jsonb);
  v_allow_multiple boolean := coalesce(p_allow_multiple_submissions, true);
  v_aud_norm jsonb;
  v_aud_mode text;
  v_aud_plans text[];
  v_aud_segments text[];
  v_aud_emails text[];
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
  v_old_q public.feedback_questions;
begin
  if not public.is_admin(v_actor) then
    raise exception 'admins only' using errcode = '42501';
  end if;

  select * into v_cfg from public.feedback_form_config where id = p_form_id;
  if not found then
    raise exception 'feedback_form_not_found' using errcode = 'P0001';
  end if;

  if v_cfg.is_archived and v_is_visible then
    raise exception 'feedback_form_cannot_publish_archived' using errcode = 'P0001';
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
  if v_len > 100 then
    raise exception 'feedback_invalid_form:too_many_questions' using errcode = 'P0001';
  end if;
  if v_is_visible and v_len = 0 then
    raise exception 'feedback_empty_cannot_publish' using errcode = 'P0001';
  end if;

  v_aud_norm := public.feedback_validate_audience(
    'feedback_invalid_form',
    p_audience_mode,
    p_audience_plans,
    p_audience_segments,
    p_audience_emails
  );
  v_aud_mode := v_aud_norm ->> 'audience_mode';
  select coalesce(array_agg(x), '{}'::text[]) into v_aud_plans
  from jsonb_array_elements_text(v_aud_norm -> 'audience_plans') as x;
  select coalesce(array_agg(x), '{}'::text[]) into v_aud_segments
  from jsonb_array_elements_text(v_aud_norm -> 'audience_segments') as x;
  select coalesce(array_agg(x), '{}'::text[]) into v_aud_emails
  from jsonb_array_elements_text(v_aud_norm -> 'audience_emails') as x;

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
      where id = v_qid and form_id = p_form_id and not is_archived;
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
          where id = v_qid and form_id = p_form_id;
        end if;
        continue;
      end if;
    end if;

    -- Avoid colliding with a question ID belonging to another form.
    if v_qid is not null and exists (select 1 from public.feedback_questions where id = v_qid) then
      v_qid := gen_random_uuid();
    end if;

    insert into public.feedback_questions (
      id,
      form_id,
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
      p_form_id,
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
    where form_id = p_form_id and not is_archived and not (id = any(v_keep_ids))
  loop
    if exists (select 1 from public.feedback_submission_answers a where a.question_id = v_old_q.id) then
      update public.feedback_questions set is_archived = true where id = v_old_q.id;
    else
      delete from public.feedback_questions where id = v_old_q.id;
    end if;
  end loop;

  if v_cfg.title is distinct from v_title
     or v_cfg.title_vi is distinct from v_title_vi
     or v_cfg.description is distinct from v_desc
     or v_cfg.description_vi is distinct from v_desc_vi
     or v_cfg.is_visible is distinct from v_is_visible
     or v_cfg.opens_at is distinct from p_opens_at
     or v_cfg.closes_at is distinct from p_closes_at
     or v_cfg.allow_multiple_submissions is distinct from v_allow_multiple
     or v_cfg.audience_mode is distinct from v_aud_mode
     or v_cfg.audience_plans is distinct from v_aud_plans
     or v_cfg.audience_segments is distinct from v_aud_segments
     or v_cfg.audience_emails is distinct from v_aud_emails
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
      audience_mode = v_aud_mode,
      audience_plans = v_aud_plans,
      audience_segments = v_aud_segments,
      audience_emails = v_aud_emails,
      updated_by = v_actor
    where id = p_form_id;
  end if;

  if p_import_mode in ('append', 'replace') then
    perform public.log_admin_action(
      v_actor,
      'portal',
      'feedback_form_config.xlsx_import',
      'feedback_form_config',
      p_form_id::text,
      null,
      coalesce(nullif(btrim(v_title), ''), nullif(btrim(v_title_vi), ''), 'Feedback form'),
      jsonb_build_object(
        'form_id', jsonb_build_object('to', p_form_id),
        'import_mode', jsonb_build_object('to', p_import_mode),
        'question_count', jsonb_build_object('to', v_len)
      ),
      '{}'::jsonb
    );
  end if;

  return public.admin_get_feedback_form(p_form_id);
end;
$$;

revoke execute on function public.admin_save_feedback_form(
  integer, text, text, text, text, boolean, jsonb, timestamptz, timestamptz, boolean,
  text, text[], text[], text[], text
) from public, anon;
grant execute on function public.admin_save_feedback_form(
  integer, text, text, text, text, boolean, jsonb, timestamptz, timestamptz, boolean,
  text, text[], text[], text[], text
) to authenticated;

create or replace function public.admin_create_feedback_form(
  p_title text,
  p_title_vi text default '',
  p_description text default '',
  p_description_vi text default '',
  p_is_visible boolean default false,
  p_questions jsonb default '[]'::jsonb,
  p_opens_at timestamptz default null,
  p_closes_at timestamptz default null,
  p_allow_multiple_submissions boolean default true,
  p_audience_mode text default 'all',
  p_audience_plans text[] default '{}'::text[],
  p_audience_segments text[] default '{}'::text[],
  p_audience_emails text[] default '{}'::text[],
  p_source text default 'manual'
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
  v_aud_norm jsonb;
  v_aud_mode text;
  v_aud_plans text[];
  v_aud_segments text[];
  v_aud_emails text[];
  v_next_order integer := 0;
  v_new_id integer;
  v_len integer;
  v_idx integer;
  v_raw jsonb;
  v_norm jsonb;
  v_plans text[];
  v_segments text[];
  v_emails text[];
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
  if v_len > 100 then
    raise exception 'feedback_invalid_form:too_many_questions' using errcode = 'P0001';
  end if;
  if v_is_visible and v_len = 0 then
    raise exception 'feedback_empty_cannot_publish' using errcode = 'P0001';
  end if;

  v_aud_norm := public.feedback_validate_audience(
    'feedback_invalid_form',
    p_audience_mode,
    p_audience_plans,
    p_audience_segments,
    p_audience_emails
  );
  v_aud_mode := v_aud_norm ->> 'audience_mode';
  select coalesce(array_agg(x), '{}'::text[]) into v_aud_plans
  from jsonb_array_elements_text(v_aud_norm -> 'audience_plans') as x;
  select coalesce(array_agg(x), '{}'::text[]) into v_aud_segments
  from jsonb_array_elements_text(v_aud_norm -> 'audience_segments') as x;
  select coalesce(array_agg(x), '{}'::text[]) into v_aud_emails
  from jsonb_array_elements_text(v_aud_norm -> 'audience_emails') as x;

  select coalesce(max(sort_order) + 1, 0)
  into v_next_order
  from public.feedback_form_config
  where not is_archived;

  insert into public.feedback_form_config (
    title,
    title_vi,
    description,
    description_vi,
    is_visible,
    is_archived,
    sort_order,
    opens_at,
    closes_at,
    allow_multiple_submissions,
    audience_mode,
    audience_plans,
    audience_segments,
    audience_emails,
    updated_by
  )
  values (
    v_title,
    v_title_vi,
    v_desc,
    v_desc_vi,
    v_is_visible,
    false,
    v_next_order,
    p_opens_at,
    p_closes_at,
    v_allow_multiple,
    v_aud_mode,
    v_aud_plans,
    v_aud_segments,
    v_aud_emails,
    v_actor
  )
  returning id into v_new_id;

  for v_idx in 0 .. v_len - 1 loop
    v_raw := v_questions -> v_idx;
    v_norm := public.feedback_validate_question(v_idx, v_raw);

    select coalesce(array_agg(x), '{}'::text[]) into v_plans
    from jsonb_array_elements_text(v_norm -> 'audience_plans') as x;
    select coalesce(array_agg(x), '{}'::text[]) into v_segments
    from jsonb_array_elements_text(v_norm -> 'audience_segments') as x;
    select coalesce(array_agg(x), '{}'::text[]) into v_emails
    from jsonb_array_elements_text(v_norm -> 'audience_emails') as x;

    insert into public.feedback_questions (
      id,
      form_id,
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
      gen_random_uuid(),
      v_new_id,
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
    );
  end loop;

  if coalesce(p_source, 'manual') = 'xlsx_import' then
    perform public.log_admin_action(
      v_actor,
      'portal',
      'feedback_form_config.xlsx_import',
      'feedback_form_config',
      v_new_id::text,
      null,
      coalesce(nullif(btrim(v_title), ''), nullif(btrim(v_title_vi), ''), 'Feedback form'),
      jsonb_build_object(
        'form_id', jsonb_build_object('to', v_new_id),
        'import_mode', jsonb_build_object('to', 'create'),
        'question_count', jsonb_build_object('to', v_len)
      ),
      '{}'::jsonb
    );
  end if;

  return public.admin_get_feedback_form(v_new_id);
end;
$$;

revoke execute on function public.admin_create_feedback_form(
  text, text, text, text, boolean, jsonb, timestamptz, timestamptz, boolean,
  text, text[], text[], text[], text
) from public, anon;
grant execute on function public.admin_create_feedback_form(
  text, text, text, text, boolean, jsonb, timestamptz, timestamptz, boolean,
  text, text[], text[], text[], text
) to authenticated;

create or replace function public.admin_set_feedback_visibility(
  p_form_id integer,
  p_is_visible boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_cfg public.feedback_form_config;
  v_active_count integer := 0;
begin
  if not public.is_admin(v_actor) then
    raise exception 'admins only' using errcode = '42501';
  end if;

  select * into v_cfg from public.feedback_form_config where id = p_form_id;
  if not found then
    raise exception 'feedback_form_not_found' using errcode = 'P0001';
  end if;

  if coalesce(p_is_visible, false) then
    if v_cfg.is_archived then
      raise exception 'feedback_form_cannot_publish_archived' using errcode = 'P0001';
    end if;
    if length(btrim(v_cfg.title)) = 0 and length(btrim(v_cfg.title_vi)) = 0 then
      raise exception 'feedback_empty_cannot_publish' using errcode = 'P0001';
    end if;
    select count(*)::integer into v_active_count
    from public.feedback_questions where form_id = p_form_id and not is_archived;
    if v_active_count = 0 then
      raise exception 'feedback_empty_cannot_publish' using errcode = 'P0001';
    end if;
  end if;

  if v_cfg.is_visible is distinct from coalesce(p_is_visible, false) then
    update public.feedback_form_config
    set is_visible = coalesce(p_is_visible, false), updated_by = v_actor
    where id = p_form_id
    returning * into v_cfg;
  end if;

  return to_jsonb(v_cfg);
end;
$$;

revoke execute on function public.admin_set_feedback_visibility(integer, boolean) from public, anon;
grant execute on function public.admin_set_feedback_visibility(integer, boolean) to authenticated;

create or replace function public.admin_duplicate_feedback_form(
  p_form_id integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_src public.feedback_form_config;
  v_new_id integer;
  v_next_order integer := 0;
  v_title text := '';
  v_title_vi text := '';
  v_q public.feedback_questions;
begin
  if not public.is_admin(v_actor) then
    raise exception 'admins only' using errcode = '42501';
  end if;

  select * into v_src from public.feedback_form_config where id = p_form_id;
  if not found then
    raise exception 'feedback_form_not_found' using errcode = 'P0001';
  end if;

  if length(btrim(v_src.title)) > 0 then
    v_title := left(btrim(v_src.title), 193) || ' (Copy)';
  end if;
  if length(btrim(v_src.title_vi)) > 0 then
    v_title_vi := left(btrim(v_src.title_vi), 190) || ' (Bản sao)';
  end if;
  if length(btrim(v_title)) = 0 and length(btrim(v_title_vi)) = 0 then
    v_title := 'Feedback form (Copy)';
  end if;

  select coalesce(max(sort_order) + 1, 0)
  into v_next_order
  from public.feedback_form_config
  where not is_archived;

  insert into public.feedback_form_config (
    title,
    title_vi,
    description,
    description_vi,
    is_visible,
    is_archived,
    sort_order,
    opens_at,
    closes_at,
    allow_multiple_submissions,
    audience_mode,
    audience_plans,
    audience_segments,
    audience_emails,
    updated_by
  )
  values (
    v_title,
    v_title_vi,
    v_src.description,
    v_src.description_vi,
    false,
    false,
    v_next_order,
    v_src.opens_at,
    v_src.closes_at,
    v_src.allow_multiple_submissions,
    v_src.audience_mode,
    v_src.audience_plans,
    v_src.audience_segments,
    v_src.audience_emails,
    v_actor
  )
  returning id into v_new_id;

  for v_q in
    select * from public.feedback_questions
    where form_id = p_form_id and not is_archived
    order by sort_order asc, created_at asc
  loop
    insert into public.feedback_questions (
      id,
      form_id,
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
      gen_random_uuid(),
      v_new_id,
      v_q.question_type,
      v_q.prompt,
      v_q.prompt_vi,
      v_q.description,
      v_q.description_vi,
      v_q.required,
      v_q.sort_order,
      v_q.config,
      v_q.audience_mode,
      v_q.audience_plans,
      v_q.audience_segments,
      v_q.audience_emails,
      false
    );
  end loop;

  return public.admin_get_feedback_form(v_new_id);
end;
$$;

revoke execute on function public.admin_duplicate_feedback_form(integer) from public, anon;
grant execute on function public.admin_duplicate_feedback_form(integer) to authenticated;

create or replace function public.admin_archive_feedback_form(
  p_form_id integer,
  p_archived boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_cfg public.feedback_form_config;
  v_archived boolean := coalesce(p_archived, true);
begin
  if not public.is_admin(v_actor) then
    raise exception 'admins only' using errcode = '42501';
  end if;

  select * into v_cfg from public.feedback_form_config where id = p_form_id;
  if not found then
    raise exception 'feedback_form_not_found' using errcode = 'P0001';
  end if;

  update public.feedback_form_config
  set
    is_archived = v_archived,
    is_visible = case when v_archived then false else is_visible end,
    updated_by = v_actor
  where id = p_form_id
  returning * into v_cfg;

  return to_jsonb(v_cfg);
end;
$$;

revoke execute on function public.admin_archive_feedback_form(integer, boolean) from public, anon;
grant execute on function public.admin_archive_feedback_form(integer, boolean) to authenticated;

create or replace function public.admin_delete_feedback_form(
  p_form_id integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_cfg public.feedback_form_config;
begin
  if not public.is_admin(v_actor) then
    raise exception 'admins only' using errcode = '42501';
  end if;

  select * into v_cfg from public.feedback_form_config where id = p_form_id;
  if not found then
    raise exception 'feedback_form_not_found' using errcode = 'P0001';
  end if;

  if exists (select 1 from public.feedback_submissions s where s.form_id = p_form_id) then
    raise exception 'feedback_form_has_submissions' using errcode = 'P0001';
  end if;

  delete from public.feedback_form_config where id = p_form_id;

  return jsonb_build_object('deleted', true, 'id', p_form_id);
end;
$$;

revoke execute on function public.admin_delete_feedback_form(integer) from public, anon;
grant execute on function public.admin_delete_feedback_form(integer) to authenticated;

create or replace function public.admin_reorder_feedback_forms(
  p_form_ids integer[]
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_idx integer := 0;
  v_fid integer;
begin
  if not public.is_admin(v_actor) then
    raise exception 'admins only' using errcode = '42501';
  end if;

  if p_form_ids is not null then
    foreach v_fid in array p_form_ids loop
      update public.feedback_form_config
      set sort_order = v_idx, updated_by = v_actor
      where id = v_fid and sort_order is distinct from v_idx;
      v_idx := v_idx + 1;
    end loop;
  end if;

  return public.admin_list_feedback_forms(true);
end;
$$;

revoke execute on function public.admin_reorder_feedback_forms(integer[]) from public, anon;
grant execute on function public.admin_reorder_feedback_forms(integer[]) to authenticated;

create or replace function public.admin_feedback_summary(
  p_form_id integer,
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

  if not exists (select 1 from public.feedback_form_config where id = p_form_id) then
    raise exception 'feedback_form_not_found' using errcode = 'P0001';
  end if;

  select count(*)::integer, count(distinct s.user_id)::integer
  into v_total_submissions, v_unique_respondents
  from public.feedback_submissions s
  where s.form_id = p_form_id
    and (p_from is null or s.created_at >= p_from)
    and (p_to is null or s.created_at <= p_to)
    and (v_search = '' or strpos(s.search_text, v_search) > 0);

  for v_bucket in
    with filtered_subs as (
      select s.id, s.submitter_email
      from public.feedback_submissions s
      where s.form_id = p_form_id
        and (p_from is null or s.created_at >= p_from)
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
      where q.form_id = p_form_id
        and not q.is_archived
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
    v_use_live := found and v_live.form_id = p_form_id and not v_live.is_archived and v_live.question_type = v_bucket.question_type;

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
        where s.form_id = p_form_id
          and a.question_id is not distinct from v_bucket.question_id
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
          where s.form_id = p_form_id
            and v_bucket.question_type in ('multiple_choice', 'dropdown')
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
          where s.form_id = p_form_id
            and v_bucket.question_type = 'checkboxes'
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
            where s2.form_id = p_form_id
              and a2.question_id is not distinct from v_bucket.question_id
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
      where s.form_id = p_form_id
        and a.question_id is not distinct from v_bucket.question_id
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
      where s.form_id = p_form_id
        and a.question_id is not distinct from v_bucket.question_id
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
        where s.form_id = p_form_id
          and a.question_id is not distinct from v_bucket.question_id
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
        where s.form_id = p_form_id
          and a.question_id is not distinct from v_bucket.question_id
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
        where s.form_id = p_form_id
          and a.question_id is not distinct from v_bucket.question_id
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

revoke execute on function public.admin_feedback_summary(integer, timestamptz, timestamptz, text) from public, anon;
grant execute on function public.admin_feedback_summary(integer, timestamptz, timestamptz, text) to authenticated;

create or replace function public.admin_feedback_submissions(
  p_form_id integer,
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_search text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_search text := lower(btrim(coalesce(p_search, '')));
  v_limit integer := greatest(1, least(coalesce(p_limit, 50), 200));
  v_offset integer := greatest(0, coalesce(p_offset, 0));
  v_total integer := 0;
  v_rows jsonb := '[]'::jsonb;
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'admins only' using errcode = '42501';
  end if;

  if not exists (select 1 from public.feedback_form_config where id = p_form_id) then
    raise exception 'feedback_form_not_found' using errcode = 'P0001';
  end if;

  select count(*)::integer into v_total
  from public.feedback_submissions s
  where s.form_id = p_form_id
    and (p_from is null or s.created_at >= p_from)
    and (p_to is null or s.created_at <= p_to)
    and (v_search = '' or strpos(s.search_text, v_search) > 0);

  select coalesce(jsonb_agg(row_obj), '[]'::jsonb)
  into v_rows
  from (
    select jsonb_build_object(
      'id', s.id,
      'form_id', s.form_id,
      'user_id', s.user_id,
      'submitter_email', s.submitter_email,
      'submitter_name', s.submitter_name,
      'customer_context', s.customer_context,
      'form_snapshot', s.form_snapshot,
      'answer_count', s.answer_count,
      'question_count', s.question_count,
      'created_at', s.created_at
    ) as row_obj
    from public.feedback_submissions s
    where s.form_id = p_form_id
      and (p_from is null or s.created_at >= p_from)
      and (p_to is null or s.created_at <= p_to)
      and (v_search = '' or strpos(s.search_text, v_search) > 0)
    order by s.created_at desc, s.id desc
    limit v_limit offset v_offset
  ) sub;

  return jsonb_build_object('total', v_total, 'rows', v_rows);
end;
$$;

revoke execute on function public.admin_feedback_submissions(integer, timestamptz, timestamptz, text, integer, integer) from public, anon;
grant execute on function public.admin_feedback_submissions(integer, timestamptz, timestamptz, text, integer, integer) to authenticated;

create or replace function public.admin_feedback_export_batch(
  p_form_id integer,
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_search text default null,
  p_limit integer default 100,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_search text := lower(btrim(coalesce(p_search, '')));
  v_limit integer := greatest(1, least(coalesce(p_limit, 100), 200));
  v_offset integer := greatest(0, coalesce(p_offset, 0));
  v_total integer := 0;
  v_rows jsonb := '[]'::jsonb;
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'admins only' using errcode = '42501';
  end if;

  if not exists (select 1 from public.feedback_form_config where id = p_form_id) then
    raise exception 'feedback_form_not_found' using errcode = 'P0001';
  end if;

  select count(*)::integer into v_total
  from public.feedback_submissions s
  where s.form_id = p_form_id
    and (p_from is null or s.created_at >= p_from)
    and (p_to is null or s.created_at <= p_to)
    and (v_search = '' or strpos(s.search_text, v_search) > 0);

  select coalesce(jsonb_agg(row_obj), '[]'::jsonb)
  into v_rows
  from (
    select jsonb_build_object(
      'id', s.id,
      'form_id', s.form_id,
      'user_id', s.user_id,
      'submitter_email', s.submitter_email,
      'submitter_name', s.submitter_name,
      'customer_context', s.customer_context,
      'form_snapshot', s.form_snapshot,
      'answer_count', s.answer_count,
      'question_count', s.question_count,
      'created_at', s.created_at,
      'answers', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', a.id,
            'submission_id', a.submission_id,
            'question_id', a.question_id,
            'sort_order', a.sort_order,
            'question_type', a.question_type,
            'question_snapshot', a.question_snapshot,
            'answer_value', a.answer_value,
            'is_answered', a.is_answered,
            'created_at', a.created_at
          )
          order by a.sort_order asc
        )
        from public.feedback_submission_answers a
        where a.submission_id = s.id
      ), '[]'::jsonb)
    ) as row_obj
    from public.feedback_submissions s
    where s.form_id = p_form_id
      and (p_from is null or s.created_at >= p_from)
      and (p_to is null or s.created_at <= p_to)
      and (v_search = '' or strpos(s.search_text, v_search) > 0)
    order by s.created_at desc, s.id desc
    limit v_limit offset v_offset
  ) sub;

  return jsonb_build_object('total', v_total, 'rows', v_rows);
end;
$$;

revoke execute on function public.admin_feedback_export_batch(integer, timestamptz, timestamptz, text, integer, integer) from public, anon;
grant execute on function public.admin_feedback_export_batch(integer, timestamptz, timestamptz, text, integer, integer) to authenticated;
