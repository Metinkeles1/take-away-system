// APK derler: Gradle ve Android Studio gerekmez, yalnız JDK 17+ ve Android SDK
// (build-tools + platforms) ister.
//   JAVA_HOME ve ANDROID_HOME tanımlıyken:  node derle.mjs
// Çıktı: build/arama-yakalayici.apk ve (panelin içindeyse) public/arama-yakalayici.apk;
// Ayarlar'daki "Uygulamayı indir" düğmesi ikincisini verir.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const VERSION_CODE = 1;
const VERSION_NAME = "1.0";

const root = dirname(fileURLToPath(import.meta.url));
const { JAVA_HOME, ANDROID_HOME } = process.env;
if (!JAVA_HOME || !ANDROID_HOME) throw new Error("JAVA_HOME ve ANDROID_HOME tanımlı olmalı");

const newest = (dir) =>
  join(dir, readdirSync(dir).sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1));
const tools = newest(join(ANDROID_HOME, "build-tools"));
const androidJar = join(newest(join(ANDROID_HOME, "platforms")), "android.jar");
const exe = process.platform === "win32" ? ".exe" : "";
const java = join(JAVA_HOME, "bin", "java" + exe);
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: "inherit" });
const files = (dir, ext) =>
  readdirSync(dir, { recursive: true }).filter((f) => f.endsWith(ext)).map((f) => join(dir, f));

const out = join(root, "build");
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "classes"), { recursive: true });

run(join(tools, "aapt2" + exe), ["compile", "--dir", "res", "-o", "build/res.zip"]);
run(join(tools, "aapt2" + exe), [
  "link", "-o", "build/base.apk", "-I", androidJar, "--manifest", "AndroidManifest.xml",
  "--java", "build/gen", "--min-sdk-version", "29", "--target-sdk-version", "34",
  "--version-code", String(VERSION_CODE), "--version-name", VERSION_NAME, "build/res.zip",
]);
run(join(JAVA_HOME, "bin", "javac" + exe), [
  "-encoding", "UTF-8", "--release", "11", "-Xlint:-options", "-classpath", androidJar,
  "-d", "build/classes", ...files(join(root, "src"), ".java"), ...files(join(out, "gen"), ".java"),
]);
run(java, [
  "-cp", join(tools, "lib", "d8.jar"), "com.android.tools.r8.D8", "--release", "--min-api", "29",
  "--lib", androidJar, "--output", "build", ...files(join(out, "classes"), ".class"),
]);
run(join(JAVA_HOME, "bin", "jar" + exe), ["uf", "build/base.apk", "-C", "build", "classes.dex"]);
run(join(tools, "zipalign" + exe), ["-f", "4", "build/base.apk", "build/aligned.apk"]);

// İmza anahtarı ilk derlemede üretilir; sonraki sürümler aynı anahtarla imzalanır.
const keystore = join(root, "imza.keystore");
const secretFile = join(root, "imza.json");
if (!existsSync(keystore)) {
  const password = randomBytes(24).toString("base64url");
  writeFileSync(secretFile, JSON.stringify({ password }));
  run(join(JAVA_HOME, "bin", "keytool" + exe), [
    "-genkeypair", "-keystore", keystore, "-storepass", password, "-alias", "arama",
    "-keyalg", "RSA", "-keysize", "3072", "-validity", "10000", "-dname", "CN=Arama Yakalayici",
  ]);
}
const { password } = JSON.parse(readFileSync(secretFile, "utf8"));
run(java, [
  "-jar", join(tools, "lib", "apksigner.jar"), "sign", "--ks", keystore, "--ks-key-alias", "arama",
  "--ks-pass", `pass:${password}`, "--out", "build/arama-yakalayici.apk", "build/aligned.apk",
]);
run(java, ["-jar", join(tools, "lib", "apksigner.jar"), "verify", "--verbose", "build/arama-yakalayici.apk"]);
console.log("Hazır: build/arama-yakalayici.apk");
const publicDir = join(root, "..", "..", "public");
if (existsSync(publicDir)) {
  copyFileSync(join(out, "arama-yakalayici.apk"), join(publicDir, "arama-yakalayici.apk"));
  console.log("Ayarlar'dan indirilecek kopya: public/arama-yakalayici.apk");
}
