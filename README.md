# Melofino

A native shell around <https://melofino.com/>, built with Tauri v2. One push builds the platforms you
picked in the builder — Windows, macOS, Linux, Android and iOS are all available.

## What each platform produces

| Platform | Installable | Ready to publish |
| --- | --- | --- |
| Windows | `.msi` / `.exe` installer | portable `.exe` |
| macOS | `.dmg` | `.app` bundle (universal) |
| Linux | `.deb`, `.AppImage`, `.rpm` | same files |
| Android | `.apk` (sideload) | `.aab` (Google Play) |
| iOS | simulator `.app` | signed `.ipa` (App Store Connect) |

Every file is uploaded as a workflow artifact: **Actions -> the run -> Artifacts**.

## What is in here

| Path | Purpose |
| --- | --- |
| `src-tauri/tauri.conf.json` | Window, bundle, icon and splash settings |
| `src-tauri/scripts/mediasession-init.js` | Injected into the WebView, mirrors `navigator.mediaSession` to native |
| `plugins/tauri-plugin-mediasession` | Android bridge: MediaSessionCompat + MediaStyle notification |
| `.github/workflows/build.yml` | Builds every platform on push to `main` |

## Change the icon, splash and colors

The icon, splash image, accent color and background color come from the builder fields and are
applied at build time — every push regenerates them, so you never edit them by hand:

| File | What it does |
| --- | --- |
| `scripts/make-icons.mjs` | Downloads your icon and runs `tauri icon` for every platform size |
| `scripts/make-splash.mjs` | Embeds your splash image into the launch screen |
| `src-tauri/scripts/splash-init.js` | The launch screen: background color, splash image, app name |

1. Change the icon, splash or colors in the builder and push again.
2. `tauri icon` writes the mobile launcher icons straight into the generated Android and iOS
   projects, so it has to run after `tauri android init` / `tauri ios init` — the workflow does
   that for you. Locally, run `node scripts/make-icons.mjs` after the init step.
3. Your icon must be a square PNG of at least 1024x1024 — anything smaller is ignored and the
   app falls back to a placeholder drawn from your accent color.
4. The launch screen fills the window on `#0b0f16` until your site has loaded.

## Rich Android media notification

`mediasession-init.js` wraps `navigator.mediaSession` so that whatever your player sets —

```js
navigator.mediaSession.metadata = new MediaMetadata({
  title: "Track",
  artist: "Artist",
  album: "Album",
  artwork: [{ src: "https://…/cover.jpg", sizes: "512x512", type: "image/jpeg" }]
});
navigator.mediaSession.setActionHandler("play", () => audio.play());
```

— is forwarded to `tauri-plugin-mediasession`, which renders a MediaStyle notification tinted
`#d4af35` with album art and transport controls. No changes to your website are required.

## Android signing (KEYSTORE_BASE64)

The Android job signs release APKs with a keystore you store as repository secrets.

1. Create a keystore once:

   ```bash
   keytool -genkey -v -keystore android-release.keystore -alias upload \
     -keyalg RSA -keysize 2048 -validity 10000
   ```

2. Encode it:

   ```bash
   base64 -w 0 android-release.keystore > keystore.b64
   ```

   On macOS use `base64 -i android-release.keystore -o keystore.b64`.

3. In this repository: **Settings -> Secrets and variables -> Actions -> New repository secret**

   | Secret | Value |
   | --- | --- |
   | `KEYSTORE_BASE64` | contents of `keystore.b64` |
   | `KEYSTORE_PASSWORD` | keystore password |
   | `KEY_ALIAS` | `upload` |
   | `KEY_PASSWORD` | key password |

4. Push to `main`. The workflow decodes the keystore, patches the generated Gradle project and
   builds a signed APK/AAB.

Without these secrets the workflow creates a signing key on the first run and keeps reusing it
from the Actions cache, so later builds install over earlier ones. Add the secrets above before
publishing to Google Play, and keep the keystore safe — every update must use the same key.

## Installing the Android app

1. Open **Releases** and download `app-release.apk` (a release downloads as the APK itself; an
   Actions artifact downloads as a zip that Android cannot open).
2. Open the file on the phone. Android asks once to allow installing from this source — allow it.
3. If Play Protect shows **App blocked for your protection**, tap **More details -> Install anyway**.
   To stop the warning entirely: Play Store -> your profile -> **Play Protect** -> gear icon ->
   turn off **Scan apps with Play Protect**. That is a phone-side setting — no APK can switch it off
   from inside — and it only affects apps installed outside Google Play. If there is no "Install
   anyway" button, turn Wi-Fi and mobile data off, then open the APK again: without a connection to
   Google the check cannot complete and the install goes through.
4. If it says **App not installed**, delete the earlier copy of the app first: Android cannot
   replace an app signed with a different key.

## iOS

The iOS job compiles the app for the simulator without signing, which proves the project builds.
For a distributable `.ipa`, add `APPLE_CERTIFICATE_BASE64`, `APPLE_CERTIFICATE_PASSWORD`,
`APPLE_TEAM_ID` and `APPLE_PROVISIONING_PROFILE_BASE64` as repository secrets — the workflow then
imports them and uploads a signed `.ipa`.

## Local development

```bash
npm install
npm run dev        # desktop
npm run android    # needs Android SDK + NDK
npm run ios        # needs Xcode
```
