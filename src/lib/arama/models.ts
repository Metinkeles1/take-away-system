import "server-only";
import mongoose, { Schema } from "mongoose";

// Modülün kendi koleksiyonları; panelin hiçbir koleksiyonuna alan eklenmez.
// autoCreate/autoIndex kapalı: özellik Ayarlar'dan ilk kez açılana kadar
// veritabanında hiçbir şey oluşmaz (bkz. service.ts → setEnabled).
const base = { versionKey: false, autoCreate: false, autoIndex: false } as const;

export interface CallSettingDoc {
  key: string;
  enabled: boolean;
  pairHash?: string;
  pairExpiresAt?: Date;
  pairTries?: number;
}
export interface CallDeviceDoc {
  id: string;
  name: string;
  tokenHash: string;
  lastSeenAt?: Date;
}
export interface CallDoc {
  id: string;
  phone: string;
  at: Date;
  deviceId: string;
  test: boolean;
  handledAt?: Date;
}

/** İndirilebilir Android uygulaması; signer ilk yüklemede sabitlenir (bkz. apk.ts). */
export interface AppFileDoc {
  key: string;
  signer: string;
  file?: Buffer;
  size?: number;
  uploadedAt?: Date;
}

const SettingSchema = new Schema<CallSettingDoc>(
  {
    key: { type: String, required: true, unique: true },
    enabled: { type: Boolean, default: false },
    pairHash: String,
    pairExpiresAt: Date,
    pairTries: Number,
  },
  { ...base, collection: "arama_ayar" },
);

const DeviceSchema = new Schema<CallDeviceDoc>(
  {
    id: { type: String, required: true, unique: true },
    name: { type: String, default: "" },
    tokenHash: { type: String, required: true, unique: true },
    lastSeenAt: Date,
  },
  { ...base, collection: "arama_cihaz" },
);

const CallSchema = new Schema<CallDoc>(
  {
    // Kimliği telefon üretir: aynı arama iki kez gönderilirse tek kayıt olur.
    id: { type: String, required: true, unique: true },
    phone: { type: String, required: true },
    at: { type: Date, required: true },
    deviceId: String,
    test: { type: Boolean, default: false },
    handledAt: Date,
  },
  { ...base, collection: "arama_kayit" },
);
// Arama kayıtları 30 gün sonra kendiliğinden silinir.
CallSchema.index({ at: 1 }, { expireAfterSeconds: 30 * 24 * 3600 });

const AppFileSchema = new Schema<AppFileDoc>(
  {
    key: { type: String, required: true, unique: true },
    signer: { type: String, required: true },
    file: Buffer,
    size: Number,
    uploadedAt: Date,
  },
  { ...base, collection: "arama_apk" },
);

const get = <T>(name: string, schema: Schema<T>) =>
  (mongoose.models[name] as mongoose.Model<T>) ?? mongoose.model<T>(name, schema);

export const CallSetting = get("AramaAyar", SettingSchema);
export const CallDevice = get("AramaCihaz", DeviceSchema);
export const Call = get("AramaKayit", CallSchema);
export const AppFile = get("AramaApk", AppFileSchema);
