import { Segmented } from "@/components/dashboard/komuta/KomutaUI";
import { ALL_DAYS } from "@/lib/ads/types";

const PERIODS = [
  { id: "7", label: "7 gün" },
  { id: "30", label: "30 gün" },
  { id: "90", label: "90 gün" },
  { id: String(ALL_DAYS), label: "Tümü" },
];

export function PeriodPicker({ days, onDays }: { days: number; onDays: (d: number) => void }) {
  return (
    <Segmented
      ariaLabel="Dönem"
      value={String(days)}
      onChange={(v) => onDays(Number(v))}
      options={PERIODS}
      className="shrink-0"
    />
  );
}
