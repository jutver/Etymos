import { m } from "motion/react";
import {
  ArrowRight,
  CalendarBlank,
  CheckCircle,
  Clock,
  ListChecks,
  LockSimple,
} from "@phosphor-icons/react";
import { pickBilingual, type FeedbackLanguage, type MyFeedbackFormItem } from "@etymos/shared";
import { currentLocale, getLanguage, t } from "../../lib/i18n";

interface FormDirectoryProps {
  forms: MyFeedbackFormItem[];
  onSelectForm: (formId: number) => void;
}

function fmtDate(iso: string | null): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toLocaleString(currentLocale(), {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function statusMeta(
  item: MyFeedbackFormItem,
): { label: string; className: string } {
  if (item.can_submit) {
    return {
      label: t("Open"),
      className: "border-emerald-200 bg-emerald-50 text-emerald-700",
    };
  }
  switch (item.submission_status) {
    case "not_open_yet":
      return {
        label: t("Upcoming"),
        className: "border-amber-200 bg-amber-50 text-amber-800",
      };
    case "already_submitted":
      return {
        label: t("Submitted"),
        className: "border-blue-200 bg-blue-50 text-blue-700",
      };
    case "closed":
    default:
      return {
        label: t("Closed"),
        className: "border-line bg-surface-muted text-ink-600",
      };
  }
}

export function FormDirectory({ forms, onSelectForm }: FormDirectoryProps) {
  const fbLang = getLanguage() as FeedbackLanguage;

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {forms.map((item, idx) => {
        const title = pickBilingual(item.form.title, item.form.title_vi, fbLang);
        const description = pickBilingual(
          item.form.description,
          item.form.description_vi,
          fbLang,
        );
        const opensLabel = fmtDate(item.form.opens_at);
        const closesLabel = fmtDate(item.form.closes_at);
        const status = statusMeta(item);
        const questionCount = item.questions.length;
        const questionLabel =
          questionCount === 1
            ? t("1 question")
            : t("{{count}} questions", { count: questionCount });

        return (
          <m.article
            key={item.form.id}
            initial={{ opacity: 0, y: 10 }}
            animate={{
              opacity: 1,
              y: 0,
              transition: {
                duration: 0.24,
                delay: Math.min(idx, 6) * 0.04,
                ease: [0.22, 1, 0.36, 1],
              },
            }}
            className="studio-card group flex flex-col justify-between rounded-[var(--radius-card-lg)] border border-line bg-white p-6 transition duration-200 hover:-translate-y-0.5 hover:border-navy-200 hover:shadow-[var(--shadow-card-hover)]"
          >
            <div>
              <div className="flex items-start justify-between gap-3">
                <h2 className="text-base font-semibold text-navy-900">{title}</h2>
                <span
                  className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${status.className}`}
                >
                  {status.label}
                </span>
              </div>

              {description ? (
                <p className="mt-2 line-clamp-3 whitespace-pre-line text-sm text-ink-500">
                  {description}
                </p>
              ) : null}

              <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-ink-500">
                <span className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2.5 py-1 text-navy-900">
                  <ListChecks size={13} className="text-brand-600" />
                  {questionLabel}
                </span>

                {!item.form.allow_multiple_submissions ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2.5 py-1">
                    <LockSimple size={13} className="text-ink-400" />
                    {t("Limit: 1 response per account")}
                  </span>
                ) : null}

                {opensLabel && item.submission_status === "not_open_yet" ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-amber-800">
                    <Clock size={13} />
                    {t("Opens: {{when}}", { when: opensLabel })}
                  </span>
                ) : null}

                {closesLabel ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2.5 py-1">
                    <CalendarBlank size={13} className="text-ink-400" />
                    {t("Closes: {{when}}", { when: closesLabel })}
                  </span>
                ) : null}

                {item.submission_status === "already_submitted" ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-emerald-700">
                    <CheckCircle size={13} weight="fill" />
                    {t("Already submitted")}
                  </span>
                ) : null}
              </div>
            </div>

            <div className="mt-5 border-t border-line pt-4">
              <button
                type="button"
                onClick={() => onSelectForm(item.form.id)}
                className={
                  item.can_submit
                    ? "btn-press inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-[var(--radius-control)] bg-navy-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-navy-800"
                    : "btn-press inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-[var(--radius-control)] border border-line bg-white px-4 py-2 text-sm font-medium text-navy-900 transition hover:bg-surface-tint"
                }
              >
                {item.can_submit ? t("Open form") : t("View submission status")}
                <ArrowRight size={15} className="transition-transform duration-200 group-hover:translate-x-0.5" />
              </button>
            </div>
          </m.article>
        );
      })}
    </div>
  );
}
