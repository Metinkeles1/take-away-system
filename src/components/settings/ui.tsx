"use client";

import { ChevronDown, RefreshCw } from "lucide-react";

import { cn } from "@/lib/utils";

// Ayarlar ekranının ortak parçaları. Her kart aynı iskeleti kullanır: başlık +
// tek cümle açıklama, sağda anahtar/buton. Uzun anlatım ve kayıtlar <Details>
// içinde kapalı durur.

export function Switch({
  on,
  busy,
  label,
  onToggle,
}: {
  on: boolean;
  busy: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={busy}
      onClick={onToggle}
      className={cn(
        "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-60",
        on ? "bg-emerald-600" : "bg-slate-300",
      )}
    >
      <span
        className={cn(
          "inline-block h-5 w-5 rounded-full bg-white shadow transition-transform",
          on ? "translate-x-6" : "translate-x-1",
        )}
      />
    </button>
  );
}

export function SettingsCard({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <section className="rounded-xl bg-card p-4 text-sm text-card-foreground shadow-sm ring-1 shadow-foreground/3 ring-foreground/8 sm:p-5">
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold">{title}</h3>
          {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      {children && <div className="mt-4 space-y-4">{children}</div>}
    </section>
  );
}

// Kart içinde tek ayar satırı: solda ad + açıklama, sağda anahtar.
export function SettingsRow({
  title,
  description,
  action,
}: {
  title: string;
  description?: React.ReactNode;
  action: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-4">
      <div className="min-w-0 flex-1">
        <p className="font-medium">{title}</p>
        {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
      </div>
      <div className="shrink-0">{action}</div>
    </div>
  );
}

const TONE = {
  ok: "bg-emerald-500",
  warn: "bg-amber-500",
  bad: "bg-rose-500",
  idle: "bg-muted-foreground/40",
};

export function StatusLine({
  tone,
  children,
  onRefresh,
  refreshing,
}: {
  tone: keyof typeof TONE;
  children: React.ReactNode;
  onRefresh?: () => void;
  refreshing?: boolean;
}) {
  return (
    <div className="flex items-start gap-2 rounded-lg bg-muted px-3 py-2 text-xs">
      <span className={cn("mt-1 h-2 w-2 shrink-0 rounded-full", TONE[tone])} />
      <span className="min-w-0 flex-1 wrap-break-word">{children}</span>
      {onRefresh && (
        <button
          type="button"
          onClick={onRefresh}
          className="-m-1.5 p-1.5 text-muted-foreground hover:text-foreground"
          aria-label="Durumu yenile"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
        </button>
      )}
    </div>
  );
}

// Açılır bölüm: kurulum adımları, kayıtlar, seyrek kullanılan ayarlar.
export function Details({
  title,
  open = false,
  children,
}: {
  title: string;
  open?: boolean;
  children: React.ReactNode;
}) {
  return (
    <details open={open} className="group border-t pt-3">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded text-sm font-medium [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="mt-3 space-y-3">{children}</div>
    </details>
  );
}

// Birkaç hazır değerden biri (dakika seçimi gibi).
export function Choices({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  options: readonly { value: number; label: string }[];
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <div role="group" aria-label={label}>
      <p className="mb-1.5 text-xs text-muted-foreground">{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            disabled={disabled}
            aria-pressed={o.value === value}
            onClick={() => o.value !== value && onChange(o.value)}
            className={cn(
              "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
              o.value === value ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
