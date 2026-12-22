import { ChevronDown, CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { Advice, AdviceTone } from "@/lib/ads/types";

const TONES: Record<AdviceTone, { icon: React.ElementType; label: string; cls: string }> = {
  bad: { icon: CircleAlert, label: "Acil", cls: "text-rose-600 dark:text-rose-400" },
  warn: { icon: TriangleAlert, label: "Dikkat", cls: "text-amber-600 dark:text-amber-400" },
  good: { icon: CircleCheck, label: "Fırsat", cls: "text-emerald-600 dark:text-emerald-400" },
  info: { icon: Info, label: "Öneri", cls: "text-blue-600 dark:text-blue-400" },
};

export function AdviceList({
  advice,
  onCommand,
  onSettings,
}: {
  advice: Advice[];
  onCommand: (c: NonNullable<Advice["command"]>) => void;
  onSettings: () => void;
}) {
  return (
    <Card className="min-h-0 gap-0 overflow-hidden p-0 shadow-xs">
      <h2 className="shrink-0 px-4 pt-3.5 pb-2.5 font-semibold">Şimdi ne yapmalıyım?</h2>
      {advice.length === 0 && (
        <p className="flex items-center gap-2 border-t px-4 py-4 text-sm">
          <CircleCheck className="size-4 text-emerald-600" /> Her şey yolunda, yapmanız gereken bir şey yok.
        </p>
      )}
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {advice.map((a, i) => {
          const t = TONES[a.tone];
          return (
            <li key={a.id} className="border-t px-4 py-2.5">
              <details className="group" open={i === 0 || a.tone === "bad"}>
                <summary className="flex cursor-pointer list-none items-start gap-2.5 text-sm font-medium [&::-webkit-details-marker]:hidden">
                  <t.icon className={cn("mt-0.5 size-4 shrink-0", t.cls)} aria-label={t.label} />
                  <span className="flex-1">{a.title}</span>
                  <ChevronDown className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
                </summary>
                <p className="mt-1 pl-6.5 text-sm text-muted-foreground">{a.detail}</p>
              </details>
              {(a.command || a.openSettings) && (
                <div className="mt-2 flex gap-2 pl-6.5">
                  {a.command && (
                    <Button size="sm" onClick={() => onCommand(a.command!)}>
                      {a.command.label}
                    </Button>
                  )}
                  {a.openSettings && (
                    <Button size="sm" variant="outline" onClick={onSettings}>
                      Sınırı ayarla
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
