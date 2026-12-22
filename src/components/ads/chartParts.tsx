// Reklam = turuncu, telefon siparişi / reklamsız = mavi, kısmen reklamlı = gri.
export const AD_COLOR = "#d97706";
export const ORDER_COLOR = "#3b82f6";
export const MIXED_COLOR = "#94a3b8";

const Dot = ({ color }: { color: string }) => (
  <span className="size-2.5 shrink-0 rounded-sm" style={{ backgroundColor: color }} aria-hidden />
);

export function Legend({ items }: { items: { color: string; label: string }[] }) {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
      {items.map((i) => (
        <span key={i.label} className="flex items-center gap-1.5">
          <Dot color={i.color} /> {i.label}
        </span>
      ))}
    </div>
  );
}

export function TooltipBox({
  title,
  rows,
}: {
  title: string;
  rows: { color?: string; label: string; value: string }[];
}) {
  return (
    <div className="grid gap-1 rounded-lg border bg-background px-2.5 py-1.5 text-xs shadow-xl">
      <p className="font-medium">{title}</p>
      {rows.map((r) => (
        <p key={r.label} className="flex items-center gap-1.5">
          {r.color && <Dot color={r.color} />} {r.label}: <b className="tabular-nums">{r.value}</b>
        </p>
      ))}
    </div>
  );
}
