import { cp, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} exited with status ${result.status}`);
}

const versionName = process.env.ANDROID_VERSION_NAME || "0.1.0";
const versionCode = Number(process.env.ANDROID_VERSION_CODE || "1");
if (!/^\d+\.\d+\.\d+$/.test(versionName)) throw new Error("ANDROID_VERSION_NAME must be a semantic version such as 0.1.0.");
if (!Number.isSafeInteger(versionCode) || versionCode < 1) throw new Error("ANDROID_VERSION_CODE must be a positive integer.");
if (!existsSync("dist/index.html")) throw new Error("Build the web application first with npm run build.");

await copyFile("android-shell/android-offline.html", "dist/android-offline.html");
if (!existsSync("android")) run("npx", ["cap", "add", "android"]);
run("npx", ["cap", "sync", "android"]);

const resourceRoot = resolve("android/app/src/main/res");
await cp("android-shell/res", resourceRoot, { recursive: true, force: true });

const gradlePath = resolve("android/app/build.gradle");
let gradle = await readFile(gradlePath, "utf8");
const codePattern = /versionCode\s+\d+/;
const namePattern = /versionName\s+["'][^"']+["']/;
if (!codePattern.test(gradle) || !namePattern.test(gradle)) throw new Error("Unexpected Capacitor Android Gradle version fields; refusing to patch blindly.");
gradle = gradle.replace(codePattern, `versionCode ${versionCode}`).replace(namePattern, `versionName "${versionName}"`);
await writeFile(gradlePath, gradle);

run(process.platform === "win32" ? "gradlew.bat" : "./gradlew", ["--no-daemon", "assembleDebug"], { cwd: resolve("android") });
const apk = resolve("android/app/build/outputs/apk/debug/app-debug.apk");
if (!existsSync(apk)) throw new Error("Gradle completed without producing the expected debug APK.");
await mkdir("artifacts", { recursive: true });
const output = resolve(`artifacts/Nomothea-Android-${versionName}.apk`);
await copyFile(apk, output);
console.log(`Installable internal-preview APK created: ${output}`);
