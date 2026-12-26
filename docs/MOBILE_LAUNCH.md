# Launching Crossweave on iOS and Android

Crossweave is packaged for iOS and Android with **Capacitor** (`capacitor.config.json`).
The entire app (`app/index.html` plus all 7 translations, 455,832 cross-references,
1,335 places, 3,147 KJV names, and the full-text search index) is bundled offline inside
the app binary. No server, no accounts, no analytics, and no network access required.

- **App Name:** Crossweave
- **Bundle ID / Application ID:** `com.crossweave.bible`
- **Web directory:** `app/` (synced into `android/` and `ios/` via `npx cap sync`)
- **Compressed install size:** ~15 MB (52 MB uncompressed JSON compresses ~3.5x inside APK/AAB/IPA)

---

## Day-to-day workflow

Whenever you change `app/index.html` or rebuild `app/data/`:

```bash
make verify        # data integrity + ASCII check
make check         # headless browser assertions across all views + mobile viewport
make mobile-sync   # copy app/ into android/ and ios/
```

To regenerate icons and light/dark splash screens from the interwoven-arcs emblem:

```bash
make mobile-assets
```

> **Note:** `android/app/src/main/assets/public/` and `ios/App/App/public/` are gitignored
> so the 52 MB of data is never duplicated in git. Always run `npx cap sync` before
> building native binaries (GitHub Actions does this automatically).

---

## Distribution 1: GitHub Releases APK (live immediately, $0)

Pushing a version tag (e.g. `git tag v1.2.0 && git push origin v1.2.0`) or running
**Actions -> Release -> Run workflow** automatically builds and attaches:

- `crossweave-vX.Y.Z-android.apk` — installable offline Android app (release-signed once
  your `ANDROID_KEYSTORE_*` secrets are added; debug-signed before then so Android users
  can still sideload right away)
- `crossweave-vX.Y.Z.zip` — offline desktop bundle (Windows/macOS/Linux)
- `playstore-aab-vX.Y.Z` (workflow artifact) — Google Play `.aab` bundle

> **Important:** Once you generate your Google Play upload keystore below and add the 4
> GitHub secrets, every GitHub Release APK will be signed with your permanent release key
> so users can upgrade seamlessly over previous versions without uninstalling.

---

## Distribution 2: Google Play Store

### 1. One-time prerequisites
- Register a [Google Play Console](https://play.google.com/console) developer account ($25 one-time fee).
- Generate an upload keystore **once** on Linux and back it up somewhere safe (losing it
  means you need a Google Play upload key reset):

```bash
# Install keytool if Java isn't installed yet:
sudo apt install openjdk-21-jre-headless

keytool -genkey -v \
  -keystore crossweave-upload.keystore \
  -alias crossweave \
  -keyalg RSA -keysize 2048 -validity 10000
```

> Never commit `*.keystore` or `key.properties` (both are listed in `.gitignore`).

### 2. Enable automatic signed builds in GitHub Actions
Add these 4 repository secrets under **Settings -> Secrets and variables -> Actions**:

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | `base64 -w 0 crossweave-upload.keystore` |
| `ANDROID_KEYSTORE_PASSWORD` | Your keystore password |
| `ANDROID_KEY_ALIAS` | `crossweave` |
| `ANDROID_KEY_PASSWORD` | Your key password |

Push a tag (e.g. `v1.2.0`) or trigger **Release** / **Mobile Builds** in GitHub Actions,
then download the signed `.aab` from the workflow artifacts.

### 3. Play Console listing & ready-to-upload graphics
All required Play Store graphics are already generated in `store-assets/google-play/`
(regenerate anytime with `node scripts/gen_store_assets.mjs`):

- **App icon (512x512):** `store-assets/google-play/icon-512.png`
- **Feature graphic (1024x500):** `store-assets/google-play/feature-graphic-1024x500.png`
- **Phone screenshots (1080x1920):** `store-assets/google-play/01-*.png` through `05-*.png`

In Play Console:
- **Package name:** `com.crossweave.bible`
- **Pricing:** Free, no ads, no in-app purchases
- **Data Safety:** Select **No, this app does not collect or share user data** (everything
  stays on-device in `localStorage`).
- **Privacy Policy URL:** `https://filthycasual-crypto.github.io/crossweave-bible/privacy.html`
- **Content Rating:** Complete the IARC questionnaire (Books & Reference -> Everyone).
- **Closed testing requirement:** Personal Play Console accounts created after Nov 2023
  require 12 opted-in testers for 14 continuous days before Production release.

---

## Distribution 3: Apple App Store (when ready later)

### 1. One-time prerequisites
- Enroll in the [Apple Developer Program](https://developer.apple.com/programs/) ($99/year).
- In **App Store Connect**, create an App ID (`com.crossweave.bible`) and a new App named
  **Crossweave** (or **Crossweave Bible** if the short name is taken globally on the App Store).

### 2. Building & uploading to TestFlight from Linux (no Mac required!)

GitHub Actions' `macos-15` runner in `.github/workflows/mobile.yml` compiles, signs, and
uploads your `.ipa` directly to TestFlight once you add your Apple signing secrets. You can
generate the signing certificate right on Linux with `openssl`:

1. **Generate a private key + CSR on Linux** (keep `ios_dist.key` safe, never commit it):
   ```bash
   openssl req -nodes -newkey rsa:2048 \
     -keyout ios_dist.key -out ios_dist.csr \
     -subj "/CN=Crossweave Distribution"
   ```
2. **Create an Apple Distribution Certificate** in Apple Developer Portal
   (**Certificates -> `+` -> Apple Distribution**), upload `ios_dist.csr`, and download
   `distribution.cer`.
3. **Convert to `.p12` on Linux** (choose a strong export password):
   ```bash
   openssl x509 -in distribution.cer -inform DER -out distribution.pem -outform PEM
   openssl pkcs12 -export -legacy -inkey ios_dist.key -in distribution.pem -out ios_dist.p12
   ```
4. **Create an App Store Provisioning Profile** in Apple Developer Portal
   (**Profiles -> `+` -> App Store Connect** -> select `com.crossweave.bible` and your
   Distribution certificate -> download `crossweave.mobileprovision`).
5. **Create an App Store Connect API Key** in App Store Connect
   (**Users and Access -> Integrations -> App Store Connect API -> `+`** -> Role:
   *App Manager* -> download `AuthKey_XXXXXXXX.p8` and copy the **Key ID** and **Issuer ID**).
6. **Add 7 secrets to GitHub** (**Settings -> Secrets and variables -> Actions**):

   | Secret | Value |
   |---|---|
   | `APPLE_CERT_P12_BASE64` | `base64 -w 0 ios_dist.p12` |
   | `APPLE_CERT_PASSWORD` | The `.p12` export password you chose |
   | `APPLE_PROVISION_PROFILE_BASE64` | `base64 -w 0 crossweave.mobileprovision` |
   | `APPLE_TEAM_ID` | Your 10-character Apple Team ID (Membership details) |
   | `ASC_API_KEY_P8_BASE64` | `base64 -w 0 AuthKey_XXXXXXXX.p8` |
   | `ASC_API_KEY_ID` | The Key ID from App Store Connect |
   | `ASC_API_ISSUER_ID` | The Issuer ID from App Store Connect |

7. Run **Actions -> Mobile Builds (Android & iOS) -> Run workflow** (or push a tag like
   `v1.2.0`). Within ~10 minutes the signed build appears in **App Store Connect -> TestFlight**
   automatically (export compliance clears automatically via `ITSAppUsesNonExemptEncryption = false`).

### 3. App Store Connect listing & review tips
- **Category:** Reference (Primary), Books (Secondary)
- **App Privacy:** **Data Not Collected**
- **Attribution:** The app displays CC BY 4.0 attribution for openBible.info and
  STEPBible.org TIPNR on the Home screen and Atlas legend, and all 7 scripture translations
  are public domain (documented in `ATTRIBUTION.md`). Mention this briefly in the
  **App Review Notes** so Apple reviewers don't question scripture copyright.
- **Screenshots needed:** 6.9" iPhone (1320x2868 or 1290x2796) and 13" iPad if iPad support
  is kept enabled.

---

## Store listing copy (ready to paste)

**Subtitle (30 chars max):**
`Hyperlinked Bible & Atlas`

**Short description (80 chars max):**
`Offline Bible reader with 455,000+ cross-references, biblical atlas, and search.`

**Description:**
> Crossweave is a free, completely offline hyperlinked Bible reader.
>
> - **455,832 weighted cross-references:** Tap any verse to see the passages across Scripture
>   that connect to it, ranked by strength, with a reading trail that remembers your path.
> - **The Web:** See all 1,189 chapters and 133,679 chapter links in a single interactive
>   canon arc diagram.
> - **Biblical Atlas & Gazetteer:** 1,335 mapped places with modern site names, 13 approximate
>   kingdom extents, and 7 traced biblical journeys with pinch-to-zoom.
> - **Names & Lineage:** 3,147 named people, groups, and beings in the KJV with clickable
>   family trees and every verse reference.
> - **7 Public-Domain Translations:** Berean Standard Bible (BSB), King James Version (KJV),
>   ASV, Young's Literal Translation, Darby, Webster, and Bible in Basic English.
> - **Instant Offline Search:** Full-text word and exact-phrase search across every
>   translation, with zero internet connection, no accounts, and no ads.
