"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { PauseCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatPhone, phoneKey } from "@/lib/utils";
import { useOrderStore } from "@/store/orderStore";
import {
  dropParked,
  isFormSaving,
  parkCurrent,
  parkedOrders,
  recoverForms,
  restoreOnOpen,
  restoreParked,
  type ParkedOrder,
} from "@/store/parkedOrders";

const NEW_ORDER = "/orders/new";

const clock = (ms: number) =>
  new Date(ms).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });

function label({ draft }: ParkedOrder): string {
  const { address, phone } = draft.customer;
  const who = address?.trim() || (phone ? formatPhone(phoneKey(phone)) : "Müşterisi girilmedi");
  const count = draft.items.reduce((n, i) => n + i.quantity, 0);
  return `${who} · ${count > 0 ? `${count} ürün` : "ürün yok"}`;
}

// Yarım bırakılan siparişler: silinene ya da dönülene kadar her sayfada görünür.
export function ParkedOrdersBar() {
  const pathname = usePathname();
  const router = useRouter();
  // Kayıtlı bir sipariş düzenlenirken dönülemez; düzenleme kaybolmasın.
  const disabled = useOrderStore((s) => !!s.editingOrderId);
  const parked = parkedOrders.use();
  const [confirmId, setConfirmId] = useState<string | null>(null);

  useEffect(() => void recoverForms(), []);

  // Dışarıya açık sayfa: müşteri bilgisi burada görünmemeli.
  if (parked.length === 0 || pathname.startsWith("/gizlilik")) return null;

  const resume = (order: ParkedOrder) => {
    if (isFormSaving()) {
      toast.info("Formdaki siparişin kaydı bitmedi", { description: "Önce onu tamamlayın." });
    } else if (!parkCurrent()) {
      toast.error("Formdaki sipariş bekletilemedi, form olduğu gibi duruyor");
    } else if (pathname === NEW_ORDER) {
      restoreParked(order);
      toast.success("Bekleyen siparişe dönüldü");
    } else {
      restoreOnOpen(order.id);
      router.push(NEW_ORDER);
    }
  };

  // Çok bekleyen varsa kendi içinde kayar; telefonda ekranı kaplamasın.
  return (
    <div className="max-h-32 shrink-0 overflow-y-auto">
      {parked.map((p) => (
        <div
          key={p.id}
          data-arama="bekleyen"
          className="flex shrink-0 items-center gap-2 border-b border-amber-300 bg-amber-50 px-3 py-1.5 text-sm text-amber-950"
        >
          <PauseCircle className="h-4 w-4 shrink-0 text-amber-700" />
          <p className="min-w-0 flex-1 truncate">
            <span className="font-semibold">Bekleyen:</span> {label(p)}
            <span className="text-amber-800">
              {" "}· {clock(p.at)}
              {p.save && " · kaydı belirsiz"}
            </span>
          </p>
          <Button
            variant="ghost"
            size="sm"
            className="shrink-0"
            onClick={() => (confirmId === p.id ? dropParked(p.id) : setConfirmId(p.id))}
            onBlur={() => setConfirmId(null)}
          >
            {confirmId === p.id ? "Silinsin mi?" : "Sil"}
          </Button>
          <Button
            size="sm"
            className="shrink-0"
            disabled={disabled}
            title={disabled ? "Önce düzenlemeyi bitirin" : undefined}
            onClick={() => resume(p)}
          >
            Devam et
          </Button>
        </div>
      ))}
    </div>
  );
}
