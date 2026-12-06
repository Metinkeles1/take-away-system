import type { CourierCashOrder } from "@/actions/courierCash";

// Kurye para dökümünde bir siparişin ödeme parçaları: nakit/kart kuryeden
// alınır, IBAN hesaba, yemek kartı slipe gelir. Hepsi aynı ekranda onaylanır.
export type PayKind = "cash" | "card" | "iban" | "mealCard";

export const PAY_LABEL: Record<PayKind, string> = {
  cash: "Nakit",
  card: "Kart",
  iban: "IBAN",
  mealCard: "Yemek kartı",
};

export function payParts(o: CourierCashOrder): { kind: PayKind; amount: number }[] {
  return (
    [
      ["cash", o.cash],
      ["card", o.card],
      ["iban", o.iban ?? 0],
      ["mealCard", o.mealCard ?? 0],
    ] as const
  )
    .filter(([, a]) => a > 0)
    .map(([kind, amount]) => ({ kind, amount }));
}

// Kuryeden fiziksel olarak alınmayan (hesaba gelen) pay var mı?
export const hasTransfer = (o: CourierCashOrder) => (o.iban ?? 0) + (o.mealCard ?? 0) > 0;

// "Nakit 300 ₺ + IBAN 500 ₺" ya da tek parçada yalnız "IBAN".
export function payText(o: CourierCashOrder, fmt: (n: number) => string): string {
  const parts = payParts(o);
  if (parts.length <= 1) return parts[0] ? PAY_LABEL[parts[0].kind] : "";
  return parts.map((p) => `${PAY_LABEL[p.kind]} ${fmt(p.amount)}`).join(" + ");
}
