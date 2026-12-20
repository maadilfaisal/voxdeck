# Architecture

The Electron main process owns the desktop session. The renderer has a narrow preload interface. The Ubuntu launcher keeps workers and runtime files scoped to the running app.

```mermaid
flowchart TD
  M[PipeWire microphone] --> V[Speech detector]
  V --> P[Local speech preview]
  P --> S[Repeated Parakeet words or app clauses]
  S --> R
  P --> B[Desktop bar]
  V --> W[Local final recognition]
  W --> R[Command router]
  T[Typed command] --> R
  R --> D[Desktop entries and activation]
  R --> U[Browser URL handoff]
  R --> A[Accessible controls and portal input]
  R --> O[Optional visual planner]
  O --> G[Screen and approval checks]
  G --> A
```

## Source map

- `scripts/run.py` launches and supervises the speech workers and Electron. The local worker accepts authenticated loopback requests. Whisper listens on a private Unix socket.
- `src/voice/recorder.js` detects speech, maintains pre-roll, and manages speculative decoding. `speech/recognize.py` separates Moonshine previews, Parakeet dictation and Whisper fallback. The per-utterance controller in `src/voice/incremental.js` tracks completed insertions and launches, waits for outstanding input, and reconciles the remaining words or steps against the final transcript. The hands-free controller in `src/voice/handsfree.js` accepts a spoken correction for 20 seconds and clears the draft on a new command, manual submission or pause.
- `src/platform/sequence.js` plans multiple steps before dispatch. It keeps URLs separate from executable arguments. `desktop-apps.js` validates desktop entries. `native/focus.c` requests window activation.
- `src/core/navigation-guard.js` detects repeated navigation attempts. `src/electron/main.js` coordinates cancellation, approvals and the optional model.
- `native/linux/atspi_find.py` resolves accessible controls. The active window and control identity are checked again before a local named click.

## Known limits

The launcher targets GNOME on Ubuntu 24.04 with XWayland. Other desktops, devices and distributions are unverified. App readiness and focus depend on the compositor and application. Some launches report successful dispatch before the window appears. A named click needs a unique exposed label. Multiple displays or inaccessible controls may require the visual planner.

The public build uses local commands by default. Settings can connect a separately configured provider. An existing ChatGPT desktop sign-in is not imported. Internal IPC and environment names retain the upstream `opendive` prefix for compatibility.

## Diagnostics

Run `npm start -- --smoke` to verify startup with the models, or add `--text-only` to isolate desktop startup. Set `VOXDECK_DEBUG=1` only for local diagnosis. Keep logs private.

- **No audio** — check Ubuntu Sound → Input and `wpctl status`. Select the intended microphone and avoid clipping. Restart listening after changing devices.
- **No on-screen controls** — confirm GNOME accessibility and the desktop portal are available. Apps may expose few or no controls.
- **Sandbox startup failure** — Electron needs a working Chromium sandbox. On Ubuntu with restricted user namespaces, the launcher can use the root-owned sandbox provided by a standard Google Chrome installation. Consult your administrator if your desktop blocks Electron. Never disable sandboxing.
- **Repeated prompt** — GNOME controls screen sharing. Stop the task, check permissions, then restart listening. A stopped batch does not roll back completed actions.
