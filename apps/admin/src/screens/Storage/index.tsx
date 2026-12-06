import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowClockwise,
  ArrowSquareOut,
  Broom,
  Eye,
  FileText,
  Files,
  FunnelSimple,
  HardDrives,
  LockSimple,
  MagnifyingGlass,
  Trash,
  UserCircle,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import {
  cn,
  fileFormatLabel,
  formatStorageBytes,
  isInlinePreviewable,
  resolveStorageLinkedRoute,
  STORAGE_CATEGORIES,
  type StorageCategory,
  type StorageFilesPage,
  type StorageHygieneGroup,
  type StorageOverview,
  type StorageSortOrder,
  type StorageTopOwner,
  type StoredFileEntry,
} from "@etymos/shared";
import { DataTable, type Column } from "../../components/DataTable";
import { selectionColumn } from "../../components/selectionColumn";
import { Skeleton } from "../../components/Skeleton";
import { StatCard } from "../../components/StatCard";
import { StatusBadge } from "../../components/StatusBadge";
import { currentLocale, t, tn, tr } from "../../lib/i18n";
import {
  deleteStorageFiles,
  fetchStorageOverview,
  friendlyStorageError,
  getStoragePreviewUrl,
  listStorageFiles,
} from "../../lib/storageQueries";
import { pushToast } from "../../lib/toast";
import { DeleteStorageFilesDialog } from "./DeleteStorageFilesDialog";
import { StoragePreviewModal } from "./StoragePreviewModal";

const PAGE_SIZE = 25;
const SEARCH_DEBOUNCE_MS = 250;

const CATEGORY_LABELS: Record<StorageCategory, string> = {
  documents: tr("Documents"),
  verification: tr("Verification images"),
  support: tr("Support files"),
  feedback: tr("Feedback uploads"),
  announcements: tr("Announcement images"),
};

const CATEGORY_TONES: Record<
  StorageCategory,
  "neutral" | "accent" | "destructive" | "warning" | "info" | "success"
> = {
  documents: "accent",
  verification: "info",
  support: "warning",
  feedback: "success",
  announcements: "neutral",
};

const STATUS_LABELS: Record<string, string> = {
  active: tr("Active"),
  trashed: tr("In trash"),
  pending: tr("Pending"),
  approved: tr("Approved"),
  rejected: tr("Rejected"),
  open: tr("Open"),
  resolved: tr("Resolved"),
  closed: tr("Closed"),
  submitted: tr("Submitted"),
  archived: tr("Archived"),
  inactive: tr("Inactive"),
  orphaned: tr("Orphaned"),
};

const HYGIENE_OPTIONS: { value: StorageHygieneGroup | ""; label: string }[] = [
  { value: "", label: tr("All statuses") },
  { value: "active", label: tr("Active") },
  { value: "reclaimable", label: tr("Reclaimable") },
  { value: "orphaned", label: tr("Orphaned") },
];

const SORT_OPTIONS: { value: StorageSortOrder; label: string }[] = [
  { value: "newest", label: tr("Newest first") },
  { value: "oldest", label: tr("Oldest first") },
  { value: "largest", label: tr("Largest first") },
  { value: "smallest", label: tr("Smallest first") },
];

interface OwnerFilter {
  key: string;
  label: string;
  ownerId: string | null;
  ownerEmail: string | null;
}

function statusTone(
  status: string,
): "neutral" | "accent" | "destructive" | "warning" | "info" | "success" {
  if (status === "orphaned") return "destructive";
  if (status === "trashed" || status === "rejected" || status === "inactive" || status === "archived") {
    return "warning";
  }
  if (status === "active" || status === "approved" || status === "submitted") return "success";
  if (status === "pending" || status === "open") return "info";
  return "neutral";
}

function rowId(row: StoredFileEntry): string {
  return `${row.bucket_id}:${row.storage_path}`;
}

function formatDateTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "—";
  return new Date(ms).toLocaleString(currentLocale(), {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function renderSubtypeBadge(subtype: StoredFileEntry["subtype"]) {
  if (subtype === "raw_email") {
    return (
      <span className="inline-flex items-center rounded bg-warning-bg px-1.5 py-0.5 text-micro font-medium text-warning">
        {t("Raw email")}
      </span>
    );
  }
  if (subtype === "attachment") {
    return (
      <span className="inline-flex items-center rounded bg-surface-raised px-1.5 py-0.5 text-micro font-medium text-fg-muted">
        {t("Attachment")}
      </span>
    );
  }
  if (subtype === "temp_upload") {
    return (
      <span className="inline-flex items-center rounded bg-destructive-bg px-1.5 py-0.5 text-micro font-medium text-destructive">
        {t("Temp upload")}
      </span>
    );
  }
  return null;
}

function renderOwnerCell(row: StoredFileEntry) {
  if (row.owner_kind === "guest") {
    return (
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="truncate font-medium text-fg">
            {row.owner_name || row.owner_email || t("Guest")}
          </span>
          <span className="rounded bg-surface-raised px-1.5 py-0.5 text-micro font-medium text-fg-muted">
            {t("Guest")}
          </span>
        </div>
        {row.owner_name && row.owner_email && (
          <p className="truncate text-caption text-fg-muted">{row.owner_email}</p>
        )}
      </div>
    );
  }
  if (row.owner_kind === "deleted_user") {
    return (
      <div className="min-w-0">
        <p className="text-fg-muted">{t("Deleted user")}</p>
        {row.owner_email && (
          <p className="truncate text-caption text-fg-subtle">{row.owner_email}</p>
        )}
      </div>
    );
  }
  if (row.owner_kind === "unknown") {
    return <span className="text-fg-subtle">{t("Unknown owner")}</span>;
  }

  const canLinkProfile =
    (row.owner_kind === "user" || row.owner_kind === "admin") && Boolean(row.owner_id);
  const primaryText =
    row.owner_name || row.owner_email || (row.owner_kind === "admin" ? t("Admin") : t("Unknown owner"));
  const secondaryEmail =
    row.owner_email && row.owner_name && row.owner_name !== row.owner_email ? row.owner_email : null;

  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5">
        {canLinkProfile ? (
          <Link
            to={`/users/${encodeURIComponent(row.owner_id!)}`}
            className="truncate font-medium text-accent hover:underline"
            title={primaryText}
          >
            {primaryText}
          </Link>
        ) : (
          <span className="truncate font-medium text-fg" title={primaryText}>
            {primaryText}
          </span>
        )}
        {row.owner_kind === "admin" && (
          <span className="rounded bg-accent-bg px-1.5 py-0.5 text-micro font-medium text-accent">
            {t("Admin")}
          </span>
        )}
      </div>
      {secondaryEmail && (
        <p className="truncate text-caption text-fg-muted" title={secondaryEmail}>
          {secondaryEmail}
        </p>
      )}
    </div>
  );
}

function renderLinkedRecordCell(row: StoredFileEntry) {
  const statusLabel = STATUS_LABELS[row.linked_status] ?? tr("Orphaned");
  const route = resolveStorageLinkedRoute(row);

  // Documents strictly never link to content — status badge only (FR-005 / FR-012)
  if (!route) {
    return (
      <div className="flex flex-col items-start gap-1">
        <StatusBadge label={statusLabel} tone={statusTone(row.linked_status)} capitalize={false} />
        {row.linked_record_label && row.category !== "documents" && (
          <span
            className="max-w-[11rem] truncate text-caption text-fg-muted"
            title={row.linked_record_label}
          >
            {row.linked_record_label}
          </span>
        )}
      </div>
    );
  }

  // Verification has no separate title label beyond status; link to /verification cleanly
  const linkLabel =
    row.category === "verification"
      ? t("Open queue")
      : row.linked_record_label || t("View record");

  return (
    <div className="flex flex-col items-start gap-1">
      <StatusBadge label={statusLabel} tone={statusTone(row.linked_status)} capitalize={false} />
      <Link
        to={route}
        className="max-w-[11rem] truncate text-caption font-medium text-accent hover:underline"
        title={linkLabel}
      >
        {linkLabel}
      </Link>
    </div>
  );
}

export default function StoragePage() {
  const [overview, setOverview] = useState<StorageOverview | null>(null);
  const [pageData, setPageData] = useState<StorageFilesPage | null>(null);
  const [page, setPage] = useState(0);
  const [category, setCategory] = useState<StorageCategory | null>(null);
  const [hygieneStatus, setHygieneStatus] = useState<StorageHygieneGroup | null>(null);
  const [ownerFilter, setOwnerFilter] = useState<OwnerFilter | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [sort, setSort] = useState<StorageSortOrder>("newest");

  const [loadingOverview, setLoadingOverview] = useState(true);
  const [loadingList, setLoadingList] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [previewEntry, setPreviewEntry] = useState<StoredFileEntry | null>(null);
  const [openingKey, setOpeningKey] = useState<string | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [selectedEntries, setSelectedEntries] = useState<Map<string, StoredFileEntry>>(() => new Map());
  const [deleteTargets, setDeleteTargets] = useState<StoredFileEntry[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const clearSelection = useCallback(() => {
    setSelectedKeys(new Set());
    setSelectedEntries(new Map());
  }, []);

  const hasActiveFilters = Boolean(
    category || hygieneStatus || ownerFilter || debouncedSearch || sort !== "newest",
  );

  const resetFilters = useCallback(() => {
    setCategory(null);
    setHygieneStatus(null);
    setOwnerFilter(null);
    setSearchInput("");
    setDebouncedSearch("");
    setSort("newest");
    setPage(0);
    clearSelection();
  }, [clearSelection]);

  const handleCategoryChange = (next: StorageCategory | null) => {
    setCategory(next);
    setPage(0);
    clearSelection();
  };

  const handleHygieneChange = (next: StorageHygieneGroup | null) => {
    setHygieneStatus(next);
    setPage(0);
    clearSelection();
  };

  const handleSortChange = (next: StorageSortOrder) => {
    setSort(next);
    setPage(0);
    clearSelection();
  };

  const handleToggleTopOwner = (owner: StorageTopOwner) => {
    if (ownerFilter?.key === owner.owner_key) {
      setOwnerFilter(null);
    } else {
      const label =
        owner.owner_name || owner.owner_email || (owner.owner_kind === "admin" ? t("Admin") : t("Guest"));
      setOwnerFilter({
        key: owner.owner_key,
        label,
        ownerId: owner.owner_id,
        ownerEmail: owner.owner_id ? null : owner.owner_email,
      });
    }
    setPage(0);
    clearSelection();
  };

  const loadOverview = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const data = await fetchStorageOverview();
      setOverview(data);
    } catch (err) {
      setError(friendlyStorageError(err));
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  const loadFiles = useCallback(
    async (pageIndex: number) => {
      setLoadingList(true);
      setError(null);
      try {
        const data = await listStorageFiles({
          category,
          status: hygieneStatus,
          ownerId: ownerFilter?.ownerId ?? null,
          ownerEmail: ownerFilter?.ownerEmail ?? null,
          search: debouncedSearch || null,
          sort,
          limit: PAGE_SIZE,
          offset: pageIndex * PAGE_SIZE,
        });
        setPageData(data);
      } catch (err) {
        setError(friendlyStorageError(err));
      } finally {
        setLoadingList(false);
      }
    },
    [category, hygieneStatus, ownerFilter, debouncedSearch, sort],
  );

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    setPage(0);
    clearSelection();
  }, [debouncedSearch, clearSelection]);

  useEffect(() => {
    void loadFiles(page);
  }, [loadFiles, page]);

  const handleRefresh = () => {
    void loadOverview();
    void loadFiles(page);
  };

  const handleOpenExternal = async (row: StoredFileEntry) => {
    if (row.bucket_id === "documents" || row.category === "documents" || !row.can_preview) return;
    const key = rowId(row);
    setOpeningKey(key);
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    try {
      const url = await getStoragePreviewUrl(row);
      if (tab) tab.location.href = url;
      else window.open(url, "_blank", "noopener");
    } catch (err) {
      tab?.close();
      pushToast({
        kind: "error",
        title: t("Couldn't open file"),
        description: friendlyStorageError(err),
      });
    } finally {
      setOpeningKey((prev) => (prev === key ? null : prev));
    }
  };

  const rows = useMemo(() => pageData?.rows ?? [], [pageData]);
  const total = pageData?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const handleSelectionChange = useCallback(
    (next: Set<string>) => {
      setSelectedKeys(next);
      setSelectedEntries((prev) => {
        const updated = new Map<string, StoredFileEntry>();
        for (const key of next) {
          const existing = prev.get(key) ?? rows.find((r) => rowId(r) === key);
          if (existing) updated.set(key, existing);
        }
        return updated;
      });
    },
    [rows],
  );

  const selectedList = useMemo(
    () =>
      [...selectedKeys]
        .map((k) => selectedEntries.get(k))
        .filter((v): v is StoredFileEntry => Boolean(v)),
    [selectedKeys, selectedEntries],
  );
  const selectedTotalBytes = useMemo(
    () => selectedList.reduce((sum, item) => sum + (item.size_bytes || 0), 0),
    [selectedList],
  );

  const handleConfirmDelete = async () => {
    if (!deleteTargets || deleteTargets.length === 0) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const result = await deleteStorageFiles(
        deleteTargets.map((item) => ({
          bucket_id: item.bucket_id,
          storage_path: item.storage_path,
        })),
      );

      const failedKeys = new Set(result.failed.map((f) => `${f.bucket_id}:${f.storage_path}`));
      const removedKeys = new Set([
        ...result.deleted.map((d) => `${d.bucket_id}:${d.storage_path}`),
        ...result.already_missing.map((m) => `${m.bucket_id}:${m.storage_path}`),
      ]);

      setSelectedKeys((prev) => {
        const next = new Set(prev);
        for (const key of removedKeys) next.delete(key);
        for (const key of failedKeys) next.add(key);
        return next;
      });
      setSelectedEntries((prev) => {
        const next = new Map(prev);
        for (const key of removedKeys) next.delete(key);
        for (const item of deleteTargets) {
          const key = rowId(item);
          if (failedKeys.has(key)) next.set(key, item);
        }
        return next;
      });

      setDeleteTargets(null);

      if (result.failed_count > 0) {
        pushToast({
          kind: "warning",
          title: t("Deleted {{deleted}} of {{total}} files ({{failed}} failed)", {
            deleted: result.deleted_count,
            total: result.deleted_count + result.already_missing_count + result.failed_count,
            failed: result.failed_count,
          }),
          description: t("Reclaimed {{size}}. Failed files remain selected so you can retry.", {
            size: formatStorageBytes(result.bytes_reclaimed),
          }),
        });
      } else if (result.deleted_count === 0 && result.already_missing_count > 0) {
        pushToast({
          kind: "info",
          title: tn(
            result.already_missing_count,
            "{{count}} file was already removed",
            "{{count}} files were already removed",
          ),
          description: t("Storage totals and linked records have been synced."),
        });
      } else {
        pushToast({
          kind: "success",
          title: tn(
            result.deleted_count,
            "Deleted {{count}} file ({{size}} reclaimed)",
            "Deleted {{count}} files ({{size}} reclaimed)",
            { size: formatStorageBytes(result.bytes_reclaimed) },
          ),
          description:
            result.already_missing_count > 0
              ? tn(
                  result.already_missing_count,
                  "{{count}} other file was already missing.",
                  "{{count}} other files were already missing.",
                )
              : undefined,
        });
      }

      const nextTotal = Math.max(0, total - (result.deleted_count + result.already_missing_count));
      const maxNextPage = Math.max(0, Math.ceil(nextTotal / PAGE_SIZE) - 1);
      const targetPage = Math.min(page, maxNextPage);
      if (targetPage !== page) {
        setPage(targetPage);
      } else {
        void loadFiles(targetPage);
      }
      void loadOverview();
    } catch (err) {
      setDeleteError(friendlyStorageError(err));
    } finally {
      setDeleting(false);
    }
  };

  const columns: Column<StoredFileEntry>[] = [
    selectionColumn(rows, rowId, selectedKeys, handleSelectionChange),
    {
      key: "file",
      label: tr("File"),
      render: (row) => (
        <div className="min-w-[12rem] max-w-[20rem]">
          <div className="flex items-center gap-1.5">
            <FileText size={15} className="shrink-0 text-fg-subtle" />
            <span className="truncate font-medium text-fg" title={row.display_name}>
              {row.display_name}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {renderSubtypeBadge(row.subtype)}
            <span className="truncate font-mono text-micro text-fg-subtle" title={row.storage_path}>
              {row.storage_path}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: "category",
      label: tr("Category"),
      render: (row) => (
        <StatusBadge
          label={CATEGORY_LABELS[row.category]}
          tone={CATEGORY_TONES[row.category]}
          capitalize={false}
        />
      ),
    },
    {
      key: "format",
      label: tr("Format"),
      render: (row) => (
        <span className="inline-flex rounded bg-surface-raised px-1.5 py-0.5 font-mono text-micro font-medium text-fg-muted">
          {fileFormatLabel(row.mime_type, row.display_name)}
        </span>
      ),
    },
    {
      key: "size",
      label: tr("Size"),
      className: "whitespace-nowrap",
      render: (row) => (
        <span className="font-mono text-caption tabular-nums text-fg">
          {formatStorageBytes(row.size_bytes)}
        </span>
      ),
    },
    {
      key: "owner",
      label: tr("Owner"),
      render: (row) => <div className="max-w-[14rem]">{renderOwnerCell(row)}</div>,
    },
    {
      key: "status",
      label: tr("Linked record"),
      render: (row) => renderLinkedRecordCell(row),
    },
    {
      key: "uploaded_at",
      label: tr("Uploaded"),
      className: "whitespace-nowrap",
      render: (row) => (
        <span className="text-caption tabular-nums text-fg-muted">
          {formatDateTime(row.uploaded_at)}
        </span>
      ),
    },
    {
      key: "actions",
      label: tr("Actions"),
      className: "whitespace-nowrap text-right",
      render: (row) => {
        const isDoc =
          row.bucket_id === "documents" || row.category === "documents" || !row.can_preview;
        const inline = !isDoc && isInlinePreviewable(row);
        const key = rowId(row);
        return (
          <div className="inline-flex items-center justify-end gap-1.5">
            {isDoc ? (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-surface-raised px-2.5 py-1 text-micro font-medium text-fg-muted"
                title={t("Document contents are private and cannot be viewed.")}
              >
                <LockSimple size={13} weight="bold" />
                {t("Private — content hidden")}
              </span>
            ) : inline ? (
              <button
                type="button"
                onClick={() => setPreviewEntry(row)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-control border border-border bg-surface px-2.5 py-1 text-caption font-medium text-fg transition hover:bg-surface-raised active:scale-95"
              >
                <Eye size={14} weight="bold" />
                {t("Preview")}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleOpenExternal(row)}
                disabled={openingKey === key}
                className="inline-flex cursor-pointer items-center gap-1 rounded-control border border-border bg-surface px-2.5 py-1 text-caption font-medium text-fg transition hover:bg-surface-raised active:scale-95 disabled:opacity-50"
              >
                <ArrowSquareOut size={14} weight="bold" />
                {t("Open")}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setDeleteError(null);
                setDeleteTargets([row]);
              }}
              title={t("Delete file")}
              aria-label={t("Delete file")}
              className="inline-flex cursor-pointer items-center gap-1 rounded-control border border-destructive/30 bg-destructive-bg/60 px-2 py-1 text-caption font-medium text-destructive transition hover:bg-destructive-bg active:scale-95"
            >
              <Trash size={14} weight="bold" />
              {t("Delete")}
            </button>
          </div>
        );
      },
    },
  ];

  const topOwners = overview?.top_owners ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-h1 font-semibold tracking-tight text-fg">{t("Storage")}</h1>
          <p className="mt-1 text-body text-fg-muted">
            {t("Inspect uploaded files across all platform buckets and reclaim unused space. Document contents remain private.")}
          </p>
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          disabled={loadingOverview || loadingList}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-control border border-border bg-surface px-3 py-1.5 text-caption font-medium text-fg transition hover:bg-surface-raised active:scale-95 disabled:opacity-50"
        >
          <ArrowClockwise size={15} weight="bold" />
          {t("Refresh")}
        </button>
      </div>

      {error && (
        <div className="flex items-center justify-between gap-3 rounded-card border border-destructive/30 bg-destructive-bg px-4 py-3 text-body text-destructive">
          <span>{error}</span>
          <button
            type="button"
            onClick={handleRefresh}
            className="shrink-0 cursor-pointer rounded-control border border-destructive/40 px-2.5 py-1 text-caption font-medium hover:bg-surface/40"
          >
            {t("Retry")}
          </button>
        </div>
      )}

      {/* Top overview summary cards (Orphaned & Reclaimable cards toggle their matching hygiene filter) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {loadingOverview && !overview ? (
          Array.from({ length: 4 }, (_, idx) => (
            <div key={idx} className="rounded-card border border-border bg-surface p-5 shadow-card">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="mt-3 h-7 w-28" />
              <Skeleton className="mt-2 h-3 w-36" />
            </div>
          ))
        ) : (
          <>
            <StatCard
              label={tr("Total storage")}
              value={formatStorageBytes(overview?.total_bytes ?? 0)}
              icon={HardDrives}
              hint={tn(overview?.total_files ?? 0, "{{count}} uploaded file", "{{count}} uploaded files")}
            />
            <StatCard
              label={tr("Total files")}
              value={(overview?.total_files ?? 0).toLocaleString(currentLocale())}
              icon={Files}
              hint={t("Across 5 storage buckets")}
            />
            <button
              type="button"
              onClick={() => handleHygieneChange(hygieneStatus === "orphaned" ? null : "orphaned")}
              className={cn(
                "cursor-pointer rounded-card border bg-surface p-5 text-left shadow-card transition hover:border-destructive/50",
                hygieneStatus === "orphaned"
                  ? "border-destructive ring-1 ring-destructive/30"
                  : "border-border",
              )}
            >
              <div className="flex items-center justify-between">
                <span className="text-caption font-medium text-fg-muted">{t("Orphaned files")}</span>
                <WarningCircle size={16} weight="bold" className="text-destructive" />
              </div>
              <p className="mt-2 font-mono text-h1 font-semibold text-fg">
                {formatStorageBytes(overview?.orphaned.total_bytes ?? 0)}
              </p>
              <p className="mt-1 text-caption text-fg-muted">
                {tn(
                  overview?.orphaned.file_count ?? 0,
                  "{{count}} file without a parent record",
                  "{{count}} files without a parent record",
                )}
              </p>
            </button>
            <button
              type="button"
              onClick={() =>
                handleHygieneChange(hygieneStatus === "reclaimable" ? null : "reclaimable")
              }
              className={cn(
                "cursor-pointer rounded-card border bg-surface p-5 text-left shadow-card transition hover:border-warning/60",
                hygieneStatus === "reclaimable"
                  ? "border-warning ring-1 ring-warning/30"
                  : "border-border",
              )}
            >
              <div className="flex items-center justify-between">
                <span className="text-caption font-medium text-fg-muted">
                  {t("Reclaimable files")}
                </span>
                <Broom size={16} weight="bold" className="text-warning" />
              </div>
              <p className="mt-2 font-mono text-h1 font-semibold text-fg">
                {formatStorageBytes(overview?.reclaimable.total_bytes ?? 0)}
              </p>
              <p className="mt-1 text-caption text-fg-muted">
                {tn(
                  overview?.reclaimable.file_count ?? 0,
                  "{{count}} trashed, closed, or inactive file",
                  "{{count}} trashed, closed, or inactive files",
                )}
              </p>
            </button>
          </>
        )}
      </div>

      {/* Category breakdown cards (clickable to toggle category filter) */}
      <section aria-label={t("Storage by category")}>
        <h2 className="mb-3 text-caption font-semibold uppercase tracking-wider text-fg-muted">
          {t("Storage by category")}
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {loadingOverview && !overview
            ? Array.from({ length: 5 }, (_, idx) => (
                <div
                  key={idx}
                  className="rounded-card border border-border bg-surface p-4 shadow-card"
                >
                  <Skeleton className="h-3.5 w-28" />
                  <Skeleton className="mt-2.5 h-5 w-20" />
                  <Skeleton className="mt-2 h-2 w-full" />
                </div>
              ))
            : (overview?.categories ?? []).map((cat) => {
                const active = category === cat.category;
                return (
                  <button
                    key={cat.category}
                    type="button"
                    onClick={() => handleCategoryChange(active ? null : cat.category)}
                    className={cn(
                      "cursor-pointer rounded-card border bg-surface p-4 text-left shadow-card transition hover:border-accent/60",
                      active ? "border-accent ring-1 ring-accent/30" : "border-border",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-caption font-medium text-fg">
                        {t(CATEGORY_LABELS[cat.category])}
                      </span>
                      <span className="font-mono text-micro tabular-nums text-fg-subtle">
                        {cat.share_percent}%
                      </span>
                    </div>
                    <p className="mt-1.5 font-mono text-h2 font-semibold tabular-nums text-fg">
                      {formatStorageBytes(cat.total_bytes)}
                    </p>
                    <p className="mt-0.5 text-caption text-fg-muted">
                      {tn(cat.file_count, "{{count}} file", "{{count}} files")}
                    </p>
                    <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-raised">
                      <div
                        className="h-full rounded-full bg-accent transition-all"
                        style={{ width: `${Math.min(100, Math.max(0, cat.share_percent))}%` }}
                      />
                    </div>
                  </button>
                );
              })}
        </div>
      </section>

      {/* Top storage consumers (click to filter inventory by owner) */}
      {(loadingOverview || topOwners.length > 0) && (
        <section aria-label={t("Top storage consumers")}>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-caption font-semibold uppercase tracking-wider text-fg-muted">
              {t("Top storage consumers")}
            </h2>
            <span className="text-micro text-fg-subtle">
              {t("Click an owner to filter their files")}
            </span>
          </div>
          {loadingOverview && !overview ? (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
              {Array.from({ length: 5 }, (_, idx) => (
                <div key={idx} className="rounded-control border border-border bg-surface p-3">
                  <Skeleton className="h-3.5 w-32" />
                  <Skeleton className="mt-2 h-3 w-20" />
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
              {topOwners.slice(0, 5).map((owner) => {
                const selected = ownerFilter?.key === owner.owner_key;
                const label =
                  owner.owner_name ||
                  owner.owner_email ||
                  (owner.owner_kind === "admin" ? t("Admin") : t("Guest"));
                return (
                  <button
                    key={owner.owner_key}
                    type="button"
                    onClick={() => handleToggleTopOwner(owner)}
                    className={cn(
                      "flex cursor-pointer items-center justify-between gap-2 rounded-control border bg-surface px-3 py-2.5 text-left transition hover:border-accent/60",
                      selected ? "border-accent bg-accent-bg/40 ring-1 ring-accent/30" : "border-border",
                    )}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <UserCircle size={15} className="shrink-0 text-fg-subtle" />
                        <span className="truncate text-caption font-medium text-fg" title={label}>
                          {label}
                        </span>
                      </div>
                      {owner.owner_email && owner.owner_name && (
                        <p
                          className="mt-0.5 truncate text-micro text-fg-muted"
                          title={owner.owner_email}
                        >
                          {owner.owner_email}
                        </p>
                      )}
                      <p className="mt-1 font-mono text-micro tabular-nums text-fg-subtle">
                        {formatStorageBytes(owner.total_bytes)} ·{" "}
                        {tn(owner.file_count, "{{count}} file", "{{count}} files")}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Filter, Search, Sort & Bulk Action Toolbar */}
      <section aria-label={t("Uploaded files")} className="space-y-3">
        <div className="flex flex-col gap-3 rounded-card border border-border bg-surface p-3.5 shadow-card">
          {/* Category pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleCategoryChange(null)}
              className={cn(
                "cursor-pointer rounded-full px-3 py-1 text-caption font-medium transition-colors",
                category === null
                  ? "bg-accent text-white"
                  : "bg-surface-raised text-fg-muted hover:text-fg",
              )}
            >
              {t("All categories")}
            </button>
            {STORAGE_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => handleCategoryChange(cat)}
                className={cn(
                  "cursor-pointer rounded-full px-3 py-1 text-caption font-medium transition-colors",
                  category === cat
                    ? "bg-accent text-white"
                    : "bg-surface-raised text-fg-muted hover:text-fg",
                )}
              >
                {t(CATEGORY_LABELS[cat])}
              </button>
            ))}
          </div>

          {/* Search + Hygiene status + Sort + Reset */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[14rem] flex-1">
              <MagnifyingGlass
                size={15}
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-fg-subtle"
              />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={t("Search file name, owner email, or #ticket…")}
                aria-label={t("Search storage files")}
                className="w-full rounded-control border border-border bg-surface-muted py-1.5 pr-8 pl-8 text-caption text-fg outline-none focus-visible:border-accent"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => setSearchInput("")}
                  aria-label={t("Clear search")}
                  className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer text-fg-subtle hover:text-fg"
                >
                  <X size={14} weight="bold" />
                </button>
              )}
            </div>

            <label className="inline-flex items-center gap-1.5 text-caption text-fg-muted">
              <FunnelSimple size={14} />
              <select
                value={hygieneStatus ?? ""}
                onChange={(e) =>
                  handleHygieneChange((e.target.value || null) as StorageHygieneGroup | null)
                }
                aria-label={t("Filter by status")}
                className="cursor-pointer rounded-control border border-border bg-surface-muted px-2.5 py-1.5 text-caption text-fg outline-none focus-visible:border-accent"
              >
                {HYGIENE_OPTIONS.map((opt) => (
                  <option key={opt.value || "all"} value={opt.value}>
                    {t(opt.label)}
                  </option>
                ))}
              </select>
            </label>

            <label className="inline-flex items-center gap-1.5 text-caption text-fg-muted">
              <span>{t("Sort")}</span>
              <select
                value={sort}
                onChange={(e) => handleSortChange(e.target.value as StorageSortOrder)}
                aria-label={t("Sort storage files")}
                className="cursor-pointer rounded-control border border-border bg-surface-muted px-2.5 py-1.5 text-caption text-fg outline-none focus-visible:border-accent"
              >
                {SORT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {t(opt.label)}
                  </option>
                ))}
              </select>
            </label>

            {ownerFilter && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/40 bg-accent-bg px-2.5 py-1 text-caption font-medium text-accent">
                <span>
                  {t("Owner")}: {ownerFilter.label}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setOwnerFilter(null);
                    setPage(0);
                    clearSelection();
                  }}
                  aria-label={t("Clear owner filter")}
                  className="cursor-pointer hover:opacity-75"
                >
                  <X size={13} weight="bold" />
                </button>
              </span>
            )}

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="cursor-pointer rounded-control border border-border px-2.5 py-1.5 text-caption font-medium text-fg-muted transition hover:bg-surface-raised hover:text-fg"
              >
                {t("Reset filters")}
              </button>
            )}
          </div>
        </div>

        {/* Section header + Bulk selection actions */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-caption font-semibold uppercase tracking-wider text-fg-muted">
            {t("Uploaded files")}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {selectedList.length > 0 && (
              <div className="flex items-center gap-2 rounded-control border border-destructive/30 bg-destructive-bg/50 px-3 py-1">
                <span className="text-caption font-medium text-fg">
                  {tn(
                    selectedList.length,
                    "{{count}} selected ({{size}})",
                    "{{count}} selected ({{size}})",
                    { size: formatStorageBytes(selectedTotalBytes) },
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setDeleteError(null);
                    setDeleteTargets(selectedList);
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-control bg-destructive px-2.5 py-1 text-caption font-medium text-white transition hover:opacity-90 active:scale-95"
                >
                  <Trash size={13} weight="bold" />
                  {t("Delete selected")}
                </button>
                <button
                  type="button"
                  onClick={clearSelection}
                  className="cursor-pointer text-caption text-fg-muted hover:text-fg"
                >
                  {t("Clear")}
                </button>
              </div>
            )}
            {!loadingList && (
              <span className="text-caption tabular-nums text-fg-muted">
                {tn(total, "{{count}} file", "{{count}} files")}
              </span>
            )}
          </div>
        </div>

        <DataTable
          columns={columns}
          rows={rows}
          rowKey={rowId}
          loading={loadingList}
          emptyMessage={
            hasActiveFilters
              ? tr("No files match your current search or filters.")
              : tr("No uploaded files in storage yet.")
          }
          page={page}
          pageCount={pageCount}
          onPageChange={setPage}
        />

        {!loadingList && rows.length === 0 && hasActiveFilters && (
          <div className="flex justify-center">
            <button
              type="button"
              onClick={resetFilters}
              className="cursor-pointer rounded-control border border-border bg-surface px-3.5 py-1.5 text-caption font-medium text-fg transition hover:bg-surface-raised"
            >
              {t("Reset filters")}
            </button>
          </div>
        )}
      </section>

      {previewEntry && (
        <StoragePreviewModal entry={previewEntry} onClose={() => setPreviewEntry(null)} />
      )}

      {deleteTargets && (
        <DeleteStorageFilesDialog
          targets={deleteTargets}
          pending={deleting}
          error={deleteError}
          onCancel={() => !deleting && setDeleteTargets(null)}
          onConfirm={() => void handleConfirmDelete()}
        />
      )}
    </div>
  );
}
