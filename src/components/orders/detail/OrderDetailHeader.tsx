"use client";

import { Button } from "@/components/ui/button";
import {
  ArrowLeft,
  Printer,
  Pencil,
  Clock,
  ClipboardList,
  CheckCircle2,
  Bike,
  XCircle,
  Wallet,
  Receipt,
  ChefHat,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatDate } from "@/lib/utils";
import type { Order, OrderStatus } from "@/types";
import { memo, useEffect, useState } from "react";
import { getActiveStationNames, resendOrderToStations } from "@/actions/printStations";
import { toast } from "sonner";

const iconMap: Record<OrderStatus, React.ElementType> = {
  pending: Clock,
  preparing: ClipboardList,
  "on-the-way": Bike,
  delivered: CheckCircle2,
  cancelled: XCircle,
};

const statusConfig: Record<
  OrderStatus,
  { label: string; color: string }
> = {
  pending: {
    label: "Beklemede",
    color: "bg-yellow-100 text-yellow-800 border-yellow-300",
  },
  preparing: {
    label: "Hazırlanıyor",
    color: "bg-blue-100 text-blue-800 border-blue-300",
  },
  "on-the-way": {
    label: "Yolda",
    color: "bg-purple-100 text-purple-800 border-purple-300",
  },
  delivered: {
    label: "Teslim Edildi",
    color: "bg-green-100 text-green-800 border-green-300",
  },
  cancelled: {
    label: "İptal Edildi",
    color: "bg-red-100 text-red-800 border-red-300",
  },
};

interface Props {
  order: Order;
  onPrint: () => void;
  onToggleOpen: (open: boolean) => Promise<void>;
  showReceipt?: boolean;
  onToggleReceipt?: () => void;
}

const OrderDetailHeader = memo(function OrderDetailHeader({
  order,
  onPrint,
  onToggleOpen,
  showReceipt,
  onToggleReceipt,
}: Props) {
  const router = useRouter();
  const config = statusConfig[order.status];
  const Icon = iconMap[order.status];
  const [marking, setMarking] = useState(false);

  const isManual = !order.source || order.source === "manual";
  const canMarkOpen = isManual && order.paymentStatus !== "open";

  // Mutfak istasyonları (Ayarlar) açıksa: fişi istasyon yazıcısına yeniden gönder.
  const [stations, setStations] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  useEffect(() => {
    if (!isManual) return;
    let alive = true;
    void getActiveStationNames().then((n) => alive && setStations(n));
    return () => {
      alive = false;
    };
  }, [isManual]);

  const handleSendStations = async () => {
    setSending(true);
    let r: { ok: boolean; error?: string; already?: { at: string; printed: boolean } } =
      await resendOrderToStations(order.id).catch(() => ({ ok: false, error: undefined }));
    // Fiş daha önce gönderildiyse yanlışlıkla ikinci kez basılmasın (10.12 #6709).
    if (r.already) {
      const saat = new Date(r.already.at).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
      const name = stations.length === 1 ? stations[0] : "Mutfak";
      const msg = r.already.printed
        ? `${name} fişi bu sipariş için saat ${saat}'de zaten basıldı.\nTekrar basılsın mı?`
        : `${name} fişi saat ${saat}'de gönderildi ama henüz basılamadı (yeniden deneniyor).\nYine de yeni fiş gönderilsin mi?`;
      if (!window.confirm(msg)) {
        setSending(false);
        return;
      }
      r = await resendOrderToStations(order.id, true).catch(() => ({ ok: false, error: undefined }));
    }
    setSending(false);
    if (r.ok) toast.success(`${stations.join(" / ")} fişi gönderildi`);
    else toast.error(r.error ?? "Mutfak fişleri gönderilemedi");
  };

  const handleMarkOpen = async () => {
    setMarking(true);
    try {
      await onToggleOpen(true);
      toast.success("Açık hesaba alındı");
    } finally {
      setMarking(false);
    }
  };

  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 shrink-0">
      <Button variant="ghost" size="sm" onClick={() => router.back()} className="shrink-0">
        <ArrowLeft className="h-4 w-4 sm:mr-2" />
        <span className="hidden sm:inline">Geri</span>
      </Button>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="text-lg font-bold sm:text-xl">Sipariş #{order.orderNumber}</h1>
          <span
            className={`flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium sm:px-3 sm:py-1 sm:text-sm ${config.color}`}
          >
            <Icon className="h-3.5 w-3.5" />
            {config.label}
          </span>
        </div>
        <p className="text-sm text-muted-foreground mt-0.5">
          {formatDate(order.createdAt)}
        </p>
      </div>
      {/* Mobilde butonlar başlığın altında tam genişlik satır olarak dizilir */}
      <div className="flex w-full flex-wrap gap-2 sm:w-auto">
      {isManual && (
        <Button variant="outline" asChild className="flex-1 sm:flex-none">
          <Link href={`/orders/${order.id}/edit`}>
            <Pencil className="mr-2 h-4 w-4" />
            Düzenle
          </Link>
        </Button>
      )}
      {canMarkOpen && (
        <Button
          variant="outline"
          onClick={handleMarkOpen}
          disabled={marking}
          className="flex-1 sm:flex-none border-amber-300 text-amber-700 hover:bg-amber-50 hover:text-amber-800 hover:border-amber-400"
        >
          <Wallet className="mr-2 h-4 w-4" />
          {marking ? "İşleniyor..." : "Açık Hesaba Al"}
        </Button>
      )}
      {onToggleReceipt && (
        <Button
          variant="outline"
          onClick={onToggleReceipt}
          className="hidden lg:inline-flex"
        >
          <Receipt className="mr-2 h-4 w-4" />
          {showReceipt ? "Fişi Gizle" : "Fiş Önizle"}
        </Button>
      )}
      {stations.length > 0 && (
        <Button
          variant="outline"
          onClick={handleSendStations}
          disabled={sending}
          className="flex-1 sm:flex-none border-orange-300 text-orange-700 hover:bg-orange-50 hover:text-orange-800"
        >
          <ChefHat className="mr-2 h-4 w-4" />
          {sending ? "Gönderiliyor..." : `${stations.length === 1 ? stations[0] : "Mutfağa"} Gönder`}
        </Button>
      )}
      <Button variant="outline" onClick={onPrint} className="flex-1 sm:flex-none">
        <Printer className="mr-2 h-4 w-4" />
        Fişi Yazdır
      </Button>
      </div>
    </div>
  );
});

export default OrderDetailHeader;
