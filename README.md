# pin tool

Local-first notes and pin boards. No accounts, cloud, or subscriptions: everything is stored on your device, and data travels directly between devices over WebRTC.

The app works as a PWA in the browser, as an offline Android app built with Capacitor, and as a desktop app for Linux and Windows built with Electron.

[**Download APK**](https://github.com/netoth/pin-tool/releases/latest/download/pin-tool.apk) · [Linux AppImage](https://github.com/netoth/pin-tool/releases/latest/download/pin-tool-linux-x64.AppImage) · [Linux .deb](https://github.com/netoth/pin-tool/releases/latest/download/pin-tool-linux-x64.deb) · [Linux .rpm](https://github.com/netoth/pin-tool/releases/latest/download/pin-tool-linux-x64.rpm) · [Windows installer](https://github.com/netoth/pin-tool/releases/latest/download/pin-tool-setup-x64.exe) · [All releases](https://github.com/netoth/pin-tool/releases)

## Screenshots

| Notes | Board |
| --- | --- |
| ![Notes list](docs/screenshots/notes.jpg) | ![Board with windows and pins](docs/screenshots/board.jpg) |

![Device pairing](docs/screenshots/sync.jpg)

## Features

- **Notes** — title, text blocks, and images. Changes are saved automatically.
- **Boards** — an infinite canvas with windows, pins, and connections.
- **Windows and pins** — drag, resize, zoom, and pan the board.
- **Connections** — link windows and pins to build diagrams and mind maps.
- **Sharing** — send a single note or board to a paired device in one click, or fall back to a QR code or text code.
- **Device pairing** — pair a phone and a computer once with a 6-digit PIN and a matching safety code. Paired devices are remembered locally and shown as online or offline.
- **Offline** — no internet connection is required to work with notes after installation.
- **Russian and English** — follows the device language automatically, with a manual switcher.
- **Dark and light themes** — follow the device appearance or switch manually, with a minimalist interface.

## Android installation

1. Download [pin-tool.apk](https://github.com/netoth/pin-tool/releases/latest/download/pin-tool.apk).
2. Optionally verify the checksum:

   ```bash
   sha256sum pin-tool.apk
   ```

   The value for the current release is published next to the APK in `pin-tool.apk.sha256`.
3. Allow installation from unknown sources for your browser or file manager.
4. Open the APK and install the app.

**Requirements:** Android 6.0 (API 23) or newer. The app needs internet access for WebRTC and camera access for QR scanning.

> The current APK is a **debug build for manual installation**. It is not intended for Google Play, is marked as debuggable, and is signed with a debug key. Updates must be installed over an app with the same signature.

## Desktop installation

Desktop builds are x64 only. Notes and boards are stored locally in the app's own profile, separately from the browser PWA and Android app — use note or board sharing to move data between them.

### Linux

- **AppImage:** download `pin-tool-linux-x64.AppImage`, make it executable (`chmod +x`) and run it. AppImage needs FUSE; if it is unavailable, run `./pin-tool-linux-x64.AppImage --appimage-extract-and-run`.
- **Debian/Ubuntu:** `sudo apt install ./pin-tool-linux-x64.deb`.
- **Fedora/RHEL:** `sudo dnf install ./pin-tool-linux-x64.rpm`, or `sudo rpm -i pin-tool-linux-x64.rpm`.

### Windows

Run `pin-tool-setup-x64.exe`. The installer is per-user, lets you choose the installation directory, and creates desktop and Start menu shortcuts. Requires Windows 10 or newer, x64.

## Data and privacy

- Notes, boards, and images are stored locally in IndexedDB (browser or WebView).
- There is no account, cloud storage, or application backend.
- During a transfer, data travels directly between devices over WebRTC. Public Nostr relays are used only for signalling, and a public STUN server helps establish the connection; the note content does not pass through them.
- No data is sent anywhere until a connection is established.
- Images are transferred directly between devices.

## Limitations

- Both apps must be open at the same time to pair or send. There is no background delivery and no full device sync — sharing sends one note or board at a time.
- Public relays may be blocked or unreliable on some networks. If pairing fails, use the QR code transfer; the relay list can be changed under Devices → Advanced.
- Networks with strict NAT or blocked WebRTC may require a TURN server. One is not configured in the current version.
- There is no automatic cloud backup. Use the built-in note and board sharing to move data.
- Browser PWA data and Android app data are stored separately. Use the “Share” feature to move content between them.
- The mobile version and camera have not been tested on every device.

## Development

Requires Node.js 20+, JDK 21, and Android SDK 35. Building the Windows installer on Linux additionally requires Wine.

```bash
npm ci

# web development server
npm run dev

# production PWA build
npm run build

# Android APK build
npm run android:apk

# Electron desktop app (development)
npm run desktop:dev

# Linux AppImage + deb + rpm
npm run dist:linux

# Windows NSIS installer (requires Wine on Linux)
npm run dist:win
```

The APK is placed in the project root as `pin-tool.apk`. `scripts/build-android.sh` automatically finds a local toolchain in `~/.local/opt/pin-tool-android` and respects `JAVA_HOME`, `ANDROID_SDK_ROOT`, and `PIN_TOOL_ANDROID_HOME`. Desktop packages are written to `release/`.

### Stack

React 19, TypeScript, Vite, Dexie (IndexedDB), WebRTC, Capacitor 7, Electron 45, electron-builder, qrcode, jsQR, pako.

## License

[MIT](LICENSE) © netoth
