-- Follow-up fix for 20261205000000_feedback_multi_forms.sql:
-- PostgreSQL POSIX regex treats \b as backspace (0x08) instead of word boundary (\y),
-- so the earlier constraint cleanup loop did not drop feedback_form_config_id_check (CHECK (id = 1)).
-- Drop the singleton check constraint explicitly and via \y word boundaries, then re-sync the sequence.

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

select setval(
  'public.feedback_form_config_id_seq',
  greatest(coalesce((select max(id) from public.feedback_form_config), 1), 1),
  true
);
