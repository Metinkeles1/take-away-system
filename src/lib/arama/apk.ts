import "server-only";
import { createHash } from "node:crypto";
import { connectDB } from "@/lib/mongodb";
import { AppFile } from "./models";
import type { AramaApp } from "./types";

// Android uygulamasının (APK) panelden dağıtımı: yükle, indir, kaldır.
//
// Panelde giriş ekranı olmadığından herkes dosya yükleyebilir. Yabancı bir
// uygulama dağıtılmasın diye ilk yüklenen APK'nın imzası sabitlenir; sonrakiler
// aynı anahtarla imzalı olmalıdır. İmzanın geçerliliğini Android kurulumda
// kendisi denetler: sertifikayı kopyalayan sahte dosya telefona kurulamaz.

const KEY = "ana";
const MAX_BYTES = 4 * 1024 * 1024; // sunucu eylemi sınırı (next.config.ts)

const V3 = 0xf05368c0;
const V31 = 0x1b93ad61;

/** Başında 4 bayt uzunluk olan parçayı okur; taşarsa hata verir. */
function chunk(buf: Buffer, at = 0): { data: Buffer; next: number } {
  const next = at + 4 + buf.readUInt32LE(at);
  if (next > buf.length) throw new Error("bozuk imza bloğu");
  return { data: buf.subarray(at + 4, next), next };
}

/** APK'yı imzalayan sertifikanın özeti; geçerli yapıda bir v3 imzası yoksa null. */
export function apkSigner(apk: Buffer): string | null {
  try {
    const end = apk.length - 22; // zip sonu kaydı (yorumsuz)
    if (apk.readUInt32LE(0) !== 0x04034b50 || apk.readUInt32LE(end) !== 0x06054b50) return null;
    const dir = apk.readUInt32LE(end + 16);
    if (apk.toString("latin1", dir - 16, dir) !== "APK Sig Block 42") return null;

    const pairsEnd = dir - 24;
    let at = dir - Number(apk.readBigUInt64LE(pairsEnd));
    let v3: Buffer | null = null;
    while (at < pairsEnd) {
      const next = at + 8 + Number(apk.readBigUInt64LE(at));
      if (next > pairsEnd || next < at + 12) return null;
      const id = apk.readUInt32LE(at + 8);
      // v3.1, yeni Android'lerde v3'ün önüne geçer; biz üretmiyoruz, kabul etme.
      if (id === V31 || (id === V3 && v3)) return null;
      if (id === V3) v3 = apk.subarray(at + 12, next);
      at = next;
    }
    if (!v3) return null;

    const signers = chunk(v3).data;
    const signer = chunk(signers);
    if (signer.next !== signers.length) return null; // tek imzacı olmalı
    const signed = chunk(signer.data).data;
    const certs = chunk(signed, chunk(signed).next).data;
    return createHash("sha256").update(chunk(certs).data).digest("hex");
  } catch {
    return null;
  }
}

export async function saveApk(file: Buffer): Promise<{ error?: string }> {
  if (file.length > MAX_BYTES) return { error: "Dosya 4 MB'tan büyük" };
  const signer = apkSigner(file);
  if (!signer) return { error: "Bu dosya imzalı bir Arama Yakalayıcı APK'sı değil" };

  await connectDB();
  await AppFile.createIndexes();
  try {
    await AppFile.updateOne(
      { key: KEY, signer },
      { $set: { file, size: file.length, uploadedAt: new Date() } },
      { upsert: true },
    );
  } catch (err) {
    // Kayıt var ama imzası farklı: tekil anahtar ikinci kaydı engeller.
    if ((err as { code?: number }).code !== 11000) throw err;
    return { error: "İmza önceki sürümle aynı değil, dosya kabul edilmedi" };
  }
  return {};
}

/** Dosyayı kaldırır; sabitlenen imza kalır. */
export async function removeApk(): Promise<void> {
  await connectDB();
  await AppFile.updateOne({ key: KEY }, { $unset: { file: 1, size: 1, uploadedAt: 1 } });
}

export async function apkInfo(): Promise<AramaApp | null> {
  await connectDB();
  const d = await AppFile.findOne({ key: KEY }).select("size uploadedAt").lean();
  return d?.size && d.uploadedAt ? { size: d.size, uploadedAt: d.uploadedAt.toISOString() } : null;
}

export async function readApk(): Promise<Buffer | null> {
  await connectDB();
  const d = await AppFile.findOne({ key: KEY }).select("file"); // lean değil: Buffer gelsin
  return d?.file ?? null;
}
