"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Bike,
  ChevronLeft,
  ChevronRight,
  PhoneIncoming,
  Printer,
  ShoppingBag,
  Store,
  type LucideIcon,
} from "lucide-react";

import { AramaSettingsCard } from "@/components/arama/AramaSettingsCard";
import { CouriersSection } from "@/components/settings/CouriersSection";
import { GoogleContactsCard } from "@/components/settings/GoogleContactsCard";
import { MigrosCard } from "@/components/settings/MigrosCard";
import { ShopSection } from "@/components/settings/ShopSection";
import { StationPrintCard } from "@/components/settings/StationPrintCard";
import { TrendyolAccountsCard } from "@/components/settings/TrendyolAccountsCard";
import { TrendyolAutoAcceptCard } from "@/components/settings/TrendyolAutoAcceptCard";
import { TrendyolPrintAgentCard } from "@/components/settings/TrendyolPrintAgentCard";
import { YemeksepetiBridgeCard } from "@/components/settings/YemeksepetiBridgeCard";
import { cn } from "@/lib/utils";

interface Section {
  id: string; // adreste ?bolum=… olarak durur
  label: string;
  hint: string;
  icon: LucideIcon;
  content: React.ReactNode;
}

const GROUPS: { title: string; sections: Section[] }[] = [
  {
    title: "Genel",
    sections: [
      {
        id: "dukkan",
        label: "Dükkan",
        hint: "Konum, IBAN, aylık hedef",
        icon: Store,
        content: <ShopSection />,
      },
      {
        id: "kuryeler",
        label: "Kuryeler",
        hint: "Liste, çağırma, nakit uyarısı",
        icon: Bike,
        content: <CouriersSection />,
      },
      {
        id: "yazici",
        label: "Yazıcı ve mutfak",
        hint: "Kasa programı, istasyon fişleri",
        icon: Printer,
        content: (
          <>
            <TrendyolPrintAgentCard />
            <StationPrintCard />
          </>
        ),
      },
      {
        id: "telefon",
        label: "Telefon ve rehber",
        hint: "Gelen aramalar, Google Kişiler",
        icon: PhoneIncoming,
        content: (
          <>
            <AramaSettingsCard />
            <GoogleContactsCard />
          </>
        ),
      },
    ],
  },
  {
    title: "Sipariş platformları",
    sections: [
      {
        id: "trendyol",
        label: "Trendyol",
        hint: "Hesaplar, otomatik kabul",
        icon: ShoppingBag,
        content: (
          <>
            <TrendyolAutoAcceptCard />
            <TrendyolAccountsCard />
          </>
        ),
      },
      {
        id: "yemeksepeti",
        label: "Yemeksepeti",
        hint: "Eklenti, otomatik kabul",
        icon: ShoppingBag,
        content: <YemeksepetiBridgeCard />,
      },
      {
        id: "migros",
        label: "Migros Yemek",
        hint: "Bağlantı, otomatik kabul",
        icon: ShoppingBag,
        content: <MigrosCard />,
      },
    ],
  },
];

const SECTIONS = GROUPS.flatMap((g) => g.sections);

export default function SettingsPage() {
  return (
    <Suspense>
      <SettingsView />
    </Suspense>
  );
}

// Geniş ekranda solda bölüm listesi, sağda seçili bölüm. Dar ekranda önce liste
// açılır, bölüme dokununca o bölüm gelir.
function SettingsView() {
  const param = useSearchParams().get("bolum");
  const selected = SECTIONS.find((s) => s.id === param) ?? null;
  const active = selected ?? SECTIONS[0];

  // Açılan bölüm sayfadan çıkana kadar bağlı kalır: bölüm değiştirince yarım
  // kalan değişiklik (ör. istasyon düzeni) kaybolmasın.
  const [visited, setVisited] = useState<string[]>([active.id]);
  if (!visited.includes(active.id)) setVisited([...visited, active.id]);

  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scrollRef.current?.scrollTo(0, 0);
  }, [param]);

  const cameFromList = useRef(false);
  const open = (id: string) => {
    if (id === param) return;
    cameFromList.current = !selected;
    window.history.pushState(null, "", `/settings?bolum=${id}`);
  };
  const backToList = () => {
    if (cameFromList.current) window.history.back();
    else window.history.replaceState(null, "", "/settings");
    cameFromList.current = false;
  };

  return (
    <div ref={scrollRef} className="h-full overflow-y-auto px-3 pt-4 pb-10 sm:px-4 md:px-6 lg:px-8 lg:pt-6">
      <div className="mx-auto max-w-2xl lg:flex lg:max-w-5xl lg:items-start lg:gap-8">
        <div className={cn("lg:sticky lg:top-0 lg:block lg:w-60 lg:shrink-0", selected && "hidden")}>
          <h1 className="mb-4 text-2xl font-bold tracking-tight lg:px-3">Ayarlar</h1>
          <nav aria-label="Ayar bölümleri" className="space-y-5">
            {GROUPS.map((g) => (
              <div key={g.title}>
                <h2 className="mb-1.5 px-3 text-xs font-medium text-muted-foreground">{g.title}</h2>
                <ul className="divide-y overflow-hidden rounded-xl bg-card shadow-sm ring-1 ring-foreground/8 lg:space-y-0.5 lg:divide-y-0 lg:overflow-visible lg:rounded-none lg:bg-transparent lg:shadow-none lg:ring-0">
                  {g.sections.map((s) => {
                    const current = s.id === active.id;
                    return (
                      <li key={s.id}>
                        <button
                          type="button"
                          onClick={() => open(s.id)}
                          aria-current={current ? "page" : undefined}
                          className={cn(
                            "flex w-full items-center gap-3 px-3 py-3 text-left transition-colors hover:bg-foreground/5 lg:rounded-lg lg:py-2",
                            current && "lg:bg-card lg:shadow-sm lg:ring-1 lg:ring-foreground/8 lg:hover:bg-card",
                          )}
                        >
                          <s.icon
                            className={cn("h-5 w-5 shrink-0 text-muted-foreground", current && "lg:text-emerald-600")}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-medium">{s.label}</span>
                            <span className="block truncate text-xs text-muted-foreground">{s.hint}</span>
                          </span>
                          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground lg:hidden" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>
        </div>

        <div className={cn("min-w-0 flex-1 lg:block", !selected && "hidden")}>
          <button
            type="button"
            onClick={backToList}
            className="mb-2 -ml-1 flex items-center gap-1 py-1 text-sm font-medium text-muted-foreground hover:text-foreground lg:hidden"
          >
            <ChevronLeft className="h-4 w-4" />
            Ayarlar
          </button>
          <h2 className="mb-4 text-xl font-semibold tracking-tight lg:leading-8">{active.label}</h2>
          {SECTIONS.filter((s) => visited.includes(s.id)).map((s) => (
            <div key={s.id} hidden={s.id !== active.id} className="space-y-4">
              {s.content}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
