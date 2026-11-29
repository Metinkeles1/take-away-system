import "server-only";

// Migros Yemek şifrelemesi: Rijndael/AES, ECB, PKCS7, blok 128, anahtar 256 bit.
// Anahtar = entegratör secret key'inin UTF-8 baytları (32 karakter → 32 bayt).
// Çıktı base64. Migros'un verdiği .NET ve Node örnekleriyle birebir aynı.
// Node'un otomatik dolgusu PKCS7 olduğu için ek paket gerekmez.

import { createCipheriv, createDecipheriv } from "crypto";

function keyBytes(secretKey: string): Buffer {
  const key = Buffer.from(secretKey, "utf8");
  if (key.length !== 32) throw new Error("Migros secret key 32 bayt olmalı");
  return key;
}

export function migrosEncrypt(plain: string, secretKey: string): string {
  const cipher = createCipheriv("aes-256-ecb", keyBytes(secretKey), null);
  return Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]).toString("base64");
}

export function migrosDecrypt(encrypted: string, secretKey: string): string {
  const decipher = createDecipheriv("aes-256-ecb", keyBytes(secretKey), null);
  return Buffer.concat([decipher.update(encrypted, "base64"), decipher.final()]).toString("utf8");
}
