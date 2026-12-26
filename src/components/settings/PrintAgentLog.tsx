"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronDown, Loader2, RefreshCw } from "lucide-react";

import { getPrintAgentLog, type PrintLog, type PrintLogRow } from "@/actions/printAgentLog";

// Kasa programının işlem geçmişi: her sipariş kaç sn'de kabul edildi / fişi
// basıldı, hatalar ve programın hiç işlemediği Trendyol siparişleri.

type Filter = "all" | "order" | "yemeksepeti" | "panel" | "station" | "problem";

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "Tümü" },
  { key: "order", label: "Trendyol" },
  { key: "yemeksepeti", label: "Yemeksepeti" },
  { key: "panel", label: "Panel" },
  { key: "station", label: "İstasyon" },
  { key: "problem", label: "Sorunlu" },
];

const KIND_LABEL: Record<PrintLogRow["kind"], string> = {
  order: "Trendyol",
  yemeksepeti: "Yemeksepeti",
  panel: "Panel",
  station: "İstasyon",
  test: "Deneme",
  missing: "Trendyol",
};

const KIND_CLASS: Record<PrintLogRow["kind"], string> = {
  order: "bg-orange-100 text-orange-700",
  missing: "bg-orange-100 text-orange-700",
  yemeksepeti: "bg-pink-100 text-pink-700",
  panel: "bg-sky-100 text-sky-700",
  station: "bg-violet-100 text-violet-700",
  test: "bg-slate-100 text-slate-600",
};

function isProblem(r: PrintLogRow): boolean {
  return (
    r.kind === "missing" ||
    r.acceptOk === false ||
    !!r.printError ||
    (r.printQueued && !r.printed) ||
    (r.acceptSec ?? 0) > 30 ||
    (r.printSec ?? 0) > 30
  );
}

function fmtSec(n: number): string {
  if (n < 60) return `${n} sn`;
  const m = Math.floor(n / 60);
  const s = n % 60;
  return s ? `${m} dk ${s} sn` : `${m} dk`;
}

function secClass(n: number): string {
  if (n > 60) return "text-rose-600 font-semibold";
  if (n > 30) return "text-amber-600 font-semibold";
  return "text-emerald-700";
}

function Row({ r, week }: { r: PrintLogRow; week: boolean }) {
  const d = new Date(r.at);
  const time = d.toLocaleString("tr-TR", {
    timeZone: "Europe/Istanbul",
    ...(week ? { day: "2-digit", month: "2-digit" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const title =
    r.kind === "test" ? `Deneme · ${r.accountName ?? ""}` : `#${r.orderNumber ?? "?"}${r.accountName ? ` · ${r.accountName}` : ""}`;

  const parts: React.ReactNode[] = [];
  if (r.kind === "missing") {
    parts.push(
      <span key="m" className="font-semibold text-rose-600">
        İşlenmedi{r.status ? ` (Trendyol: ${r.status})` : ""}
      </span>,
    );
  }
  if (r.kind === "order") {
    if (r.acceptOk === true && r.acceptSec !== null) {
      parts.push(
        <span key="a">
          Kabul <span className={secClass(r.acceptSec)}>{fmtSec(r.acceptSec)}</span>
          {r.acceptAttempts > 1 ? ` (${r.acceptAttempts}. denemede)` : ""}
        </span>,
      );
    } else if (r.acceptOk === false) {
      parts.push(
        <span key="a" className="text-rose-600" title={r.acceptError ?? undefined}>
          Kabul edilemedi ({r.acceptAttempts} deneme){r.acceptError ? `: ${r.acceptError}` : ""}
        </span>,
      );
    } else if (r.acceptOk === null) {
      parts.push(<span key="a" className="text-muted-foreground">Kabul ekrandan</span>);
    }
  }
  if (r.kind !== "missing") {
    if (r.printed && r.printSec !== null) {
      parts.push(
        <span key="p">
          Fiş <span className={secClass(r.printSec)}>{fmtSec(r.printSec)}</span>
          {r.printedBy ? ` · ${r.printedBy}` : ""}
        </span>,
      );
    } else if (r.printError) {
      parts.push(
        <span key="p" className="text-rose-600">
          Fiş basılamadı ({r.printAttempts} deneme): {r.printError}
        </span>,
      );
    } else if (r.printQueued) {
      parts.push(
        <span key="p" className="text-amber-600">
          Fiş bekliyor
        </span>,
      );
    } else if (r.kind === "order") {
      parts.push(
        <span key="p" className="text-muted-foreground">
          Fiş yok (basan bilgisayar kapalıydı)
        </span>,
      );
    }
  }

  return (
    <li className={"rounded-lg border px-3 py-2 text-xs " + (isProblem(r) ? "border-rose-200 bg-rose-50/60" : "")}>
      <div className="flex items-center gap-2">
        <span className="shrink-0 tabular-nums text-muted-foreground">{time}</span>
        <span className={"shrink-0 rounded px-1.5 py-0.5 text-xs font-medium " + KIND_CLASS[r.kind]}>
          {KIND_LABEL[r.kind]}
        </span>
        <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
      </div>
      {parts.length > 0 && <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5">{parts}</div>}
    </li>
  );
}

export function PrintAgentLog() {
  const [open, setOpen] = useState(false);
  const [range, setRange] = useState<"today" | "week">("today");
  const [filter, setFilter] = useState<Filter>("all");
  const [log, setLog] = useState<PrintLog | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (r: "today" | "week") => {
    setLoading(true);
    try {
      setLog(await getPrintAgentLog(r));
    } catch {
      /* sonraki yenilemede tekrar dener */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void load(range);
    const t = setInterval(() => void load(range), 15_000);
    return () => clearInterval(t);
  }, [open, range, load]);

  const rows = (log?.rows ?? []).filter((r) =>
    filter === "all"
      ? true
      : filter === "problem"
        ? isProblem(r)
        : filter === "order"
          ? r.kind === "order" || r.kind === "missing"
          : r.kind === filter,
  );
  const s = log?.summary;

  return (
    <div className="border-t pt-3">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between text-sm font-medium"
        aria-expanded={open}
      >
        İşlem geçmişi
        <ChevronDown className={"h-4 w-4 text-muted-foreground transition-transform " + (open ? "rotate-180" : "")} />
      </button>

      {open && (
        <div className="mt-3 space-y-3">
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border p-0.5 text-xs">
              {(["today", "week"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setRange(k)}
                  className={"rounded-md px-3 py-1 " + (range === k ? "bg-primary text-primary-foreground" : "")}
                >
                  {k === "today" ? "Bugün" : "Son 7 gün"}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void load(range)}
              className="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground"
              aria-label="Yenile"
            >
              {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              Yenile
            </button>
          </div>

          {s && (
            <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              <div className="rounded-lg bg-muted/50 p-2">
                <p className="text-muted-foreground">Trendyol</p>
                <p className="text-base font-semibold">{s.trendyol}</p>
              </div>
              <div className="rounded-lg bg-muted/50 p-2">
                <p className="text-muted-foreground">Ort. / en geç kabul</p>
                <p className="text-base font-semibold">
                  {s.avgAcceptSec === null ? "—" : `${fmtSec(s.avgAcceptSec)} / ${fmtSec(s.maxAcceptSec ?? 0)}`}
                </p>
              </div>
              <div className="rounded-lg bg-muted/50 p-2">
                <p className="text-muted-foreground">30 sn&apos;den geç</p>
                <p className={"text-base font-semibold " + (s.slow ? "text-amber-600" : "")}>{s.slow}</p>
              </div>
              <div className="rounded-lg bg-muted/50 p-2">
                <p className="text-muted-foreground">Hata / işlenmedi</p>
                <p className={"text-base font-semibold " + (s.failed + s.missing ? "text-rose-600" : "")}>
                  {s.failed} / {s.missing}
                </p>
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilter(f.key)}
                className={
                  "rounded-full border px-3 py-1 text-xs " +
                  (filter === f.key ? "border-primary bg-primary text-primary-foreground" : "")
                }
              >
                {f.label}
              </button>
            ))}
          </div>

          {!log && loading ? (
            <p className="text-xs text-muted-foreground">Yükleniyor…</p>
          ) : rows.length === 0 ? (
            <p className="text-xs text-muted-foreground">Bu aralıkta kayıt yok.</p>
          ) : (
            <ul className="max-h-112 space-y-1.5 overflow-y-auto">
              {rows.map((r) => (
                <Row key={r.id} r={r} week={range === "week"} />
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">
            Trendyol: süre siparişin gelişinden sayılır. Yemeksepeti / panel / istasyon: fiş istendiği andan. “Fiş
            basıldı” = Windows yazdırma sırasına gitti; yazıcı kapalı ya da kağıt bittiyse fiş çıkmamış olabilir.
          </p>
        </div>
      )}
    </div>
  );
}
