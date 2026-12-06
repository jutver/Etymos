-- Admin Storage Management (014-admin-storage):
--   1. Additive file_deleted_at / file_deleted_by tracking across parent tables
--      (student_verification_requests already has these from 20261109000000).
--   2. Update announcements_popup_has_content so removing an image-only pop-up's
--      image from Storage preserves the announcement record cleanly.
--   3. Tighten `documents` bucket RLS policies on storage.objects to strictly
--      owner-only (remove public.is_admin(auth.uid()) so admins can never read
--      or sign user document binaries directly). Never ALTER TABLE storage.objects.
--   4. Add targeted lookup indexes on parent tables for fast Storage joins.
--   5. Add MFA-gated read RPCs (admin_storage_overview, admin_list_storage_files)
--      and service_role-only deletion helpers (admin_storage_resolve_targets,
--      admin_storage_mark_files_deleted).
--   6. Extend admin_feedback_summary() file_answers with file_deleted_at.

-- ---------------------------------------------------------------------------
-- 1. File-deleted tracking columns on parent tables
-- ---------------------------------------------------------------------------

alter table public.documents
  add column if not exists file_deleted_at timestamptz,
  add column if not exists file_deleted_by uuid references public.profiles(id) on delete set null;

alter table public.support_attachments
  add column if not exists file_deleted_at timestamptz,
  add column if not exists file_deleted_by uuid references public.profiles(id) on delete set null;

alter table public.support_messages
  add column if not exists raw_email_deleted_at timestamptz,
  add column if not exists raw_email_deleted_by uuid references public.profiles(id) on delete set null;

alter table public.feedback_submission_answers
  add column if not exists file_deleted_at timestamptz,
  add column if not exists file_deleted_by uuid references public.profiles(id) on delete set null;

alter table public.announcements
  add column if not exists image_deleted_at timestamptz,
  add column if not exists image_deleted_by uuid references public.profiles(id) on delete set null;

-- ---------------------------------------------------------------------------
-- 2. Allow image-only pop-up announcements to retain their row after image removal
-- ---------------------------------------------------------------------------

alter table public.announcements
  drop constraint if exists announcements_popup_has_content;

alter table public.announcements
  add constraint announcements_popup_has_content
  check (
    kind <> 'popup'
    or length(btrim(coalesce(message, ''))) > 0
    or length(btrim(coalesce(message_vi, ''))) > 0
    or length(btrim(coalesce(title, ''))) > 0
    or length(btrim(coalesce(title_vi, ''))) > 0
    or image_path is not null
    or image_deleted_at is not null
  );

-- ---------------------------------------------------------------------------
-- 3. Tighten `documents` bucket RLS policies (strict document content privacy)
-- ---------------------------------------------------------------------------

drop policy if exists "documents_bucket_owner_read" on storage.objects;
create policy "documents_bucket_owner_read"
  on storage.objects for select
  using (
    bucket_id = 'documents'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "documents_bucket_owner_update" on storage.objects;
create policy "documents_bucket_owner_update"
  on storage.objects for update
  using (
    bucket_id = 'documents'
    and auth.uid()::text = (storage.foldername(name))[1]
  )
  with check (
    bucket_id = 'documents'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "documents_bucket_owner_delete" on storage.objects;
create policy "documents_bucket_owner_delete"
  on storage.objects for delete
  using (
    bucket_id = 'documents'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

-- ---------------------------------------------------------------------------
-- 4. Supporting parent lookup indexes
-- ---------------------------------------------------------------------------

create index if not exists student_verification_requests_storage_path_idx
  on public.student_verification_requests (storage_path);

create index if not exists support_attachments_path_idx
  on public.support_attachments (path);

create index if not exists support_messages_raw_email_path_idx
  on public.support_messages (raw_email_path)
  where raw_email_path is not null;

create index if not exists feedback_answers_storage_path_idx
  on public.feedback_submission_answers ((answer_value ->> 'storage_path'))
  where question_type = 'file_upload';

create index if not exists announcements_image_path_idx
  on public.announcements (image_path)
  where image_path is not null;

-- ---------------------------------------------------------------------------
-- 5. Safe UUID parsing helper
-- ---------------------------------------------------------------------------

create or replace function public.try_parse_uuid(p_text text)
returns uuid
language plpgsql
immutable
set search_path = public
as $$
begin
  if p_text is null then
    return null;
  end if;
  if p_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return p_text::uuid;
  end if;
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Internal unified storage inventory projection (definer-only helper)
-- ---------------------------------------------------------------------------

create or replace function public._admin_storage_inventory()
returns table (
  bucket_id text,
  storage_path text,
  category text,
  subtype text,
  display_name text,
  mime_type text,
  size_bytes bigint,
  uploaded_at timestamptz,
  owner_id uuid,
  owner_email text,
  owner_name text,
  owner_kind text,
  linked_record_id text,
  linked_record_label text,
  linked_record_secondary_id text,
  linked_status text,
  hygiene_group text,
  can_preview boolean
)
language plpgsql
stable
security definer
set search_path = public, storage
as $$
begin
  return query
  with raw_objects as (
    select
      o.bucket_id,
      o.name as storage_path,
      o.owner as storage_owner,
      coalesce(o.created_at, o.updated_at, now()) as uploaded_at,
      coalesce(
        case
          when (o.metadata ->> 'size') ~ '^[0-9]+$' then (o.metadata ->> 'size')::bigint
          else 0::bigint
        end,
        0::bigint
      ) as size_bytes,
      nullif(btrim(coalesce(o.metadata ->> 'mimetype', o.metadata ->> 'contentType', '')), '') as meta_mime,
      public.try_parse_uuid(split_part(o.name, '/', 1)) as folder_uid,
      case
        when o.bucket_id = 'documents'
          and o.name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$'
        then public.try_parse_uuid(regexp_replace(split_part(o.name, '/', 2), '\.pdf$', '', 'i'))
        else null
      end as parsed_doc_id,
      regexp_replace(o.name, '^.*/', '') as base_name
    from storage.objects o
    where o.bucket_id in (
      'documents',
      'student-verification',
      'support-attachments',
      'feedback-uploads',
      'announcement-images'
    )
      and o.name <> '.emptyFolderPlaceholder'
      and right(o.name, 23) <> '/.emptyFolderPlaceholder'
  ),
  vr_map as (
    select distinct on (vr.storage_path)
      vr.id,
      vr.user_id,
      vr.storage_path,
      vr.status
    from public.student_verification_requests vr
    order by vr.storage_path, vr.created_at desc
  ),
  sa_map as (
    select distinct on (sa.path)
      sa.path,
      sa.filename,
      sa.content_type,
      st.number as ticket_number,
      st.status as ticket_status,
      st.user_id as ticket_user_id,
      st.requester_email,
      st.requester_name
    from public.support_attachments sa
    join public.support_tickets st on st.id = sa.ticket_id
    order by sa.path, sa.created_at desc
  ),
  sm_map as (
    select distinct on (sm.raw_email_path)
      sm.raw_email_path,
      st.number as ticket_number,
      st.status as ticket_status,
      st.user_id as ticket_user_id,
      st.requester_email,
      st.requester_name
    from public.support_messages sm
    join public.support_tickets st on st.id = sm.ticket_id
    where sm.raw_email_path is not null
    order by sm.raw_email_path, sm.created_at desc
  ),
  fa_map as (
    select distinct on (a.answer_value ->> 'storage_path')
      (a.answer_value ->> 'storage_path') as storage_path,
      nullif(btrim(a.answer_value ->> 'file_name'), '') as file_name,
      nullif(btrim(a.answer_value ->> 'mime_type'), '') as mime_type,
      fs.id as submission_id,
      fs.form_id,
      fs.user_id as submitter_user_id,
      nullif(btrim(fs.submitter_email), '') as submitter_email,
      nullif(btrim(fs.submitter_name), '') as submitter_name,
      fc.title as form_title,
      fc.title_vi as form_title_vi,
      coalesce(fc.is_archived, false) as form_is_archived
    from public.feedback_submission_answers a
    join public.feedback_submissions fs on fs.id = a.submission_id
    left join public.feedback_form_config fc on fc.id = fs.form_id
    where a.question_type = 'file_upload'
      and nullif(a.answer_value ->> 'storage_path', '') is not null
    order by (a.answer_value ->> 'storage_path'), a.created_at desc
  ),
  ann_map as (
    select distinct on (ann.image_path)
      ann.id,
      ann.image_path,
      ann.kind,
      ann.title,
      ann.title_vi,
      ann.message,
      ann.message_vi,
      ann.is_active,
      ann.personal,
      ann.created_by,
      (
        select p_rec.id
        from public.announcement_emails ae
        join public.profiles p_rec on lower(btrim(p_rec.email)) = ae.email
        where ae.announcement_id = ann.id
        limit 1
      ) as target_user_id
    from public.announcements ann
    where ann.image_path is not null
    order by ann.image_path, ann.created_at desc
  ),
  joined as (
    select
      ro.bucket_id,
      ro.storage_path,
      case ro.bucket_id
        when 'documents' then 'documents'
        when 'student-verification' then 'verification'
        when 'support-attachments' then 'support'
        when 'feedback-uploads' then 'feedback'
        when 'announcement-images' then 'announcements'
      end as category,
      case
        when ro.bucket_id = 'documents' and ro.storage_path like '%/uploads/%' then 'temp_upload'
        when ro.bucket_id = 'support-attachments' then
          case
            when sa.path is not null then 'attachment'
            when sm.raw_email_path is not null or lower(ro.storage_path) like '%.eml' then 'raw_email'
            else 'attachment'
          end
        else null
      end as subtype,
      case ro.bucket_id
        when 'documents' then coalesce(nullif(btrim(d.file_name), ''), nullif(btrim(d.title), ''), ro.base_name)
        when 'support-attachments' then coalesce(nullif(btrim(sa.filename), ''), ro.base_name)
        when 'feedback-uploads' then coalesce(fa.file_name, ro.base_name)
        else ro.base_name
      end as display_name,
      coalesce(
        ro.meta_mime,
        case ro.bucket_id
          when 'support-attachments' then nullif(btrim(sa.content_type), '')
          when 'feedback-uploads' then fa.mime_type
          else null
        end,
        case
          when lower(ro.storage_path) like '%.pdf' then 'application/pdf'
          when lower(ro.storage_path) like '%.eml' then 'message/rfc822'
          when lower(ro.storage_path) like '%.png' then 'image/png'
          when lower(ro.storage_path) like '%.jpg' or lower(ro.storage_path) like '%.jpeg' then 'image/jpeg'
          when lower(ro.storage_path) like '%.webp' then 'image/webp'
          when lower(ro.storage_path) like '%.gif' then 'image/gif'
          else null
        end
      ) as mime_type,
      ro.size_bytes,
      ro.uploaded_at,
      case ro.bucket_id
        when 'documents' then coalesce(d.user_id, ro.folder_uid, ro.storage_owner)
        when 'student-verification' then coalesce(vr.user_id, ro.folder_uid, ro.storage_owner)
        when 'support-attachments' then coalesce(sa.ticket_user_id, sm.ticket_user_id, ro.storage_owner)
        when 'feedback-uploads' then coalesce(fa.submitter_user_id, ro.folder_uid, ro.storage_owner)
        when 'announcement-images' then coalesce(ann.created_by, ro.storage_owner)
      end as cand_owner_id,
      coalesce(sa.requester_email, sm.requester_email) as support_guest_email,
      coalesce(sa.requester_name, sm.requester_name) as support_guest_name,
      fa.submitter_email as feedback_email,
      fa.submitter_name as feedback_name,
      case ro.bucket_id
        when 'documents' then d.id::text
        when 'student-verification' then vr.id::text
        when 'support-attachments' then coalesce(sa.ticket_number, sm.ticket_number)::text
        when 'feedback-uploads' then fa.form_id::text
        when 'announcement-images' then ann.id::text
      end as linked_record_id,
      case ro.bucket_id
        when 'documents' then null::text
        when 'student-verification' then vr.status
        when 'support-attachments' then
          case
            when coalesce(sa.ticket_number, sm.ticket_number) is not null
              then '#' || coalesce(sa.ticket_number, sm.ticket_number)::text
            else null
          end
        when 'feedback-uploads' then
          coalesce(
            nullif(btrim(fa.form_title), ''),
            nullif(btrim(fa.form_title_vi), ''),
            case when fa.form_id is not null then 'Form #' || fa.form_id::text else null end
          )
        when 'announcement-images' then
          coalesce(
            nullif(btrim(ann.title), ''),
            nullif(btrim(ann.title_vi), ''),
            left(nullif(btrim(ann.message), ''), 60),
            left(nullif(btrim(ann.message_vi), ''), 60),
            ann.kind
          )
      end as linked_record_label,
      case ro.bucket_id
        when 'feedback-uploads' then fa.submission_id::text
        when 'announcement-images' then case when ann.personal then ann.target_user_id::text else null end
        else null::text
      end as linked_record_secondary_id,
      case ro.bucket_id
        when 'documents' then
          case
            when d.id is null then 'orphaned'
            when d.is_trashed then 'trashed'
            else 'active'
          end
        when 'student-verification' then coalesce(vr.status, 'orphaned')
        when 'support-attachments' then coalesce(sa.ticket_status, sm.ticket_status, 'orphaned')
        when 'feedback-uploads' then
          case
            when fa.submission_id is null then 'orphaned'
            when fa.form_is_archived then 'archived'
            else 'submitted'
          end
        when 'announcement-images' then
          case
            when ann.id is null then 'orphaned'
            when ann.is_active then 'active'
            else 'inactive'
          end
      end as linked_status,
      case when ro.bucket_id = 'documents' then false else true end as can_preview
    from raw_objects ro
    left join public.documents d
      on ro.bucket_id = 'documents'
      and ro.parsed_doc_id is not null
      and d.id = ro.parsed_doc_id
      and d.user_id = ro.folder_uid
    left join vr_map vr
      on ro.bucket_id = 'student-verification'
      and vr.storage_path = ro.storage_path
    left join sa_map sa
      on ro.bucket_id = 'support-attachments'
      and sa.path = ro.storage_path
    left join sm_map sm
      on ro.bucket_id = 'support-attachments'
      and sm.raw_email_path = ro.storage_path
    left join fa_map fa
      on ro.bucket_id = 'feedback-uploads'
      and fa.storage_path = ro.storage_path
    left join ann_map ann
      on ro.bucket_id = 'announcement-images'
      and ann.image_path = ro.storage_path
  )
  select
    j.bucket_id,
    j.storage_path,
    j.category,
    j.subtype,
    j.display_name,
    j.mime_type,
    j.size_bytes,
    j.uploaded_at,
    case
      when p.id is not null then p.id
      else null::uuid
    end as owner_id,
    case
      when p.id is not null then p.email
      when j.bucket_id = 'support-attachments' and j.support_guest_email is not null then j.support_guest_email
      when j.bucket_id = 'feedback-uploads' and j.feedback_email is not null then j.feedback_email
      else null::text
    end as owner_email,
    case
      when j.bucket_id = 'announcement-images' then
        coalesce(nullif(btrim(p.display_name), ''), nullif(btrim(p.email), ''), 'Admin')
      when p.id is not null then p.display_name
      when j.bucket_id = 'support-attachments' and j.support_guest_email is not null then j.support_guest_name
      when j.bucket_id = 'feedback-uploads' and j.feedback_email is not null then j.feedback_name
      else null::text
    end as owner_name,
    case
      when j.bucket_id = 'announcement-images' then 'admin'
      when p.id is not null then case when p.role = 'admin' then 'admin' else 'user' end
      when j.bucket_id = 'support-attachments' and j.support_guest_email is not null then 'guest'
      when j.bucket_id = 'feedback-uploads' and j.feedback_email is not null then 'deleted_user'
      when j.cand_owner_id is not null then 'deleted_user'
      else 'unknown'
    end as owner_kind,
    j.linked_record_id,
    j.linked_record_label,
    j.linked_record_secondary_id,
    j.linked_status,
    case
      when j.linked_status = 'orphaned' then 'orphaned'
      when j.bucket_id = 'documents' and j.linked_status = 'trashed' then 'reclaimable'
      when j.bucket_id = 'student-verification' and j.linked_status in ('approved', 'rejected') then 'reclaimable'
      when j.bucket_id = 'support-attachments' and j.linked_status in ('resolved', 'closed') then 'reclaimable'
      when j.bucket_id = 'feedback-uploads' and j.linked_status = 'archived' then 'reclaimable'
      when j.bucket_id = 'announcement-images' and j.linked_status = 'inactive' then 'reclaimable'
      else 'active'
    end as hygiene_group,
    j.can_preview
  from joined j
  left join public.profiles p on p.id = j.cand_owner_id;
end;
$$;

revoke execute on function public._admin_storage_inventory() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. Public MFA-gated Admin RPC: public.admin_storage_overview()
-- ---------------------------------------------------------------------------

create or replace function public.admin_storage_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, storage
as $$
declare
  v_total_bytes bigint := 0;
  v_total_files integer := 0;
  v_orphaned_count integer := 0;
  v_orphaned_bytes bigint := 0;
  v_reclaimable_count integer := 0;
  v_reclaimable_bytes bigint := 0;
  v_categories jsonb := '[]'::jsonb;
  v_top_owners jsonb := '[]'::jsonb;
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'Admins only.' using errcode = '42501';
  end if;

  with inv as (
    select * from public._admin_storage_inventory()
  ),
  totals as (
    select
      coalesce(sum(size_bytes), 0)::bigint as total_bytes,
      count(*)::integer as total_files,
      count(*) filter (where hygiene_group = 'orphaned')::integer as orphaned_count,
      coalesce(sum(size_bytes) filter (where hygiene_group = 'orphaned'), 0)::bigint as orphaned_bytes,
      count(*) filter (where hygiene_group = 'reclaimable')::integer as reclaimable_count,
      coalesce(sum(size_bytes) filter (where hygiene_group = 'reclaimable'), 0)::bigint as reclaimable_bytes
    from inv
  ),
  cat_defs(ord, category, bucket_id) as (
    values
      (1, 'documents', 'documents'),
      (2, 'verification', 'student-verification'),
      (3, 'support', 'support-attachments'),
      (4, 'feedback', 'feedback-uploads'),
      (5, 'announcements', 'announcement-images')
  ),
  cat_agg as (
    select
      cd.ord,
      cd.category,
      cd.bucket_id,
      count(inv.storage_path)::integer as file_count,
      coalesce(sum(inv.size_bytes), 0)::bigint as cat_bytes
    from cat_defs cd
    left join inv on inv.category = cd.category
    group by cd.ord, cd.category, cd.bucket_id
  ),
  owner_agg as (
    select
      case
        when inv.owner_id is not null then inv.owner_id::text
        else 'guest:' || lower(inv.owner_email)
      end as owner_key,
      inv.owner_id,
      max(inv.owner_email) as owner_email,
      max(inv.owner_name) as owner_name,
      case
        when inv.owner_id is not null then max(inv.owner_kind)
        else 'guest'
      end as owner_kind,
      count(*)::integer as file_count,
      coalesce(sum(inv.size_bytes), 0)::bigint as total_bytes
    from inv
    where inv.owner_kind in ('user', 'guest', 'admin')
      and (inv.owner_id is not null or inv.owner_email is not null)
    group by
      case
        when inv.owner_id is not null then inv.owner_id::text
        else 'guest:' || lower(inv.owner_email)
      end,
      inv.owner_id
    order by total_bytes desc, file_count desc, owner_key asc
    limit 10
  )
  select
    t.total_bytes,
    t.total_files,
    t.orphaned_count,
    t.orphaned_bytes,
    t.reclaimable_count,
    t.reclaimable_bytes,
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'category', c.category,
          'bucket_id', c.bucket_id,
          'file_count', c.file_count,
          'total_bytes', c.cat_bytes,
          'share_percent', case
            when t.total_bytes > 0 then round((c.cat_bytes::numeric / t.total_bytes::numeric) * 100, 1)
            else 0
          end
        )
        order by c.ord asc
      )
      from cat_agg c
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'owner_key', o.owner_key,
          'owner_id', o.owner_id,
          'owner_email', o.owner_email,
          'owner_name', o.owner_name,
          'owner_kind', o.owner_kind,
          'file_count', o.file_count,
          'total_bytes', o.total_bytes
        )
        order by o.total_bytes desc, o.file_count desc, o.owner_key asc
      )
      from owner_agg o
    ), '[]'::jsonb)
  into
    v_total_bytes,
    v_total_files,
    v_orphaned_count,
    v_orphaned_bytes,
    v_reclaimable_count,
    v_reclaimable_bytes,
    v_categories,
    v_top_owners
  from totals t;

  return jsonb_build_object(
    'total_bytes', v_total_bytes,
    'total_files', v_total_files,
    'categories', v_categories,
    'orphaned', jsonb_build_object('file_count', v_orphaned_count, 'total_bytes', v_orphaned_bytes),
    'reclaimable', jsonb_build_object('file_count', v_reclaimable_count, 'total_bytes', v_reclaimable_bytes),
    'top_owners', v_top_owners
  );
end;
$$;

revoke execute on function public.admin_storage_overview() from public, anon;
grant execute on function public.admin_storage_overview() to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Public MFA-gated Admin RPC: public.admin_list_storage_files(...)
-- ---------------------------------------------------------------------------

create or replace function public.admin_list_storage_files(
  p_category text default null,
  p_status text default null,
  p_owner_id uuid default null,
  p_owner_email text default null,
  p_search text default null,
  p_sort text default 'newest',
  p_limit integer default 25,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, storage
as $$
declare
  v_category text := nullif(btrim(coalesce(p_category, '')), '');
  v_status text := nullif(btrim(coalesce(p_status, '')), '');
  v_owner_email text := lower(nullif(btrim(coalesce(p_owner_email, '')), ''));
  v_search text := lower(btrim(coalesce(p_search, '')));
  v_sort text := case
    when p_sort in ('newest', 'oldest', 'largest', 'smallest') then p_sort
    else 'newest'
  end;
  v_limit integer := greatest(1, least(coalesce(p_limit, 25), 100));
  v_offset integer := greatest(0, coalesce(p_offset, 0));
  v_total integer := 0;
  v_rows jsonb := '[]'::jsonb;
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'Admins only.' using errcode = '42501';
  end if;

  if v_category is not null and v_category not in ('documents', 'verification', 'support', 'feedback', 'announcements') then
    v_category := '__invalid__';
  end if;

  if v_status is not null and v_status not in ('active', 'reclaimable', 'orphaned') then
    v_status := '__invalid__';
  end if;

  with filtered as (
    select inv.*
    from public._admin_storage_inventory() inv
    where (v_category is null or inv.category = v_category)
      and (v_status is null or inv.hygiene_group = v_status)
      and (p_owner_id is null or inv.owner_id = p_owner_id)
      and (v_owner_email is null or lower(coalesce(inv.owner_email, '')) = v_owner_email)
      and (
        v_search = ''
        or strpos(lower(coalesce(inv.display_name, '')), v_search) > 0
        or strpos(lower(coalesce(inv.storage_path, '')), v_search) > 0
        or strpos(lower(coalesce(inv.owner_email, '')), v_search) > 0
        or strpos(lower(coalesce(inv.owner_name, '')), v_search) > 0
        or strpos(lower(coalesce(inv.linked_record_label, '')), v_search) > 0
      )
  ),
  counted as (
    select count(*)::integer as total from filtered
  ),
  paged as (
    select *
    from filtered
    order by
      case when v_sort = 'largest' then size_bytes end desc nulls last,
      case when v_sort = 'smallest' then size_bytes end asc nulls last,
      case when v_sort = 'oldest' then uploaded_at end asc nulls last,
      case when v_sort <> 'oldest' then uploaded_at end desc nulls last,
      bucket_id asc,
      storage_path asc
    limit v_limit
    offset v_offset
  )
  select
    c.total,
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'bucket_id', r.bucket_id,
          'storage_path', r.storage_path,
          'category', r.category,
          'subtype', r.subtype,
          'display_name', r.display_name,
          'mime_type', r.mime_type,
          'size_bytes', r.size_bytes,
          'uploaded_at', r.uploaded_at,
          'owner_id', r.owner_id,
          'owner_email', r.owner_email,
          'owner_name', r.owner_name,
          'owner_kind', r.owner_kind,
          'linked_record_id', r.linked_record_id,
          'linked_record_label', r.linked_record_label,
          'linked_record_secondary_id', r.linked_record_secondary_id,
          'linked_status', r.linked_status,
          'hygiene_group', r.hygiene_group,
          'can_preview', case when r.bucket_id = 'documents' then false else r.can_preview end
        )
      )
      from paged r
    ), '[]'::jsonb)
  into v_total, v_rows
  from counted c;

  return jsonb_build_object(
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset,
    'rows', v_rows
  );
end;
$$;

revoke execute on function public.admin_list_storage_files(text, text, uuid, text, text, text, integer, integer) from public, anon;
grant execute on function public.admin_list_storage_files(text, text, uuid, text, text, text, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. Internal service_role RPC: public.admin_storage_resolve_targets(jsonb)
-- ---------------------------------------------------------------------------

create or replace function public.admin_storage_resolve_targets(p_items jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, storage
as $$
declare
  v_result jsonb := '[]'::jsonb;
begin
  with req as (
    select distinct on (elem ->> 'bucket_id', elem ->> 'storage_path')
      elem ->> 'bucket_id' as bucket_id,
      elem ->> 'storage_path' as storage_path,
      ord
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) with ordinality as t(elem, ord)
    where nullif(elem ->> 'bucket_id', '') is not null
      and nullif(elem ->> 'storage_path', '') is not null
    order by elem ->> 'bucket_id', elem ->> 'storage_path', ord
  ),
  inv as (
    select * from public._admin_storage_inventory()
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'bucket_id', r.bucket_id,
      'storage_path', r.storage_path,
      'exists', (i.storage_path is not null),
      'category', coalesce(
        i.category,
        case r.bucket_id
          when 'documents' then 'documents'
          when 'student-verification' then 'verification'
          when 'support-attachments' then 'support'
          when 'feedback-uploads' then 'feedback'
          when 'announcement-images' then 'announcements'
          else r.bucket_id
        end
      ),
      'subtype', i.subtype,
      'display_name', coalesce(i.display_name, regexp_replace(r.storage_path, '^.*/', '')),
      'size_bytes', coalesce(i.size_bytes, 0),
      'owner_id', i.owner_id,
      'owner_email', i.owner_email,
      'linked_record_id', i.linked_record_id
    )
    order by r.ord asc
  ), '[]'::jsonb)
  into v_result
  from req r
  left join inv i
    on i.bucket_id = r.bucket_id
    and i.storage_path = r.storage_path;

  return v_result;
end;
$$;

revoke execute on function public.admin_storage_resolve_targets(jsonb) from public, anon, authenticated;
grant execute on function public.admin_storage_resolve_targets(jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 10. Internal service_role RPC: public.admin_storage_mark_files_deleted(...)
-- ---------------------------------------------------------------------------

create or replace function public.admin_storage_mark_files_deleted(
  p_actor_id uuid,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, storage
as $$
declare
  v_now timestamptz := now();
  v_updated_documents integer := 0;
  v_updated_verifications integer := 0;
  v_updated_support_attachments integer := 0;
  v_updated_support_emails integer := 0;
  v_updated_feedback_answers integer := 0;
  v_updated_announcements integer := 0;
  v_deactivated_popups integer := 0;
begin
  -- 1. Documents ({user_id}/{doc_id}.pdf matching both documents.id and documents.user_id)
  with doc_targets as (
    select distinct
      public.try_parse_uuid(split_part(elem ->> 'storage_path', '/', 1)) as user_id,
      public.try_parse_uuid(regexp_replace(split_part(elem ->> 'storage_path', '/', 2), '\.pdf$', '', 'i')) as doc_id
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) as elem
    where (elem ->> 'bucket_id') = 'documents'
      and (elem ->> 'storage_path') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$'
  )
  update public.documents d
  set
    file_deleted_at = coalesce(d.file_deleted_at, v_now),
    file_deleted_by = coalesce(d.file_deleted_by, p_actor_id)
  from doc_targets t
  where d.id = t.doc_id
    and d.user_id = t.user_id
    and d.file_deleted_at is null;
  get diagnostics v_updated_documents = row_count;

  -- 2. Student verification requests (reusing columns from 20261109000000)
  with vr_targets as (
    select distinct elem ->> 'storage_path' as storage_path
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) as elem
    where (elem ->> 'bucket_id') = 'student-verification'
      and nullif(elem ->> 'storage_path', '') is not null
  )
  update public.student_verification_requests vr
  set
    file_deleted_at = coalesce(vr.file_deleted_at, v_now),
    file_deleted_by = coalesce(vr.file_deleted_by, p_actor_id)
  from vr_targets t
  where vr.storage_path = t.storage_path
    and vr.file_deleted_at is null;
  get diagnostics v_updated_verifications = row_count;

  -- 3a. Support attachments
  with sa_targets as (
    select distinct elem ->> 'storage_path' as storage_path
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) as elem
    where (elem ->> 'bucket_id') = 'support-attachments'
      and nullif(elem ->> 'storage_path', '') is not null
  )
  update public.support_attachments sa
  set
    file_deleted_at = coalesce(sa.file_deleted_at, v_now),
    file_deleted_by = coalesce(sa.file_deleted_by, p_actor_id)
  from sa_targets t
  where sa.path = t.storage_path
    and sa.file_deleted_at is null;
  get diagnostics v_updated_support_attachments = row_count;

  -- 3b. Support raw inbound emails
  with sm_targets as (
    select distinct elem ->> 'storage_path' as storage_path
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) as elem
    where (elem ->> 'bucket_id') = 'support-attachments'
      and nullif(elem ->> 'storage_path', '') is not null
  )
  update public.support_messages sm
  set
    raw_email_deleted_at = coalesce(sm.raw_email_deleted_at, v_now),
    raw_email_deleted_by = coalesce(sm.raw_email_deleted_by, p_actor_id)
  from sm_targets t
  where sm.raw_email_path = t.storage_path
    and sm.raw_email_deleted_at is null;
  get diagnostics v_updated_support_emails = row_count;

  -- 4. Feedback submission file upload answers
  with fa_targets as (
    select distinct elem ->> 'storage_path' as storage_path
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) as elem
    where (elem ->> 'bucket_id') = 'feedback-uploads'
      and nullif(elem ->> 'storage_path', '') is not null
  )
  update public.feedback_submission_answers fa
  set
    file_deleted_at = coalesce(fa.file_deleted_at, v_now),
    file_deleted_by = coalesce(fa.file_deleted_by, p_actor_id)
  from fa_targets t
  where fa.question_type = 'file_upload'
    and (fa.answer_value ->> 'storage_path') = t.storage_path
    and fa.file_deleted_at is null;
  get diagnostics v_updated_feedback_answers = row_count;

  -- 5. Announcements (clear image_path, stamp image_deleted_at/by, auto-deactivate image-only popups)
  with ann_targets as (
    select distinct elem ->> 'storage_path' as storage_path
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) as elem
    where (elem ->> 'bucket_id') = 'announcement-images'
      and nullif(elem ->> 'storage_path', '') is not null
  ),
  updated_ann as (
    update public.announcements a
    set
      image_path = null,
      image_deleted_at = v_now,
      image_deleted_by = p_actor_id,
      is_active = case
        when a.kind = 'popup'
          and length(btrim(coalesce(a.title, ''))) = 0
          and length(btrim(coalesce(a.title_vi, ''))) = 0
          and length(btrim(coalesce(a.message, ''))) = 0
          and length(btrim(coalesce(a.message_vi, ''))) = 0
        then false
        else a.is_active
      end
    from ann_targets t
    where a.image_path = t.storage_path
    returning
      a.id,
      (
        a.kind = 'popup'
        and length(btrim(coalesce(a.title, ''))) = 0
        and length(btrim(coalesce(a.title_vi, ''))) = 0
        and length(btrim(coalesce(a.message, ''))) = 0
        and length(btrim(coalesce(a.message_vi, ''))) = 0
      ) as was_image_only_popup
  )
  select
    count(*)::integer,
    count(*) filter (where was_image_only_popup)::integer
  into v_updated_announcements, v_deactivated_popups
  from updated_ann;

  return jsonb_build_object(
    'updated_documents', v_updated_documents,
    'updated_verifications', v_updated_verifications,
    'updated_support_attachments', v_updated_support_attachments,
    'updated_support_emails', v_updated_support_emails,
    'updated_feedback_answers', v_updated_feedback_answers,
    'updated_announcements', v_updated_announcements,
    'deactivated_popups', v_deactivated_popups
  );
end;
$$;

revoke execute on function public.admin_storage_mark_files_deleted(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.admin_storage_mark_files_deleted(uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 11. Extend public.admin_feedback_summary() with file_deleted_at on file_answers
-- ---------------------------------------------------------------------------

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
          'file_deleted_at', a.file_deleted_at,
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
