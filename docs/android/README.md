# Nomothea Android app

## Delivery model

Nomothea Android is a Capacitor 8.7.2 application shell around the existing Rullan-Borromeo authenticated portal. It is not a second backend or a second copy of the practice database.

The WebView opens the canonical HTTPS portal at:

`https://rullan-borromeo.vercel.app/portal.html`

This is intentional. The portal's browser code calls same-origin `/api/client-portal` endpoints and uses the secure `__Host-nomothea-portal` session cookie. Loading the portal from its real HTTPS origin preserves that same-origin request and cookie model. Packaging the web files under a local `https://localhost` origin and rewriting API calls would create a cross-origin authentication/CORS change, so this release does not do that.

Capacitor's `server.url` is restricted to the production host through `allowNavigation`. Cleartext traffic and mixed content are disabled; WebView debugging is disabled in the packaged app. The app does not contain Supabase service-role credentials, anon keys, or other backend secrets. All identity verification, authenticator verification, membership checks, record scopes and permissions remain server-side.

The local `dist` bundle contains an offline error page only. The live practice portal itself requires an internet connection.

## Android support and build

Capacitor 8.7.2 supports Android 7.0 / API 24 and later. The Android project is generated reproducibly during the build from the checked-in Capacitor config and shell resources.

Prerequisites: Node.js 24, JDK 21, Android SDK platform 36 and Android build-tools 36.0.0.

```sh
npm ci
npm run check
npm test
npm run build
npm install --no-save --package-lock=false @capacitor/core@8.7.2 @capacitor/cli@8.7.2 @capacitor/android@8.7.2
ANDROID_VERSION_NAME=0.1.0 ANDROID_VERSION_CODE=1 npm run android:build
```

The generated APK is written to `artifacts/Nomothea-Android-0.1.0.apk`.

## GitHub release

The Android workflow runs the repository's Node checks and tests, builds the web output, generates the Capacitor Android project, compiles the APK, verifies its APK signature and application ID, and uploads it as a workflow artifact.

Pushing a version branch named `android-release-vX.Y.Z` also publishes a GitHub **prerelease** tagged `android-vX.Y.Z` with the APK attached. The release is marked prerelease because the current CI build uses Android's generated debug signing key. This produces an installable APK for controlled internal evaluation, not a Play Store production-signed build.

## Current boundaries

- Requires internet access; the portal content and server APIs are hosted on the existing Vercel origin.
- Uses the existing web portal's authentication and authorization; it does not create new accounts or grant access.
- No camera, biometric, push-notification or background-sync plugin has been enabled in this first wrapper.
- The APK is debug-signed. A new GitHub runner generates a different debug key, so installing a later build over an earlier build will fail signature verification; uninstall the previous preview build first.
- Before broad internal distribution or Play Store publication, configure a persistent private release keystore as GitHub Actions secrets, build `assembleRelease`, and complete physical-device testing for sign-in, authenticator enrollment/challenge, session expiry, file upload/download, external links and Android back navigation.

Capacitor's Android requirements and platform setup are documented at https://capacitorjs.com/docs/android and https://capacitorjs.com/docs/getting-started/environment-setup.
