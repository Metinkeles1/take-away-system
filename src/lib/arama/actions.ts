"use server";

import {
  createPairCode,
  readSettings,
  removeDevice,
  setEnabled,
} from "./service";
import type { AramaSettings } from "./types";

// Ayarlar kartının çağırdığı işlemler; asıl iş service.ts'te. Arama kartları
// bunları değil /api/arama/kart ucunu kullanır.

export async function getAramaSettings(): Promise<AramaSettings> {
  return readSettings();
}

export async function setAramaEnabled(enabled: boolean): Promise<void> {
  await setEnabled(enabled === true);
}

export async function createAramaPairCode(): Promise<string | null> {
  return createPairCode();
}

export async function removeAramaDevice(id: string): Promise<void> {
  await removeDevice(String(id));
}
