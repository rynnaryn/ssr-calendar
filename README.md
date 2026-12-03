# Reel Lilies

Plan your reels: drag each one from the pond onto the day you want to post it.

- Works on phone and laptop. Sign in with the same email and password and you see the same reels everywhere.
- Works offline. Changes made with no signal are kept on the device and sync when you're back online.
- Install it: on iPhone, Safari → Share → Add to Home Screen; on Android, Chrome → ⋮ → Add to Home screen.

## How it's built (for whoever maintains it)

A static site with no build step: `index.html`, `styles.css`, `app.js`, `sw.js` (offline cache), `manifest.webmanifest`, `icons/`.
Hosted on GitHub Pages. Data lives in Google Firebase (free Spark plan):
- **Authentication:** Email/Password
- **Firestore:** each person's reels are stored at `users/{uid}/reels/{id}`, protected by `firestore.rules`
- `firebase-config.js` holds the project's web config (public by design)
- `vendor/firebase.js` is the Firebase JS SDK (v13.4.0) bundled with esbuild, so the app needs no CDN and works offline

When you change any app file, bump `CACHE` in `sw.js` so phones pick up the new version.

Local testing against the Firebase emulator: serve the folder on `127.0.0.1` and open it with `?emulator` in the address.

`my-data/` (git-ignored) holds a backup of the reels from the original Claude artifact.
