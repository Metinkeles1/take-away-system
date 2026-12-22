import { Undo2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { AdCommandStatus, AdCommandView } from "@/lib/ads/types";
import type { PendingCommand } from "./AdsPage";
import { commandText, num, timeTR, undoOf } from "./format";

const STATUS: Record<AdCommandStatus, { label: string; cls: string }> = {
  pending: { label: "Sırada", cls: "text-blue-600 dark:text-blue-400" },
  done: { label: "Uygulandı", cls: "text-emerald-600 dark:text-emerald-400" },
  failed: { label: "Yapılamadı", cls: "text-rose-600 dark:text-rose-400" },
  cancelled: { label: "Vazgeçildi", cls: "text-muted-foreground" },
  expired: { label: "Köprü gelmedi, düştü", cls: "text-muted-foreground" },
};

export function ChangeLog({
  commands,
  canManage,
  onUndo,
}: {
  commands: AdCommandView[];
  canManage: boolean;
  onUndo: (c: PendingCommand) => void;
}) {
  // Geri alma yalnız en son uygulanan değişiklikte; eskisini geri almak yenisini ezerdi.
  const lastDone = commands.find((c) => c.status === "done")?.id;
  return (
    <Card className="min-h-0 flex-1 gap-0 overflow-hidden p-0 shadow-xs">
      <div className="shrink-0 px-4 pt-3.5 pb-2.5">
        <h2 className="font-semibold">Yapılan değişiklikler</h2>
        <p className="text-xs text-muted-foreground">
          Panelden verilen her talimat burada kalır. Google Ads&apos;te elle yaptıklarınız görünmez.
        </p>
      </div>
      {commands.length === 0 && (
        <p className="border-t px-4 py-4 text-sm text-muted-foreground">Henüz değişiklik yok.</p>
      )}
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {commands.map((c) => {
          const s = STATUS[c.status];
          const undo = canManage && c.id === lastDone ? undoOf(c) : null;
          return (
            <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t px-4 py-2.5 text-sm">
              <div className="min-w-52 flex-1">
                <p className="font-medium">
                  {commandText(c)}
                  {c.action === "budget" && Number(c.before) > 0 && (
                    <span className="font-normal text-muted-foreground"> (önce ₺{num(Number(c.before))})</span>
                  )}
                </p>
                <p className="text-xs text-muted-foreground">
                  {timeTR(c.finishedAt ?? c.createdAt)} · {c.by === "rule" ? "otomatik kural" : "panelden"} ·{" "}
                  {c.campaignName}
                  {c.reason && ` · ${c.reason}`}
                </p>
                {c.error && <p className="text-xs text-rose-600 dark:text-rose-400">{c.error}</p>}
              </div>
              <span className={cn("text-xs font-medium", s.cls)}>{s.label}</span>
              {undo && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onUndo({ campaignId: c.campaignId, campaignName: c.campaignName, ...undo })}
                >
                  <Undo2 /> Geri al
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
