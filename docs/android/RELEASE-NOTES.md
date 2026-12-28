## Nomothea Android v0.1.0 — internal preview

This prerelease contains the first Capacitor Android shell for the Rullan-Borromeo Law private portal.

- Opens the existing HTTPS portal at https://rullan-borromeo.vercel.app/portal.html.
- Preserves the existing portal authentication, authenticator verification, membership and record-permission checks.
- Restricts remote navigation to the canonical Rullan-Borromeo Vercel host.
- Includes a local offline connection message.
- Requires Android 8.0 (API 26) or later and an internet connection.

### Installation

Download `Nomothea-Android-0.1.0.apk` from the Assets section and install it on an authorized Android device. Android may ask you to allow installation from the browser or file manager used to open the APK.

### Signing and update warning

This is an installable **debug-signed internal preview**, not a production-signed APK or Play Store release. Each GitHub Actions runner creates its own debug signing key. To install a future preview build, uninstall the earlier preview first. Do not distribute this build publicly or treat it as a stable update channel.
