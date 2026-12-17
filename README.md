# Memory Jar

A private, **local-first** 3D memory jar built with Three.js and React. You drop moments into a glass jar, one jar per year. There is no cloud and no account, and devices sync **directly** with each other.

- **Editorial UI (v2)**: serif and sans type, an off-centre 3D hero, a year-in-review bento grid, a swipeable Relive stack and a labeled pairing stepper. It uses [React Bits](https://reactbits.dev) components (Dock, Stack, Stepper, BlurText, CountUp, SpotlightCard, ClickSpark, RubberSegment, SquishSwitch, SwipeToast, ShinyText). [docs/ui-review.md](docs/ui-review.md) explains the reasoning.
- **3D jar in a Spline-inspired style**: pastel gradient sky, clay podium, glass with real refraction, pearlescent orbs that fall in through the lid and settle under physics. You can orbit it and shake it.
- **Works on any device**: picks a quality tier at startup (high, medium or low) and steps down at runtime if frames drop. Rendering stops when nothing moves, which saves battery. Without WebGL it shows a 2D view. It is an installable PWA that works offline.
- **Local-first storage**: IndexedDB with an append-only event log, field-level merging and deletion tombstones.
- **Pair & Sync**: QR codes over WebRTC. Only host ICE candidates are used, with no STUN, TURN or signaling server. Both devices show a safety code to confirm, and identities are pinned with ECDSA keys.
- **ZIP export/import**: SHA-256 checksums, optional AES-256-GCM encryption, guards against path traversal and zip bombs, and a choice of merge or full restore.

## Run

```bash
npm install
npm run dev       # http://localhost:5173 (also on your LAN, for testing on phones)
npm test          # sync engine + backup tests (Node, fake IndexedDB)
npm run build     # static files in dist/, host anywhere
```

To force a quality tier, add `?quality=high|medium|low` to the URL.

## Architecture

```
src/
  data/crdt.js        Pure sync core: HLC clock, event apply/merge, version vectors, validation
  data/store.js       MemoryStore: IndexedDB persistence, device identity, media (content-addressed)
  data/db.js          Promise wrapper over IndexedDB
  sync/protocol.js    Transport-agnostic sync session (hello → approve → vv → events → media)
  sync/webrtc.js      Serverless WebRTC: offer/answer as compressed QR codes, host-only ICE
  backup/archive.js   ZIP export/import, checksums, encryption, limits
  scene/JarScene.js   Three.js scene (jar, lid, orbs, sparkles, controls, adaptive quality)
  scene/physics.js    Spatial-hash sphere physics, sleeps when at rest
  scene/quality.js    Device tiering + runtime frame monitor
  App.jsx             Shell: hero, year picker, dock, sheets, toasts
  views/*             Composer, MemoryView, YearView (bento), Relive (stack), Devices (stepper), Backup
  components/         JarStage (scene host), Hero, Sheet, Icon
  components/reactbits/  React Bits components, copied unmodified (own license, see LICENSE.md there)
  ui/*                Helpers: dates, image compression, QR render/scan
```

### Sync model

Every change is an immutable event `{ id: device:seq, device, seq, hlc, entityId, op, changes }`.

| Situation | Result |
| --- | --- |
| New memory | Inserted |
| Different fields edited on two devices | Both edits kept (per-field LWW) |
| Same field edited on both | Later hybrid logical clock wins, the same on every device |
| Deleted on one device | Tombstone spreads; an old device can't bring it back |
| Photo added | Sent by SHA-256 hash, checked on arrival |
| Duplicate event | Ignored by event id |
| Device offline for months | Version vectors send only the missing events |

The sync code never trusts timestamps on their own. HLCs stay correct even when a device clock is wrong.

### Pairing security

1. Device A shows a QR code. It holds the WebRTC offer (DTLS fingerprint, host candidates), an expiry time and a nonce. It never contains memories.
2. Device B scans it and shows its answer as a QR code, which A scans.
3. Over the encrypted DataChannel, each device signs the channel binding (both DTLS fingerprints) with its ECDSA key.
4. Both screens show a 6-digit safety code taken from the same binding. If someone tampered with the QR exchange, the codes differ.
5. After approval, each device stores the other's public key. Later syncs check the key and skip approval. **Remove** revokes that trust.

## Notes and limits

- **Spline**: the scene copies Spline's look in plain Three.js instead of loading a `.splinecode` scene through `@splinetool/runtime`. That keeps it fully offline (no CDN), lets it adapt to the device, and keeps the bundle at about 150 KB gzipped for 3D.
- **Direct connection only**: without STUN/TURN, devices must reach each other directly, on the same Wi-Fi or one device's hotspot. Guest Wi-Fi with client isolation, or some VPNs, will block it. Backup ZIPs are the offline fallback.
- **Browser storage** can be evicted. The app asks for persistent storage, shows usage, and reminds you to back up.
- **Encryption** uses PBKDF2-SHA256 (600k iterations) + AES-256-GCM through WebCrypto. Argon2id would need a WASM dependency. The format records its KDF parameters so it can be upgraded.
- The CSP sets `connect-src 'self'`, so the page cannot call any external server.
