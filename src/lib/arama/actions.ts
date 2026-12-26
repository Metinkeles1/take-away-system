"use server";

import {
  activeCalls,
  createPairCode,
  getCall,
  handleCall,
  readSettings,
  removeDevice,
  setEnabled,
} from "./service";
import type { ActiveCalls, AramaSettings, IncomingCall } from "./types";

// Ekranların çağırdığı işlemler; asıl iş service.ts'te.

/** queuedIds: bu cihazda sırada bekleyenler; süresi geçse de döner. */
export async function getActiveCalls(queuedIds: string[]): Promise<ActiveCalls> {
  const ids = Array.isArray(queuedIds) ? queuedIds.filter((id) => typeof id === "string") : [];
  return activeCalls(ids.slice(0, 20));
}

export async function getIncomingCall(id: string): Promise<IncomingCall | null> {
  return getCall(String(id));
}

export async function markCallHandled(id: string): Promise<void> {
  await handleCall(String(id));
}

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
