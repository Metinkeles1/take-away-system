import { AlertTriangle } from "lucide-react";
import { formatCurrency, cn } from "@/lib/utils";
import {
  daysOpen,
  agingLevel,
  agingLabel,
  AGING_BADGE_CLASS,
} from "@/lib/orders/aging";
import type { CustomerOpenAccounts, DebtPrintMode } from "@/types";

const DEBT_MODES: { value: DebtPrintMode; label: string }[] = [
  { value: "detail", label: "Detaylı" },
  { value: "total", label: "Sadece toplam" },
  { value: "none", label: "Gösterme" },
];

// Yeni sipariş alınırken müşterinin ödenmemiş siparişleri varsa uyarı gösterir.
// Borç birikmeden önce operatör görür, peşin tahsil etmeyi tercih edebilir.
// Veri panelden `useCustomerOpenAccounts` ile gelir (fiş ile ortak — tek sorgu).
// Altındaki seçim, eski borcun basılan fişte nasıl görüneceğini belirler.
export function CustomerOpenAccountWarning({
  accounts,
  debtMode,
  onDebtModeChange,
}: {
  accounts: CustomerOpenAccounts | null;
  debtMode: DebtPrintMode;
  onDebtModeChange: (mode: DebtPrintMode) => void;
}) {
  if (!accounts) return null;

  // En eski borcun yaşına göre uyarı tonu — riskli alacak öne çıksın.
  const oldest = Math.max(...accounts.orders.map((o) => daysOpen(o.createdAt)));
  const level = agingLevel(oldest);
  const isDanger = level === "danger";

  return (
    <div
      className={cn(
        "rounded-xl border px-3 py-2.5 text-sm",
        isDanger
          ? "border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
          : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200",
      )}
    >
      <div className="flex items-center gap-2 font-semibold">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        Açık hesap: {accounts.count} sipariş · {formatCurrency(accounts.total)}
      </div>
      <ul className="mt-1.5 space-y-1">
        {accounts.orders.map((o) => {
          const d = daysOpen(o.createdAt);
          return (
            <li
              key={o.id}
              className="flex items-center justify-between gap-2 text-xs"
            >
              <span className="font-medium">#{o.orderNumber}</span>
              <span
                className={cn(
                  "ml-auto rounded-full border px-1.5 py-0.5 text-[10px] font-semibold",
                  AGING_BADGE_CLASS[agingLevel(d)],
                )}
              >
                {agingLabel(d)}
              </span>
              <span className="w-16 text-right font-semibold tabular-nums">
                {formatCurrency(o.total)}
              </span>
            </li>
          );
        })}
      </ul>
      <div className="mt-2.5 border-t border-current/15 pt-2">
        <div className="mb-1.5 text-xs font-semibold">Fişte eski borç:</div>
        <div className="grid grid-cols-3 gap-1">
          {DEBT_MODES.map((m) => (
            <button
              key={m.value}
              type="button"
              onClick={() => onDebtModeChange(m.value)}
              aria-pressed={debtMode === m.value}
              className={cn(
                "rounded-lg border px-2 py-1.5 text-xs font-medium transition-colors",
                debtMode === m.value
                  ? "border-current bg-background text-foreground shadow-sm"
                  : "border-transparent bg-current/5 hover:bg-current/10",
              )}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
