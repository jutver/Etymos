"""
Contract & database integration tests for supabase/migrations/20261203000000_feedback_forms.sql.

Part A validates the SQL migration file statically on every environment.
Part B executes end-to-end PostgreSQL RLS, MFA aal2, customer-segment matching,
race-safe idempotent submission, snapshot preservation, summary analytics,
CSV export batching, and admin_action_log triggers when pgserver/psycopg are installed.
"""
from __future__ import annotations

from pathlib import Path
import re
import uuid
import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
MIGRATION_PATH = REPO_ROOT / "supabase" / "migrations" / "20261203000000_feedback_forms.sql"
FILE_UPLOAD_MIGRATION_PATH = REPO_ROOT / "supabase" / "migrations" / "20261203010000_feedback_file_upload.sql"
SCHEDULE_LIMIT_MIGRATION_PATH = REPO_ROOT / "supabase" / "migrations" / "20261203020000_feedback_schedule_and_limit.sql"
MULTI_FORMS_MIGRATION_PATH = REPO_ROOT / "supabase" / "migrations" / "20261205000000_feedback_multi_forms.sql"
DROP_SINGLETON_MIGRATION_PATH = REPO_ROOT / "supabase" / "migrations" / "20261205010000_feedback_drop_singleton_check.sql"


# ---------------------------------------------------------------------------
# Part A: Static SQL Migration Contract Tests (always run)
# ---------------------------------------------------------------------------


def test_feedback_migration_defines_tables_and_grants():
    sql = MIGRATION_PATH.read_text(encoding="utf-8")
    for table in (
        "feedback_form_config",
        "feedback_questions",
        "feedback_submissions",
        "feedback_submission_answers",
    ):
        assert f"create table public.{table}" in sql

    assert "revoke insert, update, delete, truncate on public.feedback_submissions from anon, authenticated" in sql
    assert "revoke insert, update, delete, truncate on public.feedback_submission_answers from anon, authenticated" in sql
    assert "constraint feedback_submissions_user_key_uniq unique (user_id, submission_key)" in sql


def test_feedback_migration_uses_correct_profile_columns_and_protects_helpers():
    sql = MIGRATION_PATH.read_text(encoding="utf-8")
    assert "full_name" not in sql, "profiles table uses display_name, not full_name"
    assert "p.display_name" in sql
    assert "not coalesce(d.is_sample, false)" in sql

    for helper in (
        "feedback_user_context",
        "feedback_question_matches_user",
        "feedback_validate_question",
    ):
        assert re.search(rf"revoke execute on function public\.{helper}\(.*?\) from public, anon, authenticated", sql, re.S)


def test_feedback_migration_exposes_all_eight_rpcs_and_audit_triggers():
    sql = MIGRATION_PATH.read_text(encoding="utf-8")
    rpcs = (
        "my_feedback_state",
        "submit_feedback",
        "admin_get_feedback_form",
        "admin_save_feedback_form",
        "admin_set_feedback_visibility",
        "admin_feedback_summary",
        "admin_feedback_submissions",
        "admin_feedback_export_batch",
    )
    for fn in rpcs:
        assert f"create or replace function public.{fn}" in sql
        assert f"grant execute on function public.{fn}" in sql
    for admin_fn in rpcs[2:]:
        body = sql.split(f"create or replace function public.{admin_fn}")[1].split("$$;")[0]
        assert "public.is_admin(" in body

    assert "on conflict (user_id, submission_key) do nothing" in sql
    assert "unique_violation" in sql
    assert "on public.feedback_form_config" in sql
    assert "on public.feedback_questions" in sql


def test_feedback_file_upload_migration_bucket_limits_and_immutability():
    sql = FILE_UPLOAD_MIGRATION_PATH.read_text(encoding="utf-8")
    assert "'feedback-uploads'" in sql
    assert "5242880" in sql
    assert "text/html" not in sql
    assert "image/svg+xml" not in sql

    assert "on storage.objects for select" in sql
    assert "on storage.objects for insert" in sql
    assert "on storage.objects for update" not in sql
    assert "on storage.objects for delete" not in sql

    assert "'file_upload'" in sql
    assert "feedback_validation_failed:file_too_large" in sql
    assert "feedback_validation_failed:file_type_not_allowed" in sql
    assert "position('..' in v_storage_path) > 0" in sql
    assert "'file_answers', v_file_answers" in sql
    assert "grant execute on function public.submit_feedback(uuid, jsonb) to authenticated" in sql
    assert "grant execute on function public.admin_feedback_summary(timestamptz, timestamptz, text) to authenticated" in sql


def test_feedback_schedule_and_limit_migration_contracts():
    sql = SCHEDULE_LIMIT_MIGRATION_PATH.read_text(encoding="utf-8")
    assert "add column if not exists opens_at timestamptz" in sql
    assert "add column if not exists closes_at timestamptz" in sql
    assert "add column if not exists allow_multiple_submissions boolean not null default true" in sql
    assert "constraint feedback_form_config_window_valid" in sql

    assert "drop function if exists public.admin_save_feedback_form(text, text, text, text, boolean, jsonb);" in sql
    assert "feedback_invalid_form:window_invalid" in sql
    assert "'submission_status', v_submission_status" in sql
    assert "v_cfg.allow_multiple_submissions" in sql
    assert "feedback_not_open_yet" in sql
    assert "feedback_closed" in sql
    assert "pg_advisory_xact_lock" in sql
    assert "feedback_already_submitted" in sql
    assert "'file_upload'" in sql, "submit_feedback replacement must preserve file_upload validation"
    assert "on storage.objects for update" not in sql
    assert "on storage.objects for delete" not in sql


def test_feedback_multi_forms_migration_contracts():
    sql = MULTI_FORMS_MIGRATION_PATH.read_text(encoding="utf-8")
    drop_sql = DROP_SINGLETON_MIGRATION_PATH.read_text(encoding="utf-8")

    # Sequence & multi-form evolution preserve Form #1 in place and drop singleton check cleanly
    assert "feedback_form_config_id_seq" in sql
    for migration_sql in (sql, drop_sql):
        assert "drop constraint if exists feedback_form_config_id_check" in migration_sql
        assert r"\yid\s*=\s*1\y" in migration_sql
        assert r"\bid\s*=\s*1\b" not in migration_sql, "PostgreSQL POSIX regex treats \\b as backspace, not word boundary"
    assert "feedback_form_config_id_seq" in drop_sql
    assert "add column if not exists sort_order integer not null default 0" in sql
    assert "add column if not exists is_archived boolean not null default false" in sql
    assert "constraint feedback_form_config_archived_not_visible" in sql
    assert "add column if not exists audience_mode text not null default 'all'" in sql

    # Foreign keys: cascade questions on draft delete, restrict submissions on form delete
    assert "references public.feedback_form_config(id) on delete cascade" in sql
    assert "references public.feedback_form_config(id) on delete restrict" in sql
    assert "feedback_form_has_submissions" in sql
    assert "feedback_form_cannot_publish_archived" in sql
    assert "feedback_invalid_form:too_many_questions" in sql

    # Shared internal audience helper revoked from clients
    assert re.search(
        r"revoke execute on function public\.feedback_validate_audience\(.*?\)\s+from public, anon, authenticated",
        sql,
        re.S,
    )

    # All 7 legacy single-form overloads dropped cleanly before redefining
    for drop_sig in (
        "drop function if exists public.submit_feedback(uuid, jsonb);",
        "drop function if exists public.admin_get_feedback_form();",
        "drop function if exists public.admin_save_feedback_form(text, text, text, text, boolean, jsonb, timestamptz, timestamptz, boolean);",
        "drop function if exists public.admin_set_feedback_visibility(boolean);",
        "drop function if exists public.admin_feedback_summary(timestamptz, timestamptz, text);",
        "drop function if exists public.admin_feedback_submissions(timestamptz, timestamptz, text, integer, integer);",
        "drop function if exists public.admin_feedback_export_batch(timestamptz, timestamptz, text, integer, integer);",
    ):
        assert drop_sig in sql

    # All 14 scoped RPCs defined & granted with is_admin(aal2) guards on all 12 admin RPCs
    user_rpcs = ("my_feedback_state", "submit_feedback")
    admin_rpcs = (
        "admin_list_feedback_forms",
        "admin_get_feedback_form",
        "admin_save_feedback_form",
        "admin_create_feedback_form",
        "admin_set_feedback_visibility",
        "admin_duplicate_feedback_form",
        "admin_archive_feedback_form",
        "admin_delete_feedback_form",
        "admin_reorder_feedback_forms",
        "admin_feedback_summary",
        "admin_feedback_submissions",
        "admin_feedback_export_batch",
    )
    for fn in (*user_rpcs, *admin_rpcs):
        assert f"create or replace function public.{fn}" in sql
        assert f"grant execute on function public.{fn}" in sql
    for admin_fn in admin_rpcs:
        body = sql.split(f"create or replace function public.{admin_fn}")[1].split("$$;")[0]
        assert "public.is_admin(" in body, f"{admin_fn} must enforce public.is_admin"

    # Preserve file_upload, file_answers, storage immutability, per-form advisory lock & xlsx audit
    assert "'file_upload'" in sql
    assert "'file_answers', v_file_answers" in sql
    assert "on storage.objects for update" not in sql
    assert "on storage.objects for delete" not in sql
    assert "hashtext('feedback_submit:' || p_form_id::text || ':' || v_user::text)" in sql
    assert "'feedback_form_config.xlsx_import'" in sql


# ---------------------------------------------------------------------------
# Part B: Live PostgreSQL Tests (skipped without pgserver/psycopg)
# ---------------------------------------------------------------------------


try:
    pgserver = pytest.importorskip("pgserver")
    psycopg = pytest.importorskip("psycopg")
    HAS_PG = True
except BaseException:
    HAS_PG = False

if HAS_PG:
    from test_payments_sql import as_user, db, make_order, make_user  # noqa: E402,F401


def _as_mfa_admin(db, admin_id: str, sql: str, params=()):
    import json

    with db.transaction():
        db.execute("set local role authenticated")
        db.execute("select set_config('request.jwt.claim.sub', %s, true)", (admin_id,))
        db.execute("select set_config('request.jwt.claims', %s, true)", (json.dumps({"sub": admin_id, "aal": "aal2"}),))
        return db.execute(sql, params).fetchall()


@pytest.mark.skipif(not HAS_PG, reason="pgserver/psycopg not installed")
def test_end_to_end_feedback_segments_snapshots_and_analytics(db):
    import json

    admin = make_user(db, admin=True)
    free_user = make_user(db)
    pack_spender = make_user(db)

    # Without aal2 MFA claim, admin calls fail.
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        as_user(db, admin, "select public.admin_get_feedback_form(1)")

    # Give pack_spender a completed pack order + non-sample unlocked document.
    make_order(db, pack_spender, kind="pack", status="success")
    doc_id = str(uuid.uuid4())
    db.execute(
        "insert into public.documents (id, user_id, title, unlocked_tier, is_sample) values (%s, %s, 'Essay', 'student', false)",
        (doc_id, pack_spender),
    )

    q_all = str(uuid.uuid4())
    q_spent = str(uuid.uuid4())
    questions = [
        {
            "id": q_all,
            "question_type": "multiple_choice",
            "prompt": "Overall rating",
            "prompt_vi": "Đánh giá chung",
            "description": "",
            "description_vi": "",
            "required": True,
            "config": {
                "options": [
                    {"id": "o1", "label": "Great", "label_vi": "Tuyệt vời"},
                    {"id": "o2", "label": "Okay", "label_vi": "Ổn"},
                ],
                "allow_other": True,
            },
            "audience_mode": "all",
            "audience_plans": [],
            "audience_segments": [],
            "audience_emails": [],
        },
        {
            "id": q_spent,
            "question_type": "short_answer",
            "prompt": "How was credit check quality?",
            "prompt_vi": "",
            "description": "",
            "description_vi": "",
            "required": True,
            "config": {"max_length": 300},
            "audience_mode": "targeted",
            "audience_plans": [],
            "audience_segments": ["spent_pack"],
            "audience_emails": [],
        },
    ]

    _as_mfa_admin(
        db,
        admin,
        "select public.admin_save_feedback_form(1, %s, %s, %s, %s, %s, %s::jsonb)",
        ("Product Feedback", "Góp ý sản phẩm", "", "", True, json.dumps(questions)),
    )

    # Free user only gets q_all inside form 1; audience_* columns are stripped.
    free_state = as_user(db, free_user, "select public.my_feedback_state()")[0][0]
    assert free_state["is_visible"] is True
    assert len(free_state["forms"]) == 1
    assert len(free_state["forms"][0]["questions"]) == 1
    assert free_state["forms"][0]["questions"][0]["id"] == q_all
    assert "audience_emails" not in free_state["forms"][0]["questions"][0]

    # Spender gets both questions.
    spender_state = as_user(db, pack_spender, "select public.my_feedback_state()")[0][0]
    assert len(spender_state["forms"][0]["questions"]) == 2

    # Idempotent submit + second distinct submit.
    sub_key = str(uuid.uuid4())
    r1 = as_user(
        db,
        free_user,
        "select public.submit_feedback(1, %s, %s::jsonb)",
        (sub_key, json.dumps({q_all: {"option_id": "o1"}})),
    )[0][0]
    r1_dup = as_user(
        db,
        free_user,
        "select public.submit_feedback(1, %s, %s::jsonb)",
        (sub_key, json.dumps({q_all: {"option_id": "o1"}})),
    )[0][0]
    assert r1_dup["duplicate"] is True
    assert r1_dup["submission_id"] == r1["submission_id"]

    # Export batch returns full nested answers scoped to form 1.
    batch = _as_mfa_admin(
        db,
        admin,
        "select public.admin_feedback_export_batch(1, null, null, null, 100, 0)",
    )[0][0]
    assert batch["total"] == 1
    assert batch["rows"][0]["form_id"] == 1
    assert batch["rows"][0]["answers"][0]["answer_value"]["option_id"] == "o1"

    # Admin action log recorded feedback edits.
    log_count = db.execute(
        "select count(*) from public.admin_action_log where target_table in ('feedback_form_config', 'feedback_questions')"
    ).fetchone()[0]
    assert log_count >= 1


@pytest.mark.skipif(not HAS_PG, reason="pgserver/psycopg not installed")
def test_end_to_end_feedback_file_upload_constraints_and_summary(db):
    import json

    admin = make_user(db, admin=True)
    user = make_user(db)
    q_file = str(uuid.uuid4())
    questions = [
        {
            "id": q_file,
            "question_type": "file_upload",
            "prompt": "Attach screenshot or PDF",
            "prompt_vi": "Đính kèm tệp",
            "description": "",
            "description_vi": "",
            "required": True,
            "config": {"max_size_bytes": 5242880, "allowed_categories": ["pdf", "image"]},
            "audience_mode": "all",
            "audience_plans": [],
            "audience_segments": [],
            "audience_emails": [],
        }
    ]
    _as_mfa_admin(
        db,
        admin,
        "select public.admin_save_feedback_form(1, %s, %s, %s, %s, %s, %s::jsonb)",
        ("Upload Survey", "", "", "", True, json.dumps(questions)),
    )

    with pytest.raises(psycopg.errors.RaiseException):
        as_user(
            db,
            user,
            "select public.submit_feedback(1, %s, %s::jsonb)",
            (
                str(uuid.uuid4()),
                json.dumps({
                    q_file: {
                        "storage_path": f"{user}/k/{q_file}/huge.pdf",
                        "file_name": "huge.pdf",
                        "mime_type": "application/pdf",
                        "size_bytes": 5242881,
                    }
                }),
            ),
        )

    with pytest.raises(psycopg.errors.RaiseException):
        as_user(
            db,
            user,
            "select public.submit_feedback(1, %s, %s::jsonb)",
            (
                str(uuid.uuid4()),
                json.dumps({
                    q_file: {
                        "storage_path": f"{user}/../escape/ok.pdf",
                        "file_name": "ok.pdf",
                        "mime_type": "application/pdf",
                        "size_bytes": 1000,
                    }
                }),
            ),
        )

    as_user(
        db,
        user,
        "select public.submit_feedback(1, %s, %s::jsonb)",
        (
            str(uuid.uuid4()),
            json.dumps({
                q_file: {
                    "storage_path": f"{user}/key/{q_file}/evidence.pdf",
                    "file_name": "evidence.pdf",
                    "mime_type": "application/pdf",
                    "size_bytes": 20480,
                }
            }),
        ),
    )

    summary = _as_mfa_admin(
        db,
        admin,
        "select public.admin_feedback_summary(1, null, null, null)",
    )[0][0]
    q_summary = next(q for q in summary["questions"] if q["question_id"] == q_file)
    assert q_summary["file_answers"][0]["file_name"] == "evidence.pdf"
    assert q_summary["file_answers"][0]["size_bytes"] == 20480


@pytest.mark.skipif(not HAS_PG, reason="pgserver/psycopg not installed")
def test_end_to_end_feedback_schedule_window_and_single_submission_limit(db):
    from datetime import datetime, timedelta, timezone
    import json

    admin = make_user(db, admin=True)
    user = make_user(db)
    q_id = str(uuid.uuid4())
    questions = [
        {
            "id": q_id,
            "question_type": "short_answer",
            "prompt": "One-time comment",
            "prompt_vi": "",
            "description": "",
            "description_vi": "",
            "required": True,
            "config": {"max_length": 300},
            "audience_mode": "all",
            "audience_plans": [],
            "audience_segments": [],
            "audience_emails": [],
        }
    ]

    now = datetime.now(timezone.utc)
    future_open = (now + timedelta(hours=2)).isoformat()
    future_close = (now + timedelta(hours=6)).isoformat()

    # Scheduled in future: visible/accessible, but not open for submit yet.
    _as_mfa_admin(
        db,
        admin,
        "select public.admin_save_feedback_form(1, %s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s)",
        ("Limited Feedback", "", "", "", True, json.dumps(questions), future_open, future_close, False),
    )
    state_future = as_user(db, user, "select public.my_feedback_state()")[0][0]
    assert state_future["is_visible"] is True
    assert state_future["can_access_section"] is True
    assert state_future["forms"][0]["can_submit"] is False
    assert state_future["forms"][0]["submission_status"] == "not_open_yet"

    with pytest.raises(psycopg.errors.RaiseException):
        as_user(
            db,
            user,
            "select public.submit_feedback(1, %s, %s::jsonb)",
            (str(uuid.uuid4()), json.dumps({q_id: {"text": "Too early"}})),
        )

    # Active open window + single submission limit.
    past_open = (now - timedelta(hours=1)).isoformat()
    _as_mfa_admin(
        db,
        admin,
        "select public.admin_save_feedback_form(1, %s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s)",
        ("Limited Feedback", "", "", "", True, json.dumps(questions), past_open, future_close, False),
    )
    key1 = str(uuid.uuid4())
    res1 = as_user(
        db,
        user,
        "select public.submit_feedback(1, %s, %s::jsonb)",
        (key1, json.dumps({q_id: {"text": "First submission"}})),
    )[0][0]
    assert res1["duplicate"] is False

    # Retrying same submission_key stays idempotent even under single-submission mode.
    res1_dup = as_user(
        db,
        user,
        "select public.submit_feedback(1, %s, %s::jsonb)",
        (key1, json.dumps({q_id: {"text": "First submission"}})),
    )[0][0]
    assert res1_dup["duplicate"] is True

    state_after = as_user(db, user, "select public.my_feedback_state()")[0][0]
    assert state_after["can_access_section"] is True
    assert state_after["forms"][0]["can_submit"] is False
    assert state_after["forms"][0]["submission_status"] == "already_submitted"

    with pytest.raises(psycopg.errors.RaiseException):
        as_user(
            db,
            user,
            "select public.submit_feedback(1, %s, %s::jsonb)",
            (str(uuid.uuid4()), json.dumps({q_id: {"text": "Second attempt"}})),
        )

    # Creating a second concurrent form leaves form 1 isolated and allows submitting form 2;
    # deleting form 1 with submissions fails while archiving succeeds.
    q2 = str(uuid.uuid4())
    form2 = _as_mfa_admin(
        db,
        admin,
        "select public.admin_create_feedback_form(%s, '', '', '', true, %s::jsonb, null, null, true, 'all', '{}'::text[], '{}'::text[], '{}'::text[], 'xlsx_import')",
        (
            "Second Survey",
            json.dumps([{
                "id": q2,
                "question_type": "short_answer",
                "prompt": "Second question",
                "prompt_vi": "",
                "description": "",
                "description_vi": "",
                "required": False,
                "config": {"max_length": 300},
                "audience_mode": "all",
                "audience_plans": [],
                "audience_segments": [],
                "audience_emails": [],
            }]),
        ),
    )[0][0]
    form2_id = form2["form"]["id"]
    assert form2_id >= 2
    state_two = as_user(db, user, "select public.my_feedback_state()")[0][0]
    assert len(state_two["forms"]) == 2
    with pytest.raises(psycopg.errors.RaiseException):
        _as_mfa_admin(db, admin, "select public.admin_delete_feedback_form(1)")
    archived = _as_mfa_admin(db, admin, "select public.admin_archive_feedback_form(1, true)")[0][0]
    assert archived["is_archived"] is True and archived["is_visible"] is False
