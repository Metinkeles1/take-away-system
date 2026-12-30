import { getJson, postJson } from "@/lib/postJson";
import type { ActiveCalls, IncomingCall } from "@/lib/arama/types";

// Kart istekleri. Server action'a çevirme: sayfa geçişini bekletir
// (bkz. src/app/api/arama/kart/route.ts). Hiçbiri hata fırlatmaz.
const URL = "/api/arama/kart";

/** queuedIds: bu cihazda sırada bekleyenler. null: okunamadı. */
export const getActiveCalls = (queuedIds: string[]) =>
  getJson<ActiveCalls>(`${URL}?sira=${encodeURIComponent(queuedIds.join(","))}`);

/** null: istek başarısız. call null: kayıt yok. */
export const getIncomingCall = (id: string) =>
  getJson<{ call: IncomingCall | null }>(`${URL}?id=${encodeURIComponent(id)}`);

export const markCallHandled = (id: string) => postJson(URL, { id });
