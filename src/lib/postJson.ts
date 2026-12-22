export interface PostResult {
  ok: boolean;
  error?: string;
  /** Sunucu isteği reddetti (4xx): aynısını tekrar göndermek sonucu değiştirmez. */
  rejected?: boolean;
}

// Zaman aşımlı JSON POST. Hata fırlatmaz: kopan/asılı kalan bağlantı da
// { ok: false } döner ki çağıran tek yerden yeniden deneyebilsin.
// Kritik yazımlar (sipariş, ödeme) server action yerine bununla gider: action
// kuyruğunda beklemez ve deploy sonrası açık kalan eski sayfada da çalışır.
export async function postJson<T extends PostResult>(
  url: string,
  body: unknown,
  timeoutMs = 15_000,
): Promise<T | PostResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const data = (await res.json().catch(() => null)) as T | null;
    if (res.ok && data?.ok) return data;
    return {
      ok: false,
      error: data?.error ?? "Sunucu yanıt vermedi",
      rejected: res.status >= 400 && res.status < 500,
    };
  } catch {
    return { ok: false, error: "İnternet bağlantısı kurulamadı" };
  } finally {
    clearTimeout(timer);
  }
}

// Zaman aşımlı GET; ağ/sunucu hatasında null döner.
export async function getJson<T>(url: string, timeoutMs = 15_000): Promise<T | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { cache: "no-store", signal: ctrl.signal });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
