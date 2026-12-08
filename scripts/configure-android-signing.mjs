// Injects a release signingConfig into the Gradle project that `tauri android init` generates.
// Runs in CI before `tauri android build`; safe to run repeatedly.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const gradlePath = "src-tauri/gen/android/app/build.gradle.kts";
if (!existsSync(gradlePath)) {
  console.log("Gradle project not generated yet — skipping signing patch.");
  process.exit(0);
}

let source = readFileSync(gradlePath, "utf8");
if (source.includes("releaseSigning")) {
  console.log("Signing config already present.");
  process.exit(0);
}

const signingConfigs = `
    signingConfigs {
        create("releaseSigning") {
            storeFile = file(System.getenv("KEYSTORE_PATH") ?: "android-release.keystore")
            storePassword = System.getenv("KEYSTORE_PASSWORD")
            keyAlias = System.getenv("KEY_ALIAS")
            keyPassword = System.getenv("KEY_PASSWORD")
        }
    }
`;

const releaseBlock = `
            signingConfig = signingConfigs.getByName("releaseSigning")
`;

if (!source.includes("buildTypes {")) {
  console.log("Unexpected Gradle layout — leaving signing unconfigured.");
  process.exit(0);
}

source = source.replace("buildTypes {", signingConfigs + "\n    buildTypes {");

// Tauri writes the release block as getByName("release") { ... }; a bare release { } is the fallback.
const namedRelease = /getByName\(\s*"release"\s*\)\s*\{/;
if (namedRelease.test(source)) {
  source = source.replace(namedRelease, (match) => match + releaseBlock);
} else {
  source = source.replace(/\brelease\s*\{/, (match) => match + releaseBlock);
}
writeFileSync(gradlePath, source);
console.log("Release signing configured.");
