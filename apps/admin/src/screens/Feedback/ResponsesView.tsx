import { useEffect, useState } from "react";
import { DownloadSimple, MagnifyingGlass, X } from "@phosphor-icons/react";
import {
  cn,
  type AdminFeedbackSubmissionsPage,
  type AdminFeedbackSummary,
  type FeedbackLanguage,
} from "@etymos/shared";
import { ListItemsSkeleton } from "../../components/Skeleton";
import {
  exportAdminFeedbackCsv,
  friendlyFeedbackAdminError,
  getAdminFeedbackSummary,
  listAdminFeedbackSubmissions,
  type AdminFeedbackFilters,
} from "../../lib/feedbackQueries";
import { getLanguage, t, tr } from "../../lib/i18n";
import { pushToast } from "../../lib/toast";
import { IndividualResponses } from "./IndividualResponses";
import { ResponseSummary } from "./ResponseSummary";

type SubTab = "summary" | "individual";
const PAGE_SIZE = 25;

interface ResponsesViewProps {
  formId: number;
}

export function ResponsesView({ formId }: ResponsesViewProps) {
  const [subTab, setSubTab] = useState<SubTab>("summary");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [pageIdx, setPageIdx] = useState(0);

  const [summary, setSummary] = useState<AdminFeedbackSummary | null>(null);
  const [page, setPage] = useState<AdminFeedbackSubmissionsPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPageIdx(0);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    setPageIdx(0);
  }, [formId]);

  useEffect(() => {
    let cancelled = false;
    const filters: AdminFeedbackFilters = { from, to, search: debouncedSearch };
    setLoading(true);
    setError(null);
    Promise.all([
      getAdminFeedbackSummary(formId, filters),
      listAdminFeedbackSubmissions(formId, filters, PAGE_SIZE, pageIdx * PAGE_SIZE),
    ])
      .then(([sum, subPage]) => {
        if (!cancelled) {
          setSummary(sum);
          setPage(subPage);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(friendlyFeedbackAdminError(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [formId, from, to, debouncedSearch, pageIdx]);

  async function handleExportCsv() {
    if (!summary || summary.total_submissions === 0) return;
    setExporting(true);
    try {
      const lang = getLanguage() as FeedbackLanguage;
      const csv = await exportAdminFeedbackCsv(
        formId,
        { from, to, search: debouncedSearch },
        lang,
      );
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `etymos-feedback-form-${formId}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      pushToast({ kind: "success", title: t("Feedback responses exported to CSV") });
    } catch (err) {
      pushToast({ kind: "error", title: friendlyFeedbackAdminError(err) });
    } finally {
      setExporting(false);
    }
  }

  const hasFilters = Boolean(from || to || debouncedSearch);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-card border border-border bg-surface p-4 shadow-card">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="mb-1 block text-micro font-medium text-fg-muted">{t("From date")}</label>
            <input
              type="date"
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                setPageIdx(0);
              }}
              className="h-9 rounded-control border border-border bg-surface-muted px-2.5 text-caption text-fg outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="mb-1 block text-micro font-medium text-fg-muted">{t("To date")}</label>
            <input
              type="date"
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
                setPageIdx(0);
              }}
              className="h-9 rounded-control border border-border bg-surface-muted px-2.5 text-caption text-fg outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="mb-1 block text-micro font-medium text-fg-muted">{t("Search")}</label>
            <div className="relative">
              <MagnifyingGlass
                size={14}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle"
              />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={t("Email, name, or answer keyword…")}
                className="h-9 w-64 rounded-control border border-border bg-surface-muted pl-8 pr-3 text-caption text-fg outline-none focus:border-accent"
              />
            </div>
          </div>

          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setFrom("");
                setTo("");
                setSearchInput("");
                setDebouncedSearch("");
                setPageIdx(0);
              }}
              className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-control border border-border px-2.5 text-caption text-fg-muted hover:bg-surface-raised hover:text-fg"
            >
              <X size={13} />
              {t("Clear")}
            </button>
          )}
        </div>

        <button
          type="button"
          disabled={exporting || !summary || summary.total_submissions === 0}
          onClick={handleExportCsv}
          className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-control border border-border bg-surface px-3.5 text-caption font-semibold text-fg transition hover:bg-surface-raised disabled:cursor-not-allowed disabled:opacity-50"
        >
          <DownloadSimple size={15} weight="bold" />
          {exporting ? t("Exporting…") : t("Export CSV")}
        </button>
      </div>

      <div className="inline-flex rounded-control border border-border bg-surface p-0.5 shadow-card">
        {(
          [
            ["summary", tr("Summary")],
            ["individual", tr("Individual")],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSubTab(key)}
            className={cn(
              "cursor-pointer rounded-[calc(var(--radius-control)-2px)] px-3.5 py-1.5 text-caption font-semibold transition-colors",
              subTab === key ? "bg-accent text-white" : "text-fg-muted hover:text-fg",
            )}
          >
            {t(label)}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-control border border-destructive/40 bg-destructive-bg px-4 py-3 text-caption text-destructive">
          {error}
        </div>
      )}

      {loading && !summary ? (
        <ListItemsSkeleton count={3} />
      ) : subTab === "summary" && summary ? (
        <ResponseSummary summary={summary} />
      ) : page ? (
        <IndividualResponses
          page={page}
          currentPage={pageIdx}
          pageSize={PAGE_SIZE}
          onPageChange={setPageIdx}
        />
      ) : null}
    </div>
  );
}
