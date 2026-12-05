import { useMemo, useState } from "react";
import { CaretDown, Eye, Star, UploadSimple, X } from "@phosphor-icons/react";
import {
  FEEDBACK_PLAN_TARGETS,
  allowedAcceptAttrForQuestion,
  cn,
  matchesFormAndQuestionsAudience,
  pickBilingual,
  type AdminFeedbackQuestion,
  type FeedbackAudienceRule,
  type FeedbackLanguage,
  type FeedbackPlanTarget,
} from "@etymos/shared";
import { t, tr } from "../../lib/i18n";
import { planLabel } from "../../lib/plans";

interface PreviewModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  titleVi: string;
  description: string;
  descriptionVi: string;
  opensAt?: string | null;
  closesAt?: string | null;
  allowMultipleSubmissions?: boolean;
  formAudience?: FeedbackAudienceRule;
  questions: AdminFeedbackQuestion[];
}

function formatPreviewTime(iso: string, lang: FeedbackLanguage): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms).toLocaleString(lang === "vi" ? "vi-VN" : "en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function PreviewModal({
  open,
  onClose,
  title,
  titleVi,
  description,
  descriptionVi,
  opensAt = null,
  closesAt = null,
  allowMultipleSubmissions = true,
  formAudience = {
    audience_mode: "all",
    audience_plans: [],
    audience_segments: [],
    audience_emails: [],
  },
  questions,
}: PreviewModalProps) {
  const [lang, setLang] = useState<FeedbackLanguage>("vi");
  const [effectivePlan, setEffectivePlan] = useState<FeedbackPlanTarget>("free");
  const [purchasedPack, setPurchasedPack] = useState(false);
  const [spentPack, setSpentPack] = useState(false);
  const [payingCustomer, setPayingCustomer] = useState(false);
  const [email, setEmail] = useState("");

  const { formMatches, matchingQuestions } = useMemo(() => {
    const profile = {
      effective_plan: effectivePlan,
      purchased_pack: purchasedPack,
      spent_pack: spentPack,
      paying_customer: payingCustomer || effectivePlan !== "free" || purchasedPack,
      email,
    };
    const res = matchesFormAndQuestionsAudience(formAudience, questions, profile);
    return { formMatches: res.formMatches, matchingQuestions: res.questions };
  }, [formAudience, questions, effectivePlan, purchasedPack, spentPack, payingCustomer, email]);

  if (!open) return null;

  const resolvedTitle = pickBilingual(title, titleVi, lang) || t("Untitled form");
  const resolvedDesc = pickBilingual(description, descriptionVi, lang);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div
        role="dialog"
        aria-modal="true"
        className="flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-card border border-border bg-surface shadow-pop"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Eye size={18} weight="bold" className="text-accent" />
            <h2 className="text-body font-semibold text-fg">{t("User preview (read-only simulation)")}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close preview")}
            className="cursor-pointer rounded-full p-1 text-fg-subtle hover:bg-surface-raised hover:text-fg"
          >
            <X size={18} />
          </button>
        </div>

        <div className="border-b border-border bg-surface-muted/60 px-5 py-3 text-caption">
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex rounded-control border border-border bg-surface p-0.5">
              {(["en", "vi"] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setLang(code)}
                  className={cn(
                    "cursor-pointer rounded-[calc(var(--radius-control)-2px)] px-2.5 py-1 text-micro font-semibold uppercase",
                    lang === code ? "bg-accent text-white" : "text-fg-muted hover:text-fg",
                  )}
                >
                  {code}
                </button>
              ))}
            </div>

            <label className="flex items-center gap-1.5 text-fg-muted">
              <span>{t("Simulated plan")}:</span>
              <div className="relative inline-flex items-center">
                <select
                  value={effectivePlan}
                  onChange={(e) => setEffectivePlan(e.target.value as FeedbackPlanTarget)}
                  className="appearance-none cursor-pointer rounded-control border border-border bg-surface py-1 pl-3 pr-8 text-caption text-fg outline-none focus:border-accent"
                >
                  {FEEDBACK_PLAN_TARGETS.map((p) => (
                    <option key={p} value={p}>
                      {planLabel(p)}
                    </option>
                  ))}
                </select>
                <CaretDown
                  size={14}
                  weight="bold"
                  aria-hidden="true"
                  className="pointer-events-none absolute right-2.5 text-fg-muted"
                />
              </div>
            </label>

            <label className="inline-flex cursor-pointer items-center gap-1.5 text-fg-muted">
              <input
                type="checkbox"
                checked={purchasedPack}
                onChange={(e) => {
                  setPurchasedPack(e.target.checked);
                  if (!e.target.checked) setSpentPack(false);
                }}
                className="accent-accent"
              />
              {t(tr("Purchased a check bundle"))}
            </label>

            <label className="inline-flex cursor-pointer items-center gap-1.5 text-fg-muted">
              <input
                type="checkbox"
                checked={spentPack}
                onChange={(e) => {
                  setSpentPack(e.target.checked);
                  if (e.target.checked) setPurchasedPack(true);
                }}
                className="accent-accent"
              />
              {t(tr("Already spent a check bundle"))}
            </label>

            <label className="inline-flex cursor-pointer items-center gap-1.5 text-fg-muted">
              <input
                type="checkbox"
                checked={payingCustomer}
                onChange={(e) => setPayingCustomer(e.target.checked)}
                className="accent-accent"
              />
              {t(tr("Any paying customer"))}
            </label>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t("Optional simulated user email…")}
              className="w-64 rounded-control border border-border bg-surface px-2.5 py-1 text-caption text-fg outline-none focus:border-accent"
            />
            <span className="font-mono text-micro text-fg-muted">
              {t("Showing {{shown}} of {{total}} question(s)", {
                shown: matchingQuestions.length,
                total: questions.length,
              })}
            </span>
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto bg-bg p-5">
          <div className="rounded-card border border-t-4 border-border border-t-accent bg-surface p-5">
            <h3 className="text-h2 font-bold text-fg">{resolvedTitle}</h3>
            {resolvedDesc && <p className="mt-1.5 whitespace-pre-line text-body text-fg-muted">{resolvedDesc}</p>}
            {(opensAt || closesAt || !allowMultipleSubmissions) && (
              <div className="mt-2.5 flex flex-wrap gap-2 text-micro text-fg-subtle">
                {opensAt && (
                  <span className="rounded-full bg-surface-muted px-2.5 py-0.5">
                    {lang === "vi"
                      ? `Mở lúc: ${formatPreviewTime(opensAt, lang)}`
                      : `Opens: ${formatPreviewTime(opensAt, lang)}`}
                  </span>
                )}
                {closesAt && (
                  <span className="rounded-full bg-surface-muted px-2.5 py-0.5">
                    {lang === "vi"
                      ? `Đóng lúc: ${formatPreviewTime(closesAt, lang)}`
                      : `Closes: ${formatPreviewTime(closesAt, lang)}`}
                  </span>
                )}
                {!allowMultipleSubmissions && (
                  <span className="rounded-full bg-surface-muted px-2.5 py-0.5">
                    {lang === "vi" ? "Giới hạn: 1 phản hồi / tài khoản" : "Limit: 1 response per account"}
                  </span>
                )}
              </div>
            )}
          </div>

          {!formMatches ? (
            <div className="rounded-card border border-dashed border-warning/50 bg-warning-bg/30 p-8 text-center text-body text-fg">
              {t("This simulated customer does not match the form-level target audience, so this form is hidden for them.")}
            </div>
          ) : matchingQuestions.length === 0 ? (
            <div className="rounded-card border border-dashed border-border bg-surface p-8 text-center text-body text-fg-muted">
              {t("No questions match this simulated customer profile.")}
            </div>
          ) : (
            matchingQuestions.map((q) => {
              const prompt = pickBilingual(q.prompt, q.prompt_vi, lang) || t("Untitled question");
              const help = pickBilingual(q.description, q.description_vi, lang);
              const options = q.config.options ?? [];
              return (
                <div key={q.id} className="rounded-card border border-border bg-surface p-5">
                  <p className="text-body font-semibold text-fg">
                    {prompt}
                    {q.required && <span className="ml-1 text-destructive">*</span>}
                  </p>
                  {help && <p className="mt-1 text-caption text-fg-muted">{help}</p>}

                  <div className="mt-3 text-caption text-fg-muted">
                    {q.question_type === "short_answer" && (
                      <input
                        disabled
                        placeholder={lang === "vi" ? "Câu trả lời của bạn" : "Short answer text"}
                        className="w-full rounded-control border border-border bg-surface-muted px-3 py-2"
                      />
                    )}
                    {q.question_type === "paragraph" && (
                      <textarea
                        disabled
                        rows={2}
                        placeholder={lang === "vi" ? "Đoạn văn trả lời" : "Long answer text"}
                        className="w-full rounded-control border border-border bg-surface-muted px-3 py-2"
                      />
                    )}
                    {(q.question_type === "multiple_choice" || q.question_type === "checkboxes") && (
                      <div className="space-y-1.5">
                        {options.map((opt) => (
                          <div key={opt.id} className="flex items-center gap-2">
                            <input
                              type={q.question_type === "multiple_choice" ? "radio" : "checkbox"}
                              disabled
                            />
                            <span>{pickBilingual(opt.label, opt.label_vi, lang) || opt.id}</span>
                          </div>
                        ))}
                        {q.config.allow_other && (
                          <div className="flex items-center gap-2">
                            <input
                              type={q.question_type === "multiple_choice" ? "radio" : "checkbox"}
                              disabled
                            />
                            <span>{lang === "vi" ? "Khác..." : "Other..."}</span>
                          </div>
                        )}
                      </div>
                    )}
                    {q.question_type === "dropdown" && (
                      <select disabled className="rounded-control border border-border bg-surface-muted px-3 py-2">
                        <option>{options.map((o) => pickBilingual(o.label, o.label_vi, lang)).join(" / ")}</option>
                      </select>
                    )}
                    {q.question_type === "linear_scale" && (
                      <div className="flex items-center gap-2">
                        <span>{pickBilingual(q.config.min_label, q.config.min_label_vi, lang)}</span>
                        {Array.from(
                          { length: Math.max(1, (q.config.max ?? 5) - (q.config.min ?? 1) + 1) },
                          (_, i) => (q.config.min ?? 1) + i,
                        ).map((n) => (
                          <span key={n} className="inline-flex size-7 items-center justify-center rounded-full border border-border">
                            {n}
                          </span>
                        ))}
                        <span>{pickBilingual(q.config.max_label, q.config.max_label_vi, lang)}</span>
                      </div>
                    )}
                    {q.question_type === "star_rating" && (
                      <div className="flex items-center gap-1 text-fg-subtle">
                        {Array.from({ length: q.config.max ?? 5 }, (_, i) => (
                          <Star key={i} size={20} />
                        ))}
                      </div>
                    )}
                    {q.question_type === "file_upload" && (
                      <div className="flex flex-col items-center justify-center rounded-control border border-dashed border-border bg-surface-muted/60 px-4 py-4 text-center">
                        <UploadSimple size={20} className="text-fg-subtle" />
                        <span className="mt-1.5 text-caption font-medium text-fg">
                          {lang === "vi" ? "Chọn tệp (tối đa 5 MB)" : "Choose file (max 5 MB)"}
                        </span>
                        <span className="mt-0.5 text-micro text-fg-subtle">
                          {allowedAcceptAttrForQuestion(q.config).replace(/,/g, " · ")}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border bg-surface px-5 py-3">
          <p className="text-micro text-fg-subtle">
            {t("Preview interactions do not record a real submission.")}
          </p>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-control border border-border px-3.5 py-1.5 text-caption font-medium text-fg hover:bg-surface-raised"
          >
            {t("Close")}
          </button>
        </div>
      </div>
    </div>
  );
}
