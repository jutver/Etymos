-- Feedback forms for signed-in users and admins (feature 012-feedback-forms):
--   * Singleton form configuration (feedback_form_config, id = 1) with
--     bilingual title/description and master Show/Hide toggle (is_visible).
--   * Question builder items (feedback_questions) supporting 7 Google-Forms-like
--     types, bilingual fields, question-level customer segment targeting, and
--     soft-archival when deleted after receiving answers.
--   * Immutable submissions (feedback_submissions) and answer snapshots
--     (feedback_submission_answers), writable only via submit_feedback().
--   * 8 SECURITY DEFINER RPCs enforcing MFA-gated admin access (is_admin()),
--     union (OR) segment evaluation, race-safe idempotent submit, summary
--     analytics, and 100-row nested CSV export batches.

-- ---------------------------------------------------------------------------
-- 1. Tables & Constraints
-- ---------------------------------------------------------------------------

create table public.feedback_form_config (
  id integer primary key default 1 check (id = 1),
  title text not null default '',
  title_vi text not null default '',
  description text not null default '',
  description_vi text not null default '',
  is_visible boolean not null default false,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint feedback_form_config_title_present
    check (length(btrim(title)) > 0 or length(btrim(title_vi)) > 0),
  constraint feedback_form_config_lengths
    check (
      char_length(title) <= 200
      and char_length(title_vi) <= 200
      and char_length(description) <= 2000
      and char_length(description_vi) <= 2000
    )
);

insert into public.feedback_form_config
  (id, title, title_vi, description, description_vi, is_visible)
values
  (1, 'Share your feedback', 'Gửi góp ý cho Etymos', '', '', false)
on conflict (id) do nothing;

alter table public.feedback_form_config enable row level security;

create policy "feedback_form_config_admin_all"
  on public.feedback_form_config for all
  to authenticated
  using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

create trigger feedback_form_config_set_updated_at
  before update on public.feedback_form_config
  for each row execute function public.set_updated_at();

create table public.feedback_questions (
  id uuid primary key default gen_random_uuid(),
  question_type text not null check (
    question_type in (
      'short_answer',
      'paragraph',
      'multiple_choice',
      'checkboxes',
      'dropdown',
      'linear_scale',
      'star_rating'
    )
  ),
  prompt text not null default '',
  prompt_vi text not null default '',
  description text not null default '',
  description_vi text not null default '',
  required boolean not null default false,
  sort_order integer not null default 0,
  config jsonb not null default '{}'::jsonb,
  audience_mode text not null default 'all' check (audience_mode in ('all', 'targeted')),
  audience_plans text[] not null default '{}'::text[],
  audience_segments text[] not null default '{}'::text[],
  audience_emails text[] not null default '{}'::text[],
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint feedback_questions_prompt_present
    check (length(btrim(prompt)) > 0 or length(btrim(prompt_vi)) > 0),
  constraint feedback_questions_lengths
    check (
      char_length(prompt) <= 500
      and char_length(prompt_vi) <= 500
      and char_length(description) <= 1000
      and char_length(description_vi) <= 1000
    ),
  constraint feedback_questions_audience_plans_valid
    check (audience_plans <@ array['free', 'student', 'professional']::text[]),
  constraint feedback_questions_audience_segments_valid
    check (audience_segments <@ array['purchased_pack', 'spent_pack', 'paying_customer', 'non_paying']::text[]),
  constraint feedback_questions_audience_mode_match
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
    )
);

create index feedback_questions_active_order_idx
  on public.feedback_questions (is_archived, sort_order, created_at);

alter table public.feedback_questions enable row level security;

create policy "feedback_questions_admin_all"
  on public.feedback_questions for all
  to authenticated
  using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

create trigger feedback_questions_set_updated_at
  before update on public.feedback_questions
  for each row execute function public.set_updated_at();

create table public.feedback_submissions (
  id uuid primary key default gen_random_uuid(),
  submission_key uuid not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  submitter_email text not null,
  submitter_name text,
  customer_context jsonb not null default '{}'::jsonb,
  form_snapshot jsonb not null default '{}'::jsonb,
  answer_count integer not null default 0,
  question_count integer not null default 0,
  search_text text not null default '',
  created_at timestamptz not null default now(),
  constraint feedback_submissions_user_key_uniq unique (user_id, submission_key)
);

create index feedback_submissions_user_created_idx
  on public.feedback_submissions (user_id, created_at desc, id desc);
create index feedback_submissions_created_idx
  on public.feedback_submissions (created_at desc, id desc);

alter table public.feedback_submissions enable row level security;

revoke insert, update, delete, truncate on public.feedback_submissions from anon, authenticated;

create policy "feedback_submissions_select_self"
  on public.feedback_submissions for select
  to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from public.feedback_form_config c
      where c.id = 1 and c.is_visible
    )
  );

create policy "feedback_submissions_select_admin"
  on public.feedback_submissions for select
  to authenticated
  using (public.is_admin(auth.uid()));

create table public.feedback_submission_answers (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.feedback_submissions(id) on delete cascade,
  question_id uuid references public.feedback_questions(id) on delete set null,
  sort_order integer not null default 0,
  question_type text not null check (
    question_type in (
      'short_answer',
      'paragraph',
      'multiple_choice',
      'checkboxes',
      'dropdown',
      'linear_scale',
      'star_rating'
    )
  ),
  question_snapshot jsonb not null,
  answer_value jsonb not null default '{}'::jsonb,
  is_answered boolean not null default false,
  created_at timestamptz not null default now()
);

create index feedback_answers_submission_order_idx
  on public.feedback_submission_answers (submission_id, sort_order);
create index feedback_answers_question_type_idx
  on public.feedback_submission_answers (question_id, question_type);

alter table public.feedback_submission_answers enable row level security;

revoke insert, update, delete, truncate on public.feedback_submission_answers from anon, authenticated;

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
      where c.id = 1 and c.is_visible
    )
  );

create policy "feedback_answers_select_admin"
  on public.feedback_submission_answers for select
  to authenticated
  using (public.is_admin(auth.uid()));

-- ---------------------------------------------------------------------------
-- 2. Admin Audit Log Trigger Support
-- ---------------------------------------------------------------------------

create or replace function public.log_admin_row_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_old jsonb;
  v_new jsonb;
  v_row jsonb;
  v_changes jsonb := '{}'::jsonb;
  v_key text;
  v_target_user uuid;
  v_target_id text;
  v_summary text;
begin
  if v_actor is null or not public.is_admin(v_actor) then
    return null;
  end if;

  v_old := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new := case when tg_op in ('UPDATE', 'INSERT') then to_jsonb(new) end;
  v_row := coalesce(v_new, v_old);

  if tg_op = 'UPDATE' then
    for v_key in select jsonb_object_keys(v_new) loop
      if not public.admin_log_ignored_column(v_key) and (v_new -> v_key) is distinct from (v_old -> v_key) then
        v_changes := v_changes || jsonb_build_object(v_key, jsonb_build_object(
          'from', public.admin_log_value(v_old -> v_key), 'to', public.admin_log_value(v_new -> v_key)));
      end if;
    end loop;
    if v_changes = '{}'::jsonb then
      return null;
    end if;
  else
    for v_key in select jsonb_object_keys(v_row) loop
      if not public.admin_log_ignored_column(v_key) and (v_row -> v_key) <> 'null'::jsonb then
        v_changes := v_changes || jsonb_build_object(v_key, jsonb_build_object(
          case when tg_op = 'INSERT' then 'to' else 'from' end, public.admin_log_value(v_row -> v_key)));
      end if;
    end loop;
  end if;

  begin
    v_target_user := case
      when tg_table_name = 'profiles' then (v_row ->> 'id')::uuid
      else coalesce((v_row ->> 'user_id')::uuid, (v_row ->> 'target_user_id')::uuid)
    end;
  exception when others then
    v_target_user := null;
  end;
  if v_target_user is null and v_row ? 'email' then
    select id into v_target_user from public.profiles where lower(email) = lower(v_row ->> 'email') limit 1;
  end if;

  if v_target_user = v_actor and tg_table_name <> 'profiles' then
    return null;
  end if;

  v_target_id := coalesce(v_row ->> 'id', v_row ->> 'key', v_row ->> 'code',
                          nullif(concat_ws('/', v_row ->> 'announcement_id', v_row ->> 'user_id', v_row ->> 'email'), ''));
  if tg_table_name = 'announcements' then
    v_summary := coalesce(
      nullif(btrim(v_row ->> 'title'), ''),
      nullif(btrim(v_row ->> 'title_vi'), ''),
      left(nullif(btrim(v_row ->> 'message'), ''), 120),
      left(nullif(btrim(v_row ->> 'message_vi'), ''), 120)
    );
  elsif tg_table_name = 'feedback_form_config' then
    v_summary := coalesce(
      nullif(btrim(v_row ->> 'title'), ''),
      nullif(btrim(v_row ->> 'title_vi'), ''),
      'Feedback form'
    );
  elsif tg_table_name = 'feedback_questions' then
    v_summary := coalesce(
      left(nullif(btrim(v_row ->> 'prompt'), ''), 120),
      left(nullif(btrim(v_row ->> 'prompt_vi'), ''), 120),
      v_row ->> 'question_type'
    );
  else
    v_summary := coalesce(v_row ->> 'email', v_row ->> 'title', v_row ->> 'subject', v_row ->> 'name',
                          v_row ->> 'code', v_row ->> 'key', v_row ->> 'file_name', v_row ->> 'payment_code',
                          v_row ->> 'label');
  end if;
  if v_summary is null and v_target_user is not null then
    select email into v_summary from public.profiles where id = v_target_user;
  end if;

  perform public.log_admin_action(
    v_actor, 'portal', tg_table_name || '.' || lower(tg_op), tg_table_name, v_target_id, v_target_user,
    v_summary, v_changes, '{}'::jsonb);
  return null;
exception when others then
  raise warning 'admin_action_log: trigger on % failed: %', tg_table_name, sqlerrm;
  return null;
end;
$$;

revoke all on function public.log_admin_row_change() from public, anon, authenticated;

create trigger admin_action_log
  after insert or update or delete on public.feedback_form_config
  for each row execute function public.log_admin_row_change();

create trigger admin_action_log
  after insert or update or delete on public.feedback_questions
  for each row execute function public.log_admin_row_change();

-- ---------------------------------------------------------------------------
-- 3. Internal Helpers (Never directly callable by clients)
-- ---------------------------------------------------------------------------

create or replace function public.feedback_user_context(p_user uuid)
returns table (
  email text,
  display_name text,
  effective_plan text,
  purchased_pack boolean,
  spent_pack boolean,
  paying_customer boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_email text := '';
  v_display_name text;
  v_plan_tier text := 'free';
  v_plan_expires timestamptz;
  v_standard integer := 0;
  v_premium integer := 0;
  v_effective_plan text := 'free';
  v_purchased_pack boolean := false;
  v_paying_customer boolean := false;
  v_spent_pack boolean := false;
  v_pack_checks integer := 0;
begin
  select
    coalesce(p.email, ''),
    p.display_name,
    p.plan_tier,
    p.plan_expires_at,
    coalesce(p.standard_credits, 0),
    coalesce(p.premium_credits, 0)
  into
    v_email,
    v_display_name,
    v_plan_tier,
    v_plan_expires,
    v_standard,
    v_premium
  from public.profiles p
  where p.id = p_user;

  if not found then
    return;
  end if;

  v_effective_plan := case
    when v_plan_tier <> 'free' and v_plan_expires is not null and v_plan_expires <= now() then 'free'
    else v_plan_tier
  end;

  select
    exists (
      select 1 from public.checkout_events c
      where c.user_id = p_user and c.kind = 'pack' and c.status = 'success'
    ),
    exists (
      select 1 from public.checkout_events c
      where c.user_id = p_user and c.status = 'success'
    )
  into v_purchased_pack, v_paying_customer;

  -- Authoritative 3-signal check for paid check-bundle usage:
  --   1) a non-sample document unlocked with a paid check
  --   2) purchased a pack + negative credit delta in user_activity_log
  --   3) legacy fallback: total purchased pack checks exceed current credit balance
  select coalesce(sum(coalesce(cp.checks, 0) * coalesce(ce.quantity, 1)), 0)
  into v_pack_checks
  from public.checkout_events ce
  join public.credit_packs cp on cp.id = ce.pack_id
  where ce.user_id = p_user
    and ce.kind = 'pack'
    and ce.status = 'success';

  v_spent_pack :=
    exists (
      select 1 from public.documents d
      where d.user_id = p_user
        and d.unlocked_tier is not null
        and not coalesce(d.is_sample, false)
    )
    or (
      v_purchased_pack
      and exists (
        select 1 from public.user_activity_log l
        where l.user_id = p_user
          and l.category = 'credits'
          and l.action = 'credits.changed'
          and coalesce((l.metadata ->> 'delta')::integer, 0) < 0
      )
    )
    or (
      v_pack_checks > 0
      and (v_standard + v_premium) < v_pack_checks
    );

  return query select
    v_email,
    v_display_name,
    v_effective_plan,
    v_purchased_pack,
    v_spent_pack,
    v_paying_customer;
end;
$$;

revoke execute on function public.feedback_user_context(uuid) from public, anon, authenticated;

create or replace function public.feedback_question_matches_user(
  p_audience_mode text,
  p_audience_plans text[],
  p_audience_segments text[],
  p_audience_emails text[],
  p_effective_plan text,
  p_purchased_pack boolean,
  p_spent_pack boolean,
  p_paying_customer boolean,
  p_email text
)
returns boolean
language sql
immutable
as $$
  select
    p_audience_mode = 'all'
    or (p_effective_plan = any(coalesce(p_audience_plans, '{}'::text[])))
    or ('purchased_pack' = any(coalesce(p_audience_segments, '{}'::text[])) and coalesce(p_purchased_pack, false))
    or ('spent_pack' = any(coalesce(p_audience_segments, '{}'::text[])) and coalesce(p_spent_pack, false))
    or ('paying_customer' = any(coalesce(p_audience_segments, '{}'::text[])) and coalesce(p_paying_customer, false))
    or ('non_paying' = any(coalesce(p_audience_segments, '{}'::text[])) and not coalesce(p_paying_customer, false))
    or (
      length(btrim(coalesce(p_email, ''))) > 0
      and lower(btrim(p_email)) = any(coalesce(p_audience_emails, '{}'::text[]))
    );
$$;

revoke execute on function public.feedback_question_matches_user(
  text, text[], text[], text[], text, boolean, boolean, boolean, text
) from public, anon, authenticated;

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
begin
  if v_type not in ('short_answer','paragraph','multiple_choice','checkboxes','dropdown','linear_scale','star_rating') then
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
-- 4. User RPCs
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
  v_can_submit boolean := false;
begin
  if v_user is null then
    return jsonb_build_object(
      'is_visible', false,
      'can_access_section', false,
      'can_submit', false,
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

  v_can_submit := jsonb_array_length(v_questions) > 0;

  return jsonb_build_object(
    'is_visible', true,
    'can_access_section', (v_can_submit or v_past_count > 0),
    'can_submit', v_can_submit,
    'past_submission_count', v_past_count,
    'form', jsonb_build_object(
      'title', v_cfg.title,
      'title_vi', v_cfg.title_vi,
      'description', v_cfg.description,
      'description_vi', v_cfg.description_vi,
      'updated_at', v_cfg.updated_at
    ),
    'questions', v_questions
  );
end;
$$;

revoke execute on function public.my_feedback_state() from public, anon;
grant execute on function public.my_feedback_state() to authenticated;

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
-- 5. Admin RPCs (MFA aal2 required via public.is_admin(auth.uid()))
-- ---------------------------------------------------------------------------

create or replace function public.admin_get_feedback_form()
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

  select * into v_cfg from public.feedback_form_config where id = 1;

  select coalesce(jsonb_agg(to_jsonb(q) order by q.sort_order asc, q.created_at asc), '[]'::jsonb)
  into v_questions
  from public.feedback_questions q
  where not q.is_archived;

  select count(*)::integer into v_total from public.feedback_submissions;

  select coalesce(jsonb_object_agg(q_id, cnt), '{}'::jsonb)
  into v_counts
  from (
    select a.question_id::text as q_id, count(*)::integer as cnt
    from public.feedback_submission_answers a
    join public.feedback_questions q on q.id = a.question_id
    where not q.is_archived and a.is_answered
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

revoke execute on function public.admin_get_feedback_form() from public, anon;
grant execute on function public.admin_get_feedback_form() to authenticated;

create or replace function public.admin_save_feedback_form(
  p_title text,
  p_title_vi text,
  p_description text,
  p_description_vi text,
  p_is_visible boolean,
  p_questions jsonb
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
        -- Diff before updating so untouched questions produce 0 audit rows.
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

  -- Retire removed active questions: soft-archive if answered, hard-delete if unused.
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
  then
    update public.feedback_form_config
    set
      title = v_title,
      title_vi = v_title_vi,
      description = v_desc,
      description_vi = v_desc_vi,
      is_visible = v_is_visible,
      updated_by = v_actor
    where id = 1;
  end if;

  return public.admin_get_feedback_form();
end;
$$;

revoke execute on function public.admin_save_feedback_form(text, text, text, text, boolean, jsonb) from public, anon;
grant execute on function public.admin_save_feedback_form(text, text, text, text, boolean, jsonb) to authenticated;

create or replace function public.admin_set_feedback_visibility(p_is_visible boolean)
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

  select * into v_cfg from public.feedback_form_config where id = 1;
  if coalesce(p_is_visible, false) then
    if length(btrim(v_cfg.title)) = 0 and length(btrim(v_cfg.title_vi)) = 0 then
      raise exception 'feedback_empty_cannot_publish' using errcode = 'P0001';
    end if;
    select count(*)::integer into v_active_count
    from public.feedback_questions where not is_archived;
    if v_active_count = 0 then
      raise exception 'feedback_empty_cannot_publish' using errcode = 'P0001';
    end if;
  end if;

  if v_cfg.is_visible is distinct from coalesce(p_is_visible, false) then
    update public.feedback_form_config
    set is_visible = coalesce(p_is_visible, false), updated_by = v_actor
    where id = 1
    returning * into v_cfg;
  end if;

  return to_jsonb(v_cfg);
end;
$$;

revoke execute on function public.admin_set_feedback_visibility(boolean) from public, anon;
grant execute on function public.admin_set_feedback_visibility(boolean) to authenticated;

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
      'text_answers', v_text_answers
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

create or replace function public.admin_feedback_submissions(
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

  select count(*)::integer into v_total
  from public.feedback_submissions s
  where (p_from is null or s.created_at >= p_from)
    and (p_to is null or s.created_at <= p_to)
    and (v_search = '' or strpos(s.search_text, v_search) > 0);

  select coalesce(jsonb_agg(row_obj), '[]'::jsonb)
  into v_rows
  from (
    select jsonb_build_object(
      'id', s.id,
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
    where (p_from is null or s.created_at >= p_from)
      and (p_to is null or s.created_at <= p_to)
      and (v_search = '' or strpos(s.search_text, v_search) > 0)
    order by s.created_at desc, s.id desc
    limit v_limit offset v_offset
  ) sub;

  return jsonb_build_object('total', v_total, 'rows', v_rows);
end;
$$;

revoke execute on function public.admin_feedback_submissions(timestamptz, timestamptz, text, integer, integer) from public, anon;
grant execute on function public.admin_feedback_submissions(timestamptz, timestamptz, text, integer, integer) to authenticated;

create or replace function public.admin_feedback_export_batch(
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

  select count(*)::integer into v_total
  from public.feedback_submissions s
  where (p_from is null or s.created_at >= p_from)
    and (p_to is null or s.created_at <= p_to)
    and (v_search = '' or strpos(s.search_text, v_search) > 0);

  select coalesce(jsonb_agg(row_obj), '[]'::jsonb)
  into v_rows
  from (
    select jsonb_build_object(
      'id', s.id,
      'user_id', s.user_id,
      'submitter_email', s.submitter_email,
      'submitter_name', s.submitter_name,
      'customer_context', s.customer_context,
      'form_snapshot', s.form_snapshot,
      'answer_count', s.answer_count,
      'question_count', s.question_count,
      'created_at', s.created_at,
      'answers', coalesce((
        select jsonb_agg(to_jsonb(a) order by a.sort_order asc, a.created_at asc)
        from public.feedback_submission_answers a
        where a.submission_id = s.id
      ), '[]'::jsonb)
    ) as row_obj
    from public.feedback_submissions s
    where (p_from is null or s.created_at >= p_from)
      and (p_to is null or s.created_at <= p_to)
      and (v_search = '' or strpos(s.search_text, v_search) > 0)
    order by s.created_at desc, s.id desc
    limit v_limit offset v_offset
  ) sub;

  return jsonb_build_object('total', v_total, 'rows', v_rows);
end;
$$;

revoke execute on function public.admin_feedback_export_batch(timestamptz, timestamptz, text, integer, integer) from public, anon;
grant execute on function public.admin_feedback_export_batch(timestamptz, timestamptz, text, integer, integer) to authenticated;
