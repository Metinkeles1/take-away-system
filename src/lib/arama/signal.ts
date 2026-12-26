import "server-only";
import Pusher from "pusher";
import { ARAMA_CHANNEL, ARAMA_EVENT } from "./types";

// "Yeni arama var, listeyi yenile" işareti. Kanal herkese açık olduğundan
// numara ya da isim GÖNDERİLMEZ; ekran veriyi kendisi okur.
let pusher: Pusher | null | undefined;

function client(): Pusher | null {
  if (pusher !== undefined) return pusher;
  const { PUSHER_APP_ID, PUSHER_KEY, PUSHER_SECRET, PUSHER_CLUSTER } = process.env;
  pusher =
    PUSHER_APP_ID && PUSHER_KEY && PUSHER_SECRET && PUSHER_CLUSTER
      ? new Pusher({
          appId: PUSHER_APP_ID,
          key: PUSHER_KEY,
          secret: PUSHER_SECRET,
          cluster: PUSHER_CLUSTER,
          useTLS: true,
          timeout: 4000,
        })
      : null;
  return pusher;
}

export async function signalChanged(): Promise<void> {
  try {
    await client()?.trigger(ARAMA_CHANNEL, ARAMA_EVENT, { at: Date.now() });
  } catch (err) {
    console.warn("[arama] anlık işaret gönderilemedi:", err);
  }
}
