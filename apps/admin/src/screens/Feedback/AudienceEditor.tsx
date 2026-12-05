import { useState } from "react";
import { CaretDown, CaretUp, UsersThree } from "@phosphor-icons/react";
import {
  FEEDBACK_PLAN_TARGETS,
  FEEDBACK_SEGMENT_TARGETS,
  cn,
  type FeedbackAudienceMode,
  type FeedbackPlanTarget,
  type FeedbackSegmentTarget,
} from "@etymos/shared";
import { EmailPicker } from "../../components/EmailPicker";
import { t, tr } from "../../lib/i18n";
import { planLabel } from "../../lib/plans";

const SEGMENT_LABELS: Record<FeedbackSegmentTarget, { label: string; hint: string }> = {
  purchased_pack: {
    label: tr("Purchased a check bundle"),
    hint: tr("Accounts with at least one paid check bundle purchase"),
  },
  spent_pack: {
    label: tr("Already spent a check bundle"),
    hint: tr("Accounts that have used at least one check from a paid check bundle"),
  },
  paying_customer: {
    label: tr("Any paying customer"),
    hint: tr("Completed at least one paid plan or check bundle order"),
  },
  non_paying: {
    label: tr("Non-paying users"),
    hint: tr("Have never completed a paid plan or check bundle purchase"),
  },
};

interface AudienceEditorProps {
  mode: FeedbackAudienceMode;
  plans: FeedbackPlanTarget[];
  segments: FeedbackSegmentTarget[];
  emails: string[];
  hasError?: boolean;
  hintText?: string;
  onChange: (patch: {
    audience_mode?: FeedbackAudienceMode;
    audience_plans?: FeedbackPlanTarget[];
    audience_segments?: FeedbackSegmentTarget[];
    audience_emails?: string[];
  }) => void;
}

export function summarizeQuestionAudience(
  mode: FeedbackAudienceMode,
  plans: FeedbackPlanTarget[],
  segments: FeedbackSegmentTarget[],
  emailsCount: number,
): string {
  if (mode === "all") return t("All signed-in users");
  const parts: string[] = [];
  if (plans.length > 0) parts.push(plans.map((p) => planLabel(p)).join(", "));
  for (const s of segments) parts.push(t(SEGMENT_LABELS[s].label));
  if (emailsCount > 0) parts.push(t("{{count}} email(s)", { count: emailsCount }));
  return parts.length > 0 ? parts.join(" · ") : t("No customer segment chosen");
}

export function AudienceEditor({
  mode,
  plans,
  segments,
  emails,
  hasError = false,
  hintText,
  onChange,
}: AudienceEditorProps) {
  const [open, setOpen] = useState(mode === "targeted");

  function togglePlan(plan: FeedbackPlanTarget) {
    const next = plans.includes(plan) ? plans.filter((p) => p !== plan) : [...plans, plan];
    onChange({ audience_plans: next });
  }

  function toggleSegment(seg: FeedbackSegmentTarget) {
    const next = segments.includes(seg) ? segments.filter((s) => s !== seg) : [...segments, seg];
    onChange({ audience_segments: next });
  }

  const summaryText = summarizeQuestionAudience(mode, plans, segments, emails.length);

  return (
    <div
      className={cn(
        "rounded-control border bg-surface-muted/60 px-3.5 py-2.5",
        hasError ? "border-destructive bg-destructive-bg/40" : "border-border",
      )}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
      >
        <div className="flex min-w-0 items-center gap-2">
          <UsersThree size={16} weight="bold" className="shrink-0 text-accent" />
          <span className="text-caption font-medium text-fg-muted">{t("Target audience")}:</span>
          <span className={cn("truncate text-caption font-semibold", hasError ? "text-destructive" : "text-fg")}>
            {summaryText}
          </span>
        </div>
        {open ? (
          <CaretUp size={15} className="shrink-0 text-fg-subtle" />
        ) : (
          <CaretDown size={15} className="shrink-0 text-fg-subtle" />
        )}
      </button>

      {open && (
        <div className="mt-3 space-y-3 border-t border-border pt-3">
          <div className="inline-flex flex-wrap rounded-control border border-border bg-surface p-0.5">
            {(
              [
                ["all", tr("All signed-in users")],
                ["targeted", tr("Specific customer segments")],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                aria-pressed={mode === val}
                onClick={() =>
                  onChange(
                    val === "all"
                      ? { audience_mode: "all", audience_plans: [], audience_segments: [], audience_emails: [] }
                      : { audience_mode: "targeted" },
                  )
                }
                className={cn(
                  "cursor-pointer rounded-[calc(var(--radius-control)-2px)] px-3 py-1 text-caption font-medium transition-colors",
                  mode === val ? "bg-accent text-white" : "text-fg-muted hover:text-fg",
                )}
              >
                {t(label)}
              </button>
            ))}
          </div>

          {mode === "targeted" && (
            <div className="space-y-3">
              <div>
                <p className="mb-1.5 text-caption font-medium text-fg-muted">{t("Active subscription plans")}</p>
                <div className="flex flex-wrap gap-2">
                  {FEEDBACK_PLAN_TARGETS.map((plan) => {
                    const checked = plans.includes(plan);
                    return (
                      <label
                        key={plan}
                        className={cn(
                          "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-caption font-medium transition-colors",
                          checked
                            ? "border-accent bg-accent-bg text-accent"
                            : "border-border bg-surface text-fg-muted hover:text-fg",
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => togglePlan(plan)}
                          className="sr-only"
                        />
                        {planLabel(plan)}
                      </label>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-caption font-medium text-fg-muted">{t("Customer purchase & bundle history")}</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {FEEDBACK_SEGMENT_TARGETS.map((seg) => {
                    const checked = segments.includes(seg);
                    return (
                      <label
                        key={seg}
                        className={cn(
                          "flex cursor-pointer items-start gap-2 rounded-control border p-2.5 text-left transition-colors",
                          checked
                            ? "border-accent bg-accent-bg/50"
                            : "border-border bg-surface hover:bg-surface-raised",
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSegment(seg)}
                          className="mt-0.5 size-4 accent-accent"
                        />
                        <span className="min-w-0">
                          <span className="block text-caption font-semibold text-fg">
                            {t(SEGMENT_LABELS[seg].label)}
                          </span>
                          <span className="block text-micro text-fg-muted">
                            {t(SEGMENT_LABELS[seg].hint)}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-caption font-medium text-fg-muted">{t("Specific accounts (optional)")}</p>
                <EmailPicker
                  emails={emails}
                  onChange={(nextEmails) => onChange({ audience_emails: nextEmails })}
                />
              </div>

              <p className="text-micro text-fg-subtle">
                {hintText ?? t("Users see this question if their account matches any selected plan, segment, or email above.")}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
