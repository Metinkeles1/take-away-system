import { create } from "zustand";
import { persist } from "zustand/middleware";
import { type CategoryOptions, type Product } from "@/types";
import { getJson, wait } from "@/lib/postJson";

interface MenuResponse {
  items: Product[];
  salesRank: Record<string, number> | null;
  categoryOptions: CategoryOptions | null;
}

const RETRY_DELAYS_MS = [1_500, 4_000];

interface MenuStore {
  items: Product[];
  /** productId -> toplam satılan adet (iptaller hariç). Menüyü popülerliğe göre sıralar. */
  salesRank: Record<string, number>;
  /** Kategori seçenekleri (soğansız, yumurtalı +30₺…). null = henüz yüklenmedi → varsayılan. */
  categoryOptions: CategoryOptions | null;
  fetchedAt: number | null;
  isRefreshing: boolean;
  /** Son yükleme (tekrar denemelerle birlikte) başarısız oldu. */
  loadFailed: boolean;
  /**
   * SWR davranışı: cache varsa anında döner, arka planda yine de fetch eder.
   * Cache yoksa fetch'i bekler.
   */
  loadMenu: () => Promise<void>;
}

export const useMenuStore = create<MenuStore>()(
  persist(
    (set, get) => ({
      items: [],
      salesRank: {},
      categoryOptions: null,
      fetchedAt: null,
      isRefreshing: false,
      loadFailed: false,

      loadMenu: async () => {
        // Önbellek mount sonrası okunur (bkz. skipHydration). Senkron çalışır:
        // önbellekteki menü taze istek beklenmeden anında ekrana gelir.
        if (!useMenuStore.persist.hasHydrated()) void useMenuStore.persist.rehydrate();
        if (get().isRefreshing) return;
        // Düzenleme açılırken iskelet az önce çektiyse ikinci kez isteme.
        // (age < 0: cihaz saati geri alınmış; o zaman yine çek.)
        const age = Date.now() - (get().fetchedAt ?? 0);
        if (age >= 0 && age < 3_000) return;
        set({ isRefreshing: true, loadFailed: false });
        let menu = await getJson<MenuResponse>("/api/menu");
        for (const delay of RETRY_DELAYS_MS) {
          if (menu) break;
          await wait(delay);
          menu = await getJson<MenuResponse>("/api/menu");
        }
        if (!menu) {
          set({ isRefreshing: false, loadFailed: true });
          return;
        }
        set({
          items: menu.items,
          salesRank: menu.salesRank ?? get().salesRank,
          categoryOptions: menu.categoryOptions ?? get().categoryOptions,
          fetchedAt: Date.now(),
          isRefreshing: false,
        });
      },
    }),
    {
      name: "menu-cache",
      // Sunucu boş menüyle çizer; tarayıcı önbelleği ilk çizimde okunursa
      // içerik farklı olur → React #418 (hydration uyuşmazlığı). Önbellek
      // loadMenu içinde, sayfa açıldıktan sonra okunur.
      skipHydration: true,
      // Şema/görsel alanları değiştikçe bu sürümü artır → eski (ör. resimsiz)
      // cache'ler kullanıcı tarayıcılarında otomatik atılır, menü taze çekilir.
      version: 3,
      // Sürüm uyuşmazlığında veriyi merge'e bırak (merge zaten yaşa göre bayat
      // cache'i atıyor). migrate tanımlı olmazsa Zustand konsola uyarı basar.
      migrate: (persisted) => {
        const p = (persisted ?? {}) as Partial<MenuStore>;
        return {
          items: p.items ?? [],
          salesRank: p.salesRank ?? {},
          categoryOptions: p.categoryOptions ?? null,
          fetchedAt: p.fetchedAt ?? null,
        };
      },
      partialize: (state) => ({
        items: state.items,
        salesRank: state.salesRank,
        categoryOptions: state.categoryOptions,
        fetchedAt: state.fetchedAt,
      }),
      // Bayat cache (ör. ürün resimleri eklenmeden önce kaydedilmiş) resimsiz
      // kart flash'ı yapmasın: belirli yaşı geçmişse boş başla, skeleton göster,
      // loadMenu taze veriyi (resimlerle) getirsin.
      merge: (persisted, current) => {
        const p = persisted as Partial<MenuStore> | undefined;
        const MAX_AGE = 12 * 60 * 60 * 1000; // 12 saat
        const fresh = p?.fetchedAt != null && Date.now() - p.fetchedAt < MAX_AGE;
        return {
          ...current,
          items: fresh ? (p?.items ?? []) : [],
          salesRank: fresh ? (p?.salesRank ?? {}) : {},
          categoryOptions: fresh ? (p?.categoryOptions ?? null) : null,
          fetchedAt: fresh ? (p?.fetchedAt ?? null) : null,
        };
      },
    },
  ),
);
