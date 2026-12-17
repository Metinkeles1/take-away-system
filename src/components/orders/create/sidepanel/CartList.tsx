import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ProductImage } from "@/components/products/ProductImage";
import { productImage, fallbackProductUrl } from "@/lib/images";
import { cn, formatCurrency } from "@/lib/utils";
import { ShoppingCart, Plus, Minus, Trash2, SlidersHorizontal, Split, Gift, BookmarkPlus } from "lucide-react";
import { toast } from "sonner";
import { type ItemOptionGroup, type OrderDraft } from "@/types";
import { addCategoryOption, getCategoryOptions } from "@/actions/menuOptions";
import { useMenuStore } from "@/store/menuStore";
import { useOrderStore } from "@/store/orderStore";
import { SectionTitle } from "./SectionTitle";
import { PortionBadge } from "../../PortionBadge";
import { ItemOptionChips } from "../../ItemOptionChips";
import { orderItemKey, orderItemUnitPrice } from "@/lib/orders/items";
import { normalizeOptionLabel, optionGroupsFor } from "@/lib/orders/itemOptions";

interface CartListProps {
  items: OrderDraft["items"];
  onIncrement: (key: string, currentQty: number) => void;
  onDecrement: (key: string, currentQty: number) => void;
  onRemove: (key: string) => void;
}

export function CartList({ items, onIncrement, onDecrement, onRemove }: CartListProps) {
  const totalItems = items.reduce((sum, i) => sum + i.quantity, 0);
  // Sipariş kaydında ürün resmi tutulmaz (DB'yi şişirmesin); düzenleme
  // ekranında resim ürün id'si üzerinden canlı menüden alınır.
  const menuItems = useMenuStore((s) => s.items);
  // İstek paneli açık olan satır (aynı anda tek satır)
  const [openKey, setOpenKey] = useState<string | null>(null);

  return (
    <section>
      <SectionTitle
        icon={ShoppingCart}
        title="Sepet"
        right={
          totalItems > 0 ? (
            <span className="text-xs text-muted-foreground tabular-nums">
              {totalItems} ürün
            </span>
          ) : null
        }
      />
      {items.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-6 text-muted-foreground rounded-lg bg-muted/30">
          <ShoppingCart className="mb-2 h-8 w-8 opacity-30" />
          <p className="text-xs">Henüz ürün eklenmedi</p>
        </div>
      ) : (
        <ul className="space-y-1.5">
          {items.map((item) => {
            const key = orderItemKey(item);
            const unitPrice = orderItemUnitPrice(item);
            const isOpen = openKey === key;
            const hasExtras = Boolean(item.options?.length || item.note || item.complimentary);
            return (
              <li
                key={key}
                className={cn(
                  "rounded-lg transition-colors",
                  isOpen ? "bg-muted/50 ring-1 ring-foreground/8" : "hover:bg-muted/40",
                )}
              >
                <div className="flex items-center gap-2 p-1.5">
                  <div className="h-9 w-9 rounded-md overflow-hidden shrink-0 ring-1 ring-foreground/8">
                    <ProductImage
                      src={productImage({
                        ...item.product,
                        image:
                          menuItems.find((m) => m.id === item.product.id)?.image ??
                          item.product.image,
                      })}
                      alt={item.product.name}
                      fallbackSrc={fallbackProductUrl(
                        item.product.id,
                        item.product.category,
                        item.product.name,
                      )}
                      placeholderClassName="h-full w-full"
                    />
                  </div>
                  {/* Satıra dokununca istek paneli açılır (soğansız vb.) */}
                  <button
                    type="button"
                    onClick={() => setOpenKey(isOpen ? null : key)}
                    aria-expanded={isOpen}
                    title="İstek ekle (soğansız, acısız…)"
                    className="flex-1 min-w-0 text-left cursor-pointer"
                  >
                    <p className="flex items-center gap-1 text-xs font-medium leading-tight">
                      <span className="truncate">{item.product.name}</span>
                      <SlidersHorizontal
                        className={cn(
                          "h-3 w-3 shrink-0",
                          isOpen || hasExtras ? "text-primary" : "text-muted-foreground/50",
                        )}
                      />
                    </p>
                    <div className="mt-0.5 flex items-center gap-1.5 min-w-0">
                      {item.portion && <PortionBadge portion={item.portion} />}
                      <p className="text-[11px] text-muted-foreground tabular-nums truncate">
                        {/* Adet 1 iken birim fiyat = tutar; dar panelde yer kaplamasın */}
                        {item.complimentary ? (
                          <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-600">
                            <Gift className="h-3 w-3" />
                            İkram
                          </span>
                        ) : (
                          <>
                            {item.quantity > 1 && `${item.quantity} × ${formatCurrency(unitPrice)} `}
                            <span className="font-semibold text-foreground">
                              {formatCurrency(item.totalPrice)}
                            </span>
                          </>
                        )}
                      </p>
                    </div>
                    {!isOpen && <ItemOptionChips item={item} className="mt-1" />}
                  </button>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 w-6 p-0 rounded-full"
                      onClick={() => onDecrement(key, item.quantity)}
                    >
                      <Minus className="h-3 w-3" />
                    </Button>
                    <span className="w-5 text-center text-xs font-bold tabular-nums">
                      {item.quantity}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 w-6 p-0 rounded-full"
                      onClick={() => onIncrement(key, item.quantity)}
                    >
                      <Plus className="h-3 w-3" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 w-6 p-0 text-destructive hover:text-destructive"
                      onClick={() => onRemove(key)}
                    >
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                </div>
                {isOpen && (
                  <ItemRequestPanel
                    item={item}
                    itemKey={key}
                    onSplit={(newKey) => setOpenKey(newKey)}
                    onDone={() => setOpenKey(null)}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// Satırın istek paneli: kategoriye göre hazır seçimler (tek dokunuş aç/kapat),
// serbest not ve adet > 1 ise "1 tanesini ayır" (biri soğansız, biri normal).
function ItemRequestPanel({
  item,
  itemKey,
  onSplit,
  onDone,
}: {
  item: OrderDraft["items"][number];
  itemKey: string;
  onSplit: (newKey: string) => void;
  onDone: () => void;
}) {
  const toggleItemOption = useOrderStore((s) => s.toggleItemOption);
  const updateItemNote = useOrderStore((s) => s.updateItemNote);
  const splitItem = useOrderStore((s) => s.splitItem);
  const toggleComplimentary = useOrderStore((s) => s.toggleComplimentary);
  const categoryOptions = useMenuStore((s) => s.categoryOptions);
  // Gizli seçenekler güncel üründen okunur (sipariş kaydındaki kopyada yok)
  const liveProduct = useMenuStore((s) => s.items.find((m) => m.id === item.product.id));
  const [saving, setSaving] = useState(false);
  const selected = item.options ?? [];
  const groups = [...optionGroupsFor(categoryOptions, liveProduct ?? item.product)];

  // Elle yazılan notu kategorinin kalıcı çipine çevirir: virgülle ayrılan her
  // parça ayrı çip olur ("açık, çok kaşarlı"), satırda seçili gelir, not temizlenir.
  async function saveNoteAsOption() {
    const parts = [
      ...new Set((item.note ?? "").split(",").map(normalizeOptionLabel).filter(Boolean)),
    ];
    if (parts.length === 0) return;
    const category = item.product.category;
    setSaving(true);
    try {
      let catGroups: ItemOptionGroup[] = [];
      for (const p of parts) catGroups = await addCategoryOption(category, p);
      // Menü henüz yüklenmediyse tüm listeyi çek; yoksa diğer kategoriler
      // bir süre varsayılana döner.
      const current = useMenuStore.getState().categoryOptions ?? (await getCategoryOptions());
      useMenuStore.setState({ categoryOptions: { ...current, [category]: catGroups } });
      const unmatched: string[] = [];
      for (const p of parts) {
        const k = p.toLocaleLowerCase("tr-TR");
        const group = catGroups.find((g) =>
          g.options.some((o) => o.label.toLocaleLowerCase("tr-TR") === k),
        );
        const option = group?.options.find((o) => o.label.toLocaleLowerCase("tr-TR") === k);
        if (!group || !option) {
          unmatched.push(p);
          continue;
        }
        const line = useOrderStore.getState().draft.items.find((i) => orderItemKey(i) === itemKey);
        if (!line?.options?.includes(option.label)) toggleItemOption(itemKey, option, group);
      }
      // Seçeneğe dönüşemeyen kısım notta kalır; istek siparişten düşmesin.
      updateItemNote(itemKey, unmatched.join(", "));
      toast.success(
        parts.length === 1
          ? `"${parts[0]}" listeye kaydedildi`
          : `${parts.length} istek listeye kaydedildi`,
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Kaydedilemedi");
    } finally {
      setSaving(false);
    }
  }
  // Listeden kalkmış ama satırda seçili duran (eski sipariş) seçenek de
  // görünsün ki kaldırılabilsin.
  const known = new Set(groups.flatMap((g) => g.options.map((o) => o.label)));
  const orphans = selected.filter((l) => !known.has(l));
  if (orphans.length > 0) {
    groups.push({
      id: "orphans",
      name: "Diğer",
      mode: "multi",
      options: orphans.map((label) => ({
        id: `orphan-${label}`,
        label,
        price: item.optionExtras?.find((e) => e.label === label)?.price ?? 0,
      })),
    });
  }

  return (
    <div className="space-y-2 px-1.5 pb-2">
      {item.quantity > 1 && (
        <button
          type="button"
          onClick={() => {
            const newKey = splitItem(itemKey);
            if (newKey) onSplit(newKey);
          }}
          className="flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-primary/40 py-1.5 text-xs font-medium text-primary hover:bg-primary/5 cursor-pointer"
        >
          <Split className="h-3.5 w-3.5" />
          1 tanesini ayır — sadece birine istek ekle
        </button>
      )}
      {/* İkram: satır ücretsiz olur. Birden çok adetten sadece biri ikramsa
          önce "1 tanesini ayır", sonra ayrılan satırı ikram yap. */}
      <button
        type="button"
        aria-pressed={Boolean(item.complimentary)}
        onClick={() => toggleComplimentary(itemKey)}
        className={cn(
          "flex w-full items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium ring-1 transition-colors cursor-pointer",
          item.complimentary
            ? "bg-emerald-600 text-white ring-emerald-600"
            : "text-emerald-700 ring-emerald-600/40 hover:bg-emerald-50",
        )}
      >
        <Gift className="h-3.5 w-3.5" />
        {item.complimentary
          ? "İkram — ücret alınmıyor (geri almak için dokun)"
          : item.quantity > 1
            ? `İkram yap (${item.quantity} adedin hepsi ücretsiz)`
            : "İkram yap (ücretsiz)"}
      </button>
      {/* Gruplar arka arkaya akar; tek seçimli grubun çipleri birbirine
          yapışık durur ki "biri seçilince diğeri kalkar" belli olsun. */}
      {groups.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {groups.map((g) =>
            g.options.map((o, idx) => {
              const on = selected.includes(o.label);
              const single = g.mode === "single";
              return (
                <button
                  key={o.id}
                  type="button"
                  aria-pressed={on}
                  title={single ? `${g.name}: tek seçim` : undefined}
                  onClick={() => toggleItemOption(itemKey, o, g)}
                  className={cn(
                    "rounded-full px-2.5 py-1 text-xs font-medium ring-1 transition-colors cursor-pointer active:scale-95",
                    single && idx > 0 && "-ml-1",
                    on
                      ? "bg-destructive text-white ring-destructive"
                      : "bg-card text-foreground/80 ring-foreground/15 hover:ring-destructive/40",
                  )}
                >
                  {o.label}
                  {o.price > 0 && (
                    <span className={cn("ml-1 tabular-nums", on ? "text-white/85" : "text-emerald-600")}>
                      +{o.price}₺
                    </span>
                  )}
                </button>
              );
            }),
          )}
        </div>
      )}
      <div className="flex items-center gap-1.5">
        <Input
          value={item.note ?? ""}
          onChange={(e) => updateItemNote(itemKey, e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") onDone();
          }}
          placeholder="Başka istek (ör. az tuzlu)"
          className="h-8 text-xs"
        />
        {item.note?.trim() && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={saving}
            onClick={saveNoteAsOption}
            title="Bu isteği listeye kaydet; bir dahakine tek dokunuşla seçilsin"
            className="h-8 shrink-0 gap-1 px-2 text-xs"
          >
            <BookmarkPlus className="h-3.5 w-3.5" />
            Kaydet
          </Button>
        )}
      </div>
    </div>
  );
}
