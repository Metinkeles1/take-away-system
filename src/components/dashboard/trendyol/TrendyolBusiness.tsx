"use client";

// Trendyol sayfalarında işletme seçimi (birden çok Trendyol hesabı varsa).
// Seçim tarayıcıda saklanır; Menü / Satış / Değerlendirme… arasında geçerken
// korunur. "Tümü" = hepsi bir arada (her işletme ayrı başlık altında).
// Sağlayıcı seçim değişince sayfayı yeniden kurar (key) — önceki işletmenin geç
// gelen cevabı yeni seçimin üstüne yazılmasın.

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import {
  getTrendyolAccountOptions,
  type TrendyolAccountOption,
} from "@/actions/trendyolAccounts";
import { ACCOUNT_DOT_CLASS, accountColor } from "@/lib/integrations/trendyol/accountColors";
import { cn } from "@/lib/utils";

const STORAGE_KEY = "trendyol-isletme";
const CHANGE_EVENT = "trendyol-isletme-change";

function subscribe(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(CHANGE_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(CHANGE_EVENT, cb);
  };
}

function readStored(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

function writeStored(v: string | null) {
  try {
    if (v) localStorage.setItem(STORAGE_KEY, v);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* gizli sekme vb. */
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

interface Ctx {
  ready: boolean; // seçim tarayıcıdan okundu mu
  isletme: string | null; // satıcı ID; null = tümü
  accounts: TrendyolAccountOption[];
  setIsletme: (v: string | null) => void;
}

const TrendyolBusinessContext = createContext<Ctx>({
  ready: true,
  isletme: null,
  accounts: [],
  setIsletme: () => {},
});

// Seçili işletme (satıcı ID) — null ise tüm işletmeler.
export function useTrendyolIsletme(): string | null {
  return useContext(TrendyolBusinessContext).isletme;
}

export function useTrendyolBusiness(): Ctx {
  return useContext(TrendyolBusinessContext);
}

export function TrendyolBusinessProvider({ children }: { children: React.ReactNode }) {
  // Sunucuda (ve hidrasyonda) undefined → sayfa seçim bilinmeden veri çekmesin.
  const stored = useSyncExternalStore(subscribe, readStored, () => undefined);
  const [accounts, setAccounts] = useState<TrendyolAccountOption[] | null>(null);

  useEffect(() => {
    let alive = true;
    getTrendyolAccountOptions()
      .then((list) => alive && setAccounts(list))
      .catch(() => alive && setAccounts([]));
    return () => {
      alive = false;
    };
  }, []);

  // Kayıtlı seçim artık yoksa (hesap silindi/kapatıldı) ya da tek işletme kaldıysa sıfırla.
  const valid =
    !stored ||
    accounts === null ||
    (accounts.length > 1 && accounts.some((a) => a.supplierId === stored));
  useEffect(() => {
    if (!valid) writeStored(null);
  }, [valid]);

  const ready = stored !== undefined && valid;
  const isletme = (valid && stored) || null;

  return (
    <TrendyolBusinessContext.Provider
      value={{ ready, isletme, accounts: accounts ?? [], setIsletme: writeStored }}
    >
      {children}
    </TrendyolBusinessContext.Provider>
  );
}

// Sayfa içeriği: seçim okunana kadar bekler, seçim değişince baştan kurulur.
export function TrendyolBusinessGate({ children }: { children: React.ReactNode }) {
  const { ready, isletme } = useTrendyolBusiness();
  if (!ready) return null;
  return <div key={isletme ?? "all"}>{children}</div>;
}

// Başlıktaki seçici — yalnız 2+ işletme varken görünür.
export function TrendyolBusinessPicker({ className }: { className?: string }) {
  const { isletme, accounts, setIsletme } = useTrendyolBusiness();
  if (accounts.length < 2) return null;

  const options = [
    { id: null as string | null, label: "Tümü", dot: null as string | null },
    ...accounts.map((a) => ({
      id: a.supplierId as string | null,
      label: a.name,
      dot: ACCOUNT_DOT_CLASS[accountColor(a.color)],
    })),
  ];

  return (
    <div
      role="group"
      aria-label="İşletme seç"
      className={cn("flex items-center gap-1 overflow-x-auto scrollbar-hide", className)}
    >
      {options.map((o) => {
        const selected = o.id === isletme;
        return (
          <button
            key={o.id ?? "all"}
            type="button"
            onClick={() => setIsletme(o.id)}
            aria-pressed={selected}
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
              selected
                ? "border-gray-900 bg-gray-900 text-white"
                : "border-gray-200 bg-white text-gray-700 hover:border-gray-400",
            )}
          >
            {o.dot && <span className={cn("h-2 w-2 rounded-full", o.dot)} />}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
