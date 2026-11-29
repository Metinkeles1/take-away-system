import { memo, useTransition, useState, type ElementType } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { type Order, type OrderStatus } from "@/types";
import { cn, formatCurrency, formatDate, phoneKey, toLocalPhone } from "@/lib/utils";
import { TrendyolAccountBadge } from "@/components/orders/TrendyolAccountBadge";
import { RelativeTime } from "@/components/RelativeTime";
import { CustomerOpenAccountsBadge } from "@/components/orders/CustomerOpenAccountsBadge";
import { ORDER_STATUS_CONFIG, ORDER_STATUS_ORDER } from "@/lib/orderStatus";
import { PAYMENT_LABEL } from "@/components/orders/OrderFiltersPanel";
import {
  Phone,
  MapPin,
  Timer,
  ChevronRight,
  Loader2,
  Store,
  Wallet,
  Bike,
  CreditCard,
  Clock,
  Banknote,
  Utensils,
  Smartphone,
  Landmark,
} from "lucide-react";

const PAYMENT_ICON: Record<Order["payment"]["method"], ElementType> = {
  cash: Banknote,
  card: CreditCard,
  meal_card: Utensils,
  online: Smartphone,
  iban: Landmark,
};

// Teslim süresi hedefi (Komuta performans ile aynı): altı yeşil, üstü kırmızı.
const DELIVERY_TARGET_MIN = 35;

const SOURCE_BADGE: Record<
  NonNullable<Order["source"]>,
  { label: string; className: string } | null
> = {
  manual: null,
  trendyol: {
    label: "Trendyol",
    className: "bg-orange-100 text-orange-800 border-orange-200",
  },
  getir: {
    label: "Getir",
    className: "bg-purple-100 text-purple-700 border-purple-200",
  },
  yemeksepeti: {
    label: "Yemeksepeti",
    className: "bg-red-100 text-red-700 border-red-200",
  },
  migros: {
    label: "Migros",
    className: "bg-amber-100 text-amber-800 border-amber-200",
  },
};

// Trendyol arşiv siparişi (getTrendyolOrdersForList) — salt okunur.
export const TRENDYOL_ARCHIVE_ID_PREFIX = "tyarch-";
// Yemeksepeti siparişi (getYemeksepetiOrdersForList) — salt okunur, detay sayfası yok.
export const YEMEKSEPETI_ARCHIVE_ID_PREFIX = "ysarch-";
// Migros Yemek siparişi (getMigrosOrdersForList) — salt okunur, detay sayfası yok.
export const MIGROS_ARCHIVE_ID_PREFIX = "mgarch-";

interface OrderListCardProps {
  order: Order;
  onStatusChange: (id: string, status: OrderStatus) => void;
  /** Trendyol arşiv siparişinde "Detay" → Trendyol detay paneli (orderNumber). */
  onOpenTrendyol?: (orderNumber: string) => void;
  /** Yemeksepeti arşiv siparişinde "Detay" → kesinti/hakediş paneli (orderId). */
  onOpenYemeksepeti?: (orderId: string) => void;
}

function OrderListCardImpl({
  order,
  onStatusChange,
  onOpenTrendyol,
  onOpenYemeksepeti,
}: OrderListCardProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [navigating, setNavigating] = useState(false);

  const config = ORDER_STATUS_CONFIG[order.status];
  const Icon = config.icon;
  const isNavigating = isPending && navigating;
  const sourceBadge = order.source ? SOURCE_BADGE[order.source] : null;
  const isTrendyol = order.source === "trendyol";
  const isYs = order.source === "yemeksepeti";
  const isMg = order.source === "migros";
  // Köşe şeritli pazaryeri kartı (Trendyol turuncu, Yemeksepeti kırmızı).
  const isMarket = isTrendyol || isYs || isMg;
  // Arşivden gelen pazaryeri siparişi: durum platformda yönetilir → menü yok.
  const isYsArchived =
    order.id.startsWith(YEMEKSEPETI_ARCHIVE_ID_PREFIX) || order.id.startsWith(MIGROS_ARCHIVE_ID_PREFIX);
  const isArchived = order.id.startsWith(TRENDYOL_ARCHIVE_ID_PREFIX) || isYsArchived;
  const isActive =
    order.status === "pending" ||
    order.status === "preparing" ||
    order.status === "on-the-way";
  const PayIcon = PAYMENT_ICON[order.payment.method];
  // İsimsiz müşteride ad alanına numara yazılmış olabiliyor; aynı numarayı iki
  // kez göstermemek için o durumda yalnızca (aranabilir) telefon gösterilir.
  const phone = order.customer.phone;
  const nameIsPhone =
    !!phone &&
    phoneKey(order.customer.name).length === 10 &&
    phoneKey(order.customer.name) === phoneKey(phone);

  return (
    <Card
      className={cn(
        "py-0 transition-all hover:shadow-md hover:border-foreground/20 overflow-hidden relative",
        isTrendyol &&
          "bg-linear-to-r from-orange-50/70 via-white to-white border-orange-200/80",
        isYs && "bg-linear-to-r from-red-50/70 via-white to-white border-red-200/80",
        isMg && "bg-linear-to-r from-amber-50/70 via-white to-white border-amber-200/80",
      )}
    >
      {/* Sol kenar şeridi — Trendyol için kalın yeşil, diğerleri için status rengi */}
      <div
        className={cn(
          "absolute left-0 top-0 bottom-0",
          isTrendyol ? "w-1.5 bg-orange-600" : isYs ? "w-1.5 bg-red-600" : isMg ? "w-1.5 bg-amber-500" : "w-1",
          !isMarket && config.accent,
        )}
      />

      {/* Sağ üst köşe: Trendyol "T" rozeti */}
      {isTrendyol && (
        <div
          className="absolute top-0 right-0 z-10 flex items-center gap-1.5 rounded-bl-xl bg-orange-600 px-2.5 py-1 text-white shadow-sm"
          title="Trendyol GO siparişi"
        >
          <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-white text-[10px] font-black text-orange-700">
            T
          </span>
          <span className="text-[10px] font-bold uppercase tracking-wider">
            Trendyol
          </span>
        </div>
      )}
      {isYs && (
        <div
          className="absolute top-0 right-0 z-10 flex items-center gap-1.5 rounded-bl-xl bg-red-600 px-2.5 py-1 text-white shadow-sm"
          title="Yemeksepeti siparişi"
        >
          <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-white text-[10px] font-black text-red-700">
            Y
          </span>
          <span className="text-[10px] font-bold uppercase tracking-wider">Yemeksepeti</span>
        </div>
      )}
      {isMg && (
        <div
          className="absolute top-0 right-0 z-10 flex items-center gap-1.5 rounded-bl-xl bg-amber-500 px-2.5 py-1 text-white shadow-sm"
          title="Migros Yemek siparişi"
        >
          <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-white text-[10px] font-black text-amber-700">
            M
          </span>
          <span className="text-[10px] font-bold uppercase tracking-wider">Migros</span>
        </div>
      )}

      <CardContent className="flex flex-col md:flex-row md:items-stretch gap-3 md:gap-4 p-4 pl-5">
        {/* Sol: sipariş + müşteri. Üst satırda yalnız kimlik + uyarılar (renkli);
            ödeme/süre/kurye/saat alttaki tek gri bilgi satırında. */}
        <div className="flex-1 min-w-0">
          {/* Mobilde köşe şeridi (TRENDYOL / YEMEKSEPETİ) bu satırın üstüne biniyordu:
              şerit genişliği kadar sağ boşluk; md+ şerit sağ sütunun üstünde kalır. */}
          <div
            className={cn(
              "flex items-center gap-2 flex-wrap",
              isTrendyol && "pr-26 md:pr-0",
              isYs && "pr-32 md:pr-0",
              isMg && "pr-24 md:pr-0",
            )}
          >
            <span className="font-bold text-lg leading-none tabular-nums">
              #{isYs || isMg ? (order.orderCode ?? order.orderNumber) : order.orderNumber}
            </span>
            <span
              className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${config.color}`}
            >
              <Icon className="h-3 w-3" />
              {config.label}
            </span>
            {/* Trendyol işletmesi (2+ hesap varken). */}
            <TrendyolAccountBadge account={order.trendyolAccount} />
            {/* Trendyol köşe şeridiyle zaten belli; diğer pazaryerleri rozetle. */}
            {sourceBadge && !isMarket && (
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${sourceBadge.className}`}
              >
                <Store className="h-3 w-3" />
                {sourceBadge.label}
              </span>
            )}
            {order.paymentStatus === "open" && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                <Wallet className="h-3 w-3" />
                Açık Hesap
              </span>
            )}
            {order.customerOpenAccounts && (
              <CustomerOpenAccountsBadge
                accounts={order.customerOpenAccounts}
              />
            )}
          </div>

          <div className="mt-2 flex items-center gap-2 flex-wrap">
            {!nameIsPhone && <p className="font-medium">{order.customer.name}</p>}
            {phone && (
              <a
                href={`tel:${toLocalPhone(phone)}`}
                onClick={(e) => e.stopPropagation()}
                className={cn(
                  "inline-flex items-center gap-1 text-blue-600 hover:text-blue-700 hover:underline",
                  nameIsPhone ? "font-medium" : "text-xs",
                )}
              >
                <Phone className="h-3 w-3" />
                {phone}
              </a>
            )}
          </div>
          {/* Uzun adres tek satırda "…" ile kesilir; üzerine gelince tamamı görünür. */}
          <p
            title={order.customer.address}
            className="text-sm text-muted-foreground flex items-center gap-1 mt-0.5 min-w-0"
          >
            <MapPin className="h-3 w-3 shrink-0" />
            <span className="truncate">{order.customer.address}</span>
          </p>

          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <PayIcon className="h-3.5 w-3.5" />
              {order.payment.split && order.payment.split.length > 1
                ? order.payment.split
                    .map((p) => `${PAYMENT_LABEL[p.method]} ${formatCurrency(p.amount)}`)
                    .join(" + ")
                : PAYMENT_LABEL[order.payment.method]}
              {!order.payment.split?.length && order.payment.method === "meal_card" && order.payment.mealCardBrand && (
                <span className="capitalize">· {order.payment.mealCardBrand}</span>
              )}
              {/* Trendyol: para kapıda mı alındı, online mı ödendi — tek bakışta. */}
              {isMarket && (
                <span
                  className={cn(
                    "rounded px-1.5 py-0.5 text-[10px] font-bold",
                    (order.payment.prepaid ?? order.payment.method === "online")
                      ? "bg-emerald-100 text-emerald-700"
                      : "bg-amber-100 text-amber-800",
                  )}
                >
                  {(order.payment.prepaid ?? order.payment.method === "online") ? "Online" : "Kapıda"}
                </span>
              )}
            </span>
            {order.status === "delivered" && order.deliveryDurationMin != null && (
              <span
                title="Sipariş alındığından teslime kadar geçen süre"
                className={cn(
                  "inline-flex items-center gap-1 font-semibold",
                  order.deliveryDurationMin <= DELIVERY_TARGET_MIN
                    ? "text-emerald-600"
                    : "text-rose-600",
                )}
              >
                <Clock className="h-3.5 w-3.5" />
                {Math.round(order.deliveryDurationMin)} dk teslim
              </span>
            )}
            {order.courier && (
              <span className="inline-flex items-center gap-1">
                <Bike className="h-3.5 w-3.5" />
                {order.courier}
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <Timer className="h-3.5 w-3.5" />
              {formatDate(order.createdAt)}
              {isActive && (
                <span className="font-medium text-foreground">
                  · <RelativeTime date={order.createdAt} />
                </span>
              )}
            </span>
          </div>
        </div>

        {/* Orta: ürünler — md+ */}
        <div className="hidden md:flex md:w-44 xl:w-56 shrink-0 flex-col border-l pl-4">
          <p className="text-xs font-medium text-muted-foreground mb-2 uppercase tracking-wide">
            {order.items.length} kalem ·{" "}
            {order.items.reduce((s, i) => s + i.quantity, 0)} adet
          </p>
          <div className="space-y-1 overflow-hidden">
            {order.items.slice(0, 4).map((item, idx) => (
              <div
                key={`${order.id}-item-${idx}`}
                className="flex items-center gap-2 text-sm"
              >
                <span className="inline-flex items-center justify-center min-w-6 h-5 rounded-md bg-muted text-[11px] font-bold px-1">
                  {item.quantity}x
                </span>
                <span className="min-w-0 truncate">{item.product.name}</span>
              </div>
            ))}
            {order.items.length > 4 && (
              <p className="text-xs text-muted-foreground pl-7">
                +{order.items.length - 4} ürün daha
              </p>
            )}
          </div>
        </div>

        {/* Mobilde ürün özeti */}
        <div className="md:hidden flex flex-wrap gap-1">
          {order.items.slice(0, 3).map((item, idx) => (
            <Badge
              key={`${order.id}-mitem-${idx}`}
              variant="secondary"
              className="text-xs"
            >
              {item.quantity}x {item.product.name}
            </Badge>
          ))}
          {order.items.length > 3 && (
            <Badge variant="outline" className="text-xs">
              +{order.items.length - 3}
            </Badge>
          )}
        </div>

        {/* Sağ: tutar + aksiyon */}
        <div
          className={cn(
            "flex md:flex-col items-end justify-between md:justify-center gap-2 md:gap-2 md:border-l md:pl-4 md:min-w-45",
            // Köşe şeridi tutarın üstüne binmesin.
            isMarket && "md:pt-5",
          )}
        >
          <div className="flex flex-col md:items-end">
            <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
              Toplam
            </span>
            <span className="text-xl font-bold leading-tight">
              {formatCurrency(order.total)}
            </span>
          </div>
          <div className="flex flex-col gap-2 md:w-full">
            {!isArchived && (
              <Select
                value={order.status}
                onValueChange={(val) =>
                  onStatusChange(order.id, val as OrderStatus)
                }
              >
                <SelectTrigger className="h-8 w-36 md:w-full text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ORDER_STATUS_ORDER.map((s) => {
                    const c = ORDER_STATUS_CONFIG[s];
                    const SIcon = c.icon;
                    return (
                      <SelectItem key={s} value={s}>
                        <span className="flex items-center gap-2">
                          <SIcon className="h-3 w-3" />
                          {c.label}
                        </span>
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            )}
            {(!isYsArchived || (isYs && onOpenYemeksepeti)) && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs md:w-full"
              disabled={isNavigating}
              onClick={() => {
                if (isYsArchived) {
                  onOpenYemeksepeti?.(order.id.slice(YEMEKSEPETI_ARCHIVE_ID_PREFIX.length));
                  return;
                }
                if (isArchived) {
                  onOpenTrendyol?.(
                    order.id.slice(TRENDYOL_ARCHIVE_ID_PREFIX.length),
                  );
                  return;
                }
                setNavigating(true);
                startTransition(() => {
                  router.push(`/orders/${order.id}`);
                });
              }}
            >
              {isNavigating ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <>
                  Detay
                  <ChevronRight className="ml-1 h-3 w-3" />
                </>
              )}
            </Button>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

// memo: tek bir siparişin durumu değişince optimistic update sadece o siparişin
// objesini yeniler; diğer kartların order referansı sabit kaldığı için render
// edilmezler. onStatusChange'in stabil (useCallback) olması bunun ön koşulu.
export const OrderListCard = memo(OrderListCardImpl);
