"""
Contract & database integration tests for
supabase/migrations/20261206000000_admin_storage_management.sql.

Part A validates the SQL migration statically on every environment (additive
columns, announcements constraint, owner-only documents RLS privacy tightening,
indexes, zero ALTER TABLE storage.objects, REVOKE/GRANT security gates).

Part B executes live PostgreSQL integration tests via pgserver/psycopg when
installed: admin_storage_overview(), admin_list_storage_files(), 5-category +
orphan + non-UUID + .emptyFolderPlaceholder handling, 1-to-1 cardinality,
aal2 MFA / non-admin 42501 guards, documents bucket RLS blocking admins while
allowing owners, admin_storage_mark_files_deleted() across all 5 parent tables
(including image-only popup deactivation), admin_feedback_summary()
file_deleted_at output, and a 1,000+-object scale/latency check (SC-005).
"""
from __future__ import annotations

import json
import re
import time
import uuid
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
MIGRATION_PATH = REPO_ROOT / "supabase" / "migrations" / "20261206000000_admin_storage_management.sql"


# ---------------------------------------------------------------------------
# Part A: Static SQL Migration Contract Tests (always run)
# ---------------------------------------------------------------------------


def test_storage_migration_never_alters_storage_objects():
    sql = MIGRATION_PATH.read_text(encoding="utf-8")
    sql_no_comments = re.sub(r"--[^\n]*", "", sql)
    assert not re.search(r"alter\s+table\s+storage\.objects", sql_no_comments, re.I), (
        "Hosted Supabase postgres role does not own storage.objects; never ALTER TABLE storage.objects."
    )


def test_storage_migration_adds_file_deleted_columns_and_indexes():
    sql = MIGRATION_PATH.read_text(encoding="utf-8")
    for table, col_prefix in (
        ("public.documents", "file_deleted"),
        ("public.support_attachments", "file_deleted"),
        ("public.support_messages", "raw_email_deleted"),
        ("public.feedback_submission_answers", "file_deleted"),
        ("public.announcements", "image_deleted"),
    ):
        assert f"alter table {table}" in sql
        assert f"add column if not exists {col_prefix}_at timestamptz" in sql
        assert f"add column if not exists {col_prefix}_by uuid" in sql

    assert "drop constraint if exists announcements_popup_has_content" in sql
    assert "or image_deleted_at is not null" in sql

    for idx in (
        "student_verification_requests_storage_path_idx",
        "support_attachments_path_idx",
        "support_messages_raw_email_path_idx",
        "feedback_answers_storage_path_idx",
        "announcements_image_path_idx",
    ):
        assert f"create index if not exists {idx}" in sql


def test_storage_migration_tightens_documents_bucket_rls_to_owner_only():
    sql = MIGRATION_PATH.read_text(encoding="utf-8")
    for policy in (
        "documents_bucket_owner_read",
        "documents_bucket_owner_update",
        "documents_bucket_owner_delete",
    ):
        pattern = rf'create policy "{policy}".*?;'
        m = re.search(pattern, sql, re.S | re.I)
        assert m is not None, f"Missing recreated policy {policy}"
        block = m.group(0)
        assert "bucket_id = 'documents'" in block
        assert "auth.uid()::text = (storage.foldername(name))[1]" in block
        assert "is_admin" not in block, f"Admin access must be removed from {policy}"


def test_storage_migration_rpc_permissions_and_privacy_invariants():
    sql = MIGRATION_PATH.read_text(encoding="utf-8")

    # Public MFA-gated admin read RPCs
    for fn in ("admin_storage_overview", "admin_list_storage_files"):
        assert f"create or replace function public.{fn}" in sql
        body = sql.split(f"create or replace function public.{fn}")[1].split("$$;")[0]
        assert "public.is_admin(auth.uid())" in body
        assert "42501" in body
        assert "language plpgsql" in body
        assert "security definer" in body
        assert "set search_path = public, storage" in body

    assert "revoke execute on function public.admin_storage_overview() from public, anon;" in sql
    assert "grant execute on function public.admin_storage_overview() to authenticated;" in sql
    assert "revoke execute on function public.admin_list_storage_files(text, text, uuid, text, text, text, integer, integer) from public, anon;" in sql
    assert "grant execute on function public.admin_list_storage_files(text, text, uuid, text, text, text, integer, integer) to authenticated;" in sql

    # Internal service_role-only RPCs & private helper
    assert "revoke execute on function public._admin_storage_inventory() from public, anon, authenticated;" in sql
    assert "revoke execute on function public.admin_storage_resolve_targets(jsonb) from public, anon, authenticated;" in sql
    assert "grant execute on function public.admin_storage_resolve_targets(jsonb) to service_role;" in sql
    assert "revoke execute on function public.admin_storage_mark_files_deleted(uuid, jsonb) from public, anon, authenticated;" in sql
    assert "grant execute on function public.admin_storage_mark_files_deleted(uuid, jsonb) to service_role;" in sql

    # Privacy & data integrity invariants
    assert "case when ro.bucket_id = 'documents' then false else true end as can_preview" in sql
    assert "public.try_parse_uuid(" in sql
    assert ".emptyFolderPlaceholder" in sql
    assert "'file_deleted_at', a.file_deleted_at" in sql


# ---------------------------------------------------------------------------
# Part B: Live PostgreSQL Integration Tests (run when pgserver/psycopg present)
# ---------------------------------------------------------------------------


@pytest.fixture(scope="module")
def db(tmp_path_factory):
    pgserver = pytest.importorskip("pgserver")
    psycopg = pytest.importorskip("psycopg")
    from tests.test_payments_sql import MIGRATIONS, SEED, SUPABASE_STUB

    server = pgserver.get_server(str(tmp_path_factory.mktemp("pg_storage")), cleanup_mode="stop")
    with psycopg.connect(server.get_uri(), autocommit=True) as conn:
        conn.execute(SUPABASE_STUB)
        for migration in MIGRATIONS:
            conn.execute(migration.read_text(encoding="utf-8"))
        conn.execute(SEED.read_text(encoding="utf-8"))
        yield conn
    server.cleanup()


def _make_user(db, *, email: str | None = None, name: str | None = None, admin: bool = False) -> str:
    uid = str(uuid.uuid4())
    email = email or f"{uid[:8]}@example.com"
    db.execute("insert into auth.users (id, email) values (%s, %s)", (uid, email))
    if name is not None:
        db.execute("update public.profiles set display_name = %s where id = %s", (name, uid))
    if admin:
        db.execute("update public.profiles set role = 'admin' where id = %s", (uid,))
    return uid


def _insert_obj(db, bucket: str, name: str, *, size: int = 1024, mime: str = "application/pdf", owner: str | None = None):
    db.execute(
        """insert into storage.objects (bucket_id, name, owner, metadata)
           values (%s, %s, %s, %s::jsonb)""",
        (bucket, name, owner, json.dumps({"size": size, "mimetype": mime})),
    )


def _as_user(db, user_id: str, sql: str, params=(), *, aal: str = "aal2"):
    with db.transaction():
        db.execute("set local role authenticated")
        db.execute("select set_config('request.jwt.claim.sub', %s, true)", (user_id,))
        db.execute("select set_config('request.jwt.claim.role', 'authenticated', true)")
        db.execute("select set_config('request.jwt.claim.aal', %s, true)", (aal,))
        return db.execute(sql, params).fetchall()


def _as_service(db, sql: str, params=()):
    with db.transaction():
        db.execute("set local role service_role")
        return db.execute(sql, params).fetchall()


def test_storage_rpcs_enforce_mfa_admin_and_documents_rls_privacy(db):
    psycopg = pytest.importorskip("psycopg")
    admin_id = _make_user(db, email="admin@example.com", name="Admin One", admin=True)
    user_id = _make_user(db, email="alice@example.com", name="Alice Student")

    doc_id = str(uuid.uuid4())
    doc_path = f"{user_id}/{doc_id}.pdf"
    db.execute(
        "insert into public.documents (id, user_id, title, file_name) values (%s, %s, 'Thesis', 'thesis.pdf')",
        (doc_id, user_id),
    )
    _insert_obj(db, "documents", doc_path, size=4096, mime="application/pdf", owner=user_id)

    # Non-admin denied (42501)
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        _as_user(db, user_id, "select public.admin_storage_overview()")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        _as_user(db, user_id, "select public.admin_list_storage_files()")

    # aal1 admin denied (42501)
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        _as_user(db, admin_id, "select public.admin_storage_overview()", aal="aal1")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        _as_user(db, admin_id, "select public.admin_list_storage_files()", aal="aal1")

    # Under storage.objects RLS, aal2 admin sees 0 rows in documents bucket for another user
    admin_rows = _as_user(
        db, admin_id, "select name from storage.objects where bucket_id = 'documents' and name = %s", (doc_path,)
    )
    assert admin_rows == []

    # Document owner still sees their own file
    owner_rows = _as_user(
        db, user_id, "select name from storage.objects where bucket_id = 'documents' and name = %s", (doc_path,), aal="aal1"
    )
    assert owner_rows == [(doc_path,)]


def test_storage_overview_list_all_five_categories_orphans_and_marking(db):
    admin_id = _make_user(db, email="admin2@example.com", name="Admin Two", admin=True)
    user_id = _make_user(db, email="bob@example.com", name="Bob User")

    # Clear storage objects from prior test
    db.execute("delete from storage.objects")

    # 1. Documents: active + trashed + temp upload + non-UUID orphan + placeholder
    doc_active = str(uuid.uuid4())
    doc_trashed = str(uuid.uuid4())
    db.execute(
        "insert into public.documents (id, user_id, title, file_name, is_trashed) values (%s, %s, 'Essay', 'essay.pdf', false)",
        (doc_active, user_id),
    )
    db.execute(
        "insert into public.documents (id, user_id, title, file_name, is_trashed) values (%s, %s, 'Old', 'old.pdf', true)",
        (doc_trashed, user_id),
    )
    _insert_obj(db, "documents", f"{user_id}/{doc_active}.pdf", size=5000, mime="application/pdf", owner=user_id)
    _insert_obj(db, "documents", f"{user_id}/{doc_trashed}.pdf", size=3000, mime="application/pdf", owner=user_id)
    _insert_obj(db, "documents", f"{user_id}/uploads/tmp-123.pdf", size=1000, mime="application/pdf", owner=user_id)
    _insert_obj(db, "documents", "not-a-uuid/orphan-file.pdf", size=0, mime="application/pdf")
    _insert_obj(db, "documents", f"{user_id}/.emptyFolderPlaceholder", size=0, mime="application/octet-stream")

    # 2. Verification image (approved -> reclaimable)
    vr_path = f"{user_id}/id-card.png"
    db.execute(
        "insert into public.student_verification_requests (user_id, storage_path, status) values (%s, %s, 'approved')",
        (user_id, vr_path),
    )
    _insert_obj(db, "student-verification", vr_path, size=2000, mime="image/png", owner=user_id)

    # 3. Support files: guest attachment + raw email (open -> active)
    t_row = db.execute(
        """insert into public.support_tickets (requester_email, requester_name, subject, status)
           values ('guest@example.org', 'Guest Person', 'Help me', 'open') returning id, number"""
    ).fetchone()
    ticket_id, ticket_number = t_row[0], t_row[1]
    raw_path = f"tickets/{ticket_id}/inbound.eml"
    m_row = db.execute(
        """insert into public.support_messages (ticket_id, author_type, body, channel, raw_email_path)
           values (%s, 'user', 'hello', 'email', %s) returning id""",
        (ticket_id, raw_path),
    ).fetchone()
    msg_id = m_row[0]
    att_path = f"tickets/{ticket_id}/shot.png"
    db.execute(
        """insert into public.support_attachments (ticket_id, message_id, path, filename, content_type, size_bytes)
           values (%s, %s, %s, 'shot.png', 'image/png', 1500)""",
        (ticket_id, msg_id, att_path),
    )
    _insert_obj(db, "support-attachments", att_path, size=1500, mime="image/png")
    _insert_obj(db, "support-attachments", raw_path, size=800, mime="message/rfc822")

    # 4. Feedback upload (submitted -> active)
    fb_path = f"{user_id}/fb-1.pdf"
    sub_id = db.execute(
        """insert into public.feedback_submissions (form_id, submission_key, user_id, submitter_email, submitter_name, customer_context, form_snapshot)
           values (1, %s, %s, 'bob@example.com', 'Bob User', '{}'::jsonb, '{"title":"Feedback"}'::jsonb) returning id""",
        (str(uuid.uuid4()), user_id),
    ).fetchone()[0]
    db.execute(
        """insert into public.feedback_submission_answers (submission_id, sort_order, question_type, question_snapshot, answer_value, is_answered)
           values (%s, 0, 'file_upload', '{"prompt":"Upload"}'::jsonb, %s::jsonb, true)""",
        (sub_id, json.dumps({"storage_path": fb_path, "file_name": "fb-1.pdf", "mime_type": "application/pdf", "size_bytes": 1200})),
    )
    _insert_obj(db, "feedback-uploads", fb_path, size=1200, mime="application/pdf", owner=user_id)

    # 5. Announcement image: image-only popup (active) + unowned fallback announcement image
    ann_path = "popup-only.webp"
    ann_id = db.execute(
        """insert into public.announcements (kind, title, message, title_vi, message_vi, image_path, is_active, created_by)
           values ('popup', '', '', '', '', %s, true, %s) returning id""",
        (ann_path, admin_id),
    ).fetchone()[0]
    _insert_obj(db, "announcement-images", ann_path, size=2500, mime="image/webp", owner=admin_id)
    _insert_obj(db, "announcement-images", "orphan-banner.png", size=500, mime="image/png")

    # Overview totals: 10 real objects (placeholder excluded!), total bytes = 17500
    overview = _as_user(db, admin_id, "select public.admin_storage_overview()")[0][0]
    assert overview["total_files"] == 10
    assert overview["total_bytes"] == 17500
    assert len(overview["categories"]) == 5
    assert sum(c["file_count"] for c in overview["categories"]) == 10
    assert sum(c["total_bytes"] for c in overview["categories"]) == 17500
    # Disjoint orphaned (temp_upload + not-a-uuid + orphan-banner = 3 files, 1500 bytes)
    # vs reclaimable (doc_trashed + vr approved = 2 files, 5000 bytes)
    assert overview["orphaned"] == {"file_count": 3, "total_bytes": 1500}
    assert overview["reclaimable"] == {"file_count": 2, "total_bytes": 5000}
    # Top owners only include identifiable owners (owner_id or owner_email non-null)
    for owner in overview["top_owners"]:
        assert owner["owner_id"] is not None or owner["owner_email"] is not None

    # List files: documents always have can_preview = false; non-documents have can_preview = true
    page = _as_user(db, admin_id, "select public.admin_list_storage_files(p_sort => 'largest', p_limit => 50)")[0][0]
    assert page["total"] == 10
    rows = page["rows"]
    assert [r["size_bytes"] for r in rows] == sorted([r["size_bytes"] for r in rows], reverse=True)
    for r in rows:
        if r["category"] == "documents":
            assert r["can_preview"] is False
        else:
            assert r["can_preview"] is True

    # Filter by support ticket number search & hygiene_group = 'reclaimable'
    ticket_page = _as_user(
        db, admin_id, "select public.admin_list_storage_files(p_search => %s)", (f"#{ticket_number}",)
    )[0][0]
    assert ticket_page["total"] == 2
    assert {r["subtype"] for r in ticket_page["rows"]} == {"attachment", "raw_email"}
    assert all(r["owner_kind"] == "guest" and r["owner_email"] == "guest@example.org" for r in ticket_page["rows"])

    reclaim_page = _as_user(
        db, admin_id, "select public.admin_list_storage_files(p_status => 'reclaimable')"
    )[0][0]
    assert reclaim_page["total"] == overview["reclaimable"]["file_count"]

    # Mark deleted across all 5 categories via service_role RPC
    items = [
        {"bucket_id": "documents", "storage_path": f"{user_id}/{doc_active}.pdf"},
        {"bucket_id": "student-verification", "storage_path": vr_path},
        {"bucket_id": "support-attachments", "storage_path": att_path},
        {"bucket_id": "support-attachments", "storage_path": raw_path},
        {"bucket_id": "feedback-uploads", "storage_path": fb_path},
        {"bucket_id": "announcement-images", "storage_path": ann_path},
    ]
    res = _as_service(
        db, "select public.admin_storage_mark_files_deleted(%s::uuid, %s::jsonb)", (admin_id, json.dumps(items))
    )[0][0]
    assert res == {
        "updated_documents": 1,
        "updated_verifications": 1,
        "updated_support_attachments": 1,
        "updated_support_emails": 1,
        "updated_feedback_answers": 1,
        "updated_announcements": 1,
        "deactivated_popups": 1,
    }

    # Image-only popup kept intact with image_path=null, image_deleted_at set, and is_active=false
    ann_row = db.execute(
        "select image_path, image_deleted_at, is_active from public.announcements where id = %s", (ann_id,)
    ).fetchone()
    assert ann_row[0] is None and ann_row[1] is not None and ann_row[2] is False

    # admin_feedback_summary emits file_deleted_at
    fb_summary = _as_user(db, admin_id, "select public.admin_feedback_summary(1)")[0][0]
    file_qs = [q for q in fb_summary["questions"] if q["question_type"] == "file_upload"]
    assert len(file_qs) == 1
    assert file_qs[0]["file_answers"][0]["file_deleted_at"] is not None


def test_storage_inventory_scale_over_1000_files_under_2s(db):
    admin_id = _make_user(db, email="scale-admin@example.com", admin=True)
    user_id = _make_user(db, email="scale-user@example.com")
    db.execute("delete from storage.objects")

    db.execute(
        """
        insert into storage.objects (bucket_id, name, owner, metadata)
        select
          (array['documents','student-verification','support-attachments','feedback-uploads','announcement-images'])[1 + (g % 5)],
          %s || '/bulk-' || g || '.pdf',
          %s::uuid,
          jsonb_build_object('size', (g * 1024), 'mimetype', 'application/pdf')
        from generate_series(1, 1050) as g
        """,
        (user_id, user_id),
    )

    t0 = time.monotonic()
    overview = _as_user(db, admin_id, "select public.admin_storage_overview()")[0][0]
    page = _as_user(
        db,
        admin_id,
        "select public.admin_list_storage_files(p_category => 'documents', p_sort => 'largest', p_limit => 25, p_offset => 25)",
    )[0][0]
    elapsed = time.monotonic() - t0

    assert overview["total_files"] == 1050
    assert page["total"] == 210
    assert len(page["rows"]) == 25
    assert elapsed < 2.0, f"Storage RPCs took {elapsed:.2f}s for 1,050 files (SC-005 limit: 2.0s)"
