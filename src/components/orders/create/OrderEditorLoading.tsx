"use client";

import { Skeleton } from "@/components/ui/skeleton";
import ProductSelector from "./ProductSelector";

// Düzenleme ekranı açılırken: sipariş sunucudan gelene kadar menü hemen görünür
// (ve arkada tazelenir), yalnız sağdaki sepet iskelettir. Düzen OrderEditor ile aynı.
// inert: taslak henüz yüklenmedi, bu sırada eklenen ürün kaybolurdu.
export default function OrderEditorLoading() {
  return (
    <main
      aria-busy="true"
      className="h-full flex flex-col px-3 pt-3 sm:px-4 sm:pt-4 md:px-6 md:pt-5 lg:px-8 lg:pt-6 overflow-hidden"
    >
      <div className="mb-3 space-y-3 shrink-0">
        <div className="flex items-center gap-3">
          <Skeleton className="h-8 w-16" />
          <div>
            <Skeleton className="h-7 w-56 sm:h-8" />
            <p className="hidden xl:block text-xs text-muted-foreground mt-0.5">Sipariş açılıyor…</p>
          </div>
        </div>
        <Skeleton className="xl:hidden h-5 w-full" />
      </div>
      <div className="flex-1 min-h-0 grid gap-4 xl:gap-5 grid-cols-1 xl:grid-cols-[minmax(0,1fr)_380px] 2xl:grid-cols-[minmax(0,1fr)_420px]">
        <div inert className="min-w-0 min-h-0 pb-20 xl:pb-3 opacity-70">
          <ProductSelector />
        </div>
        <div className="hidden xl:block min-w-0 min-h-0 pb-3">
          <div className="h-full rounded-2xl bg-card ring-1 ring-foreground/8 p-4 space-y-4">
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-4 w-24" />
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        </div>
      </div>
    </main>
  );
}
