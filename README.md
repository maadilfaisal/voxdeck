![VoxDeck — local voice control for Ubuntu](docs/hero.svg)

[![Checks](https://github.com/maadilfaisal/voxdeck/actions/workflows/checks.yml/badge.svg)](https://github.com/maadilfaisal/voxdeck/actions/workflows/checks.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![Ubuntu 24.04](https://img.shields.io/badge/Ubuntu-24.04%20LTS-E95420)

VoxDeck is an open-source voice controller for Ubuntu GNOME. Say **“Open Firefox, search YouTube for jazz, then open Calculator.”** The desktop bar shows what it heard and which step is running.

Local English speech recognition, app launches and common desktop commands work without a cloud account. Websites and web searches use the network. You can separately configure a visual planner for tasks that need to interpret the screen.

**Preview release · Ubuntu 24.04 LTS · x86-64 · GNOME Wayland with XWayland.** VoxDeck is an independent Ubuntu alternative to Skydive and Freefall, built on [OpenDive 0.3.3](https://github.com/BOT-HARI-01/opendive/releases/tag/v0.3.3). App integration and window focus vary. Try harmless commands before using it with important work.

## Getting started

Use Node.js 22.12 or newer with npm, and Ubuntu’s Python 3.12. Keep the checkout where you want the application to live. The installer compiles the native helpers, downloads verified English models and adds a launcher for your user. Allow several GB of free space for the toolchain, models and build cache.

```bash
sudo apt update
sudo apt install git curl build-essential cmake pkg-config libglib2.0-dev libx11-dev \
  python3-venv python3-gi python3-xlib gir1.2-atspi-2.0 gir1.2-wnck-3.0 \
  pipewire-bin pulseaudio-utils ffmpeg gstreamer1.0-tools gstreamer1.0-pipewire \
  gstreamer1.0-plugins-base gstreamer1.0-plugins-good xwayland
git clone https://github.com/maadilfaisal/voxdeck.git
cd voxdeck
bash scripts/install.sh
npm start
```

The microphone starts paused on first launch. Click the mic, say **“Open Calculator”**, and wait for the final transcript. You can also hover over the bar and type a command. For a smaller keyboard-only trial, run `bash scripts/install.sh --text-only` and `npm start -- --text-only`.

### Controls

- **Ctrl + Shift + M** toggles listening. **Ctrl + Shift + Esc** stops the task and microphone. The bar buttons work when GNOME reserves a shortcut.
- **Ctrl + Shift + Space** focuses the command bar.
- Say **“Stop listening”** to pause. Use the stop button for an immediate interruption.
- For clicks, scrolling and typing, Ubuntu may ask you to select a screen and allow remote interaction. Only approve a session you started. A saved grant may still require confirmation.

## Direct control and takeover

Enable GNOME toolkit accessibility for direct control. In an active Writer or Calc document, try **“Click Bold and then click Italic.”** VoxDeck identifies each named control in the active window and invokes its accessibility action. **“In the same window, click Underline”** requires the previous control's window. If identification fails, the command stops. Applications with custom canvases may expose few controls.

While a visual task runs, VoxDeck checks incoming frames locally for major changes and rechecks the foreground application before acting. The optional remote planner still sees individual screenshots. Control identities are cached briefly in memory. Pausing clears session context. While busy, VoxDeck can queue up to three subsequent app launches or named control requests. Named follow-ups require a verified window.

Move the pointer to interrupt a monitored task. Pointer tracking depends on desktop support and cannot retract an action already delivered. Use the stop shortcut if pointer positions are unavailable.

## Automatic typing

With the microphone on, focus a supported text field and speak normally. **Auto typing** appears when Ubuntu identifies the field and your words sound like prose. The app checks the window and control again before each insertion. It skips automatic typing for detected passwords, terminals and unknown targets. Accessibility support varies. Keep the cursor in the same field and pause listening during private conversations. Other voices can be picked up.

Outside text fields, try **“Calculator”** or **“Firefox.”** In a text field, those names are text. **“Back to Firefox”** switches apps. These shortcuts use installed applications and local speech recognition. Complex screen tasks may still use the configured planner.

Say **“Command mode”** to disable automatic typing, or **“Automatic mode”** to restore it. A new microphone session starts in automatic mode.

## Hands-free dictation

Focus an editable field and say **“Start dictation”** followed immediately by your first sentence. For example, “Start dictation, the meeting starts at noon.” You can also say “Start dictation” alone, then speak when the bar shows **Dictating**. Keep the same field focused. With Parakeet installed, words appear in small groups as you speak, including phrases that sound like desktop commands. Two consecutive readings must agree, and the newest word waits for more context. A revised word may already be in the field. VoxDeck stops on a conflicting word instead of deleting your work. Say **“Stop dictation”** to return to commands or **“Stop listening”** to turn off the microphone. For a single insertion, say **“Type”** followed by your words. Avoid sensitive fields and terminals. Dictation can mishear words, punctuation and capitalization.

If a search is uncertain, say **“Correction”** followed by the replacement query within 20 seconds. For example, “Correction red apples” keeps the original browser and search destination. If the bar offers **“Accept draft”**, saying it runs the displayed draft. Say **“Never mind”** to discard it. If the bar requests a full command, repeat it with more context, such as “Switch to the next tab.” These phrases cannot approve a system dialog or an app closure.

## Commands to try

- “Open Calculator, Files and Spotify.”
- “Add 3 and 5 in Calculator.” For two-number addition, subtraction, multiplication and division, GNOME Calculator computes the answer locally. The desktop bar shows the equation and a new Calculator window shows the result. Existing calculations are left untouched.
- “Open Chrome and go to example.org.”
- “Open Firefox, search GitHub for Linux audio, then open Files.”
- “Scroll down, then zoom in.”
- “Click Settings, then click Appearance.”
- “Type meeting notes.” Focus an editable field first.

Use a domain for an unfamiliar site and the displayed application name for an unfamiliar app. The local router handles up to 12 steps. It recognizes common search pages, filters duplicate destinations and checks named controls using accessibility information. A website can still require cookies, sign-in or a manual selection. Starting a typing test opens the page and leaves the first keystroke to you.

Closing apps requires review and supports a limited set of verified targets. **Closing Firefox can quit every tab without a save prompt.** Save your work first. Cancel a batch if its preview differs from what you asked for.

## How fast is it?

In a paired test on an Intel i5-8400H, the median recognition wait **after speech endpoint detection** fell from 952 ms to 600 ms. All 12 paired synthetic transcripts matched the previous decoder output. This measures latency and consistency on a small sample. It does not establish real-world accuracy. See [the measurement notes](docs/performance.md).

## Privacy and access

Parakeet produces live readings for hands-free mode. Moonshine provides display-only previews when Parakeet is unavailable. Once speech ends, a short list of common launches, scrolling, zoom and stop commands can use a complete Moonshine result. Parakeet TDT handles dictation and selected commands. Whisper Small English handles fallback recognition and checks searches against a second local transcript. Try **“Open Calculator and then open Files and then open Firefox.”** A repeated, clearly separated app launch can start while the microphone keeps listening. Up to four early launches are allowed per utterance. Searches, clicks, closes, and the last clause wait for the final transcript. Existing approval checks still apply. See [broader testing](docs/broader-testing.md) for limitations. Standard launches use desktop entries, D-Bus and window-manager requests. The installer runs as your own account. Do not run VoxDeck as root.

Web searches use Bing unless you request a supported site directly. An optional planner can receive task text, recent actions and screenshots. Live providers can also receive audio. **Leave providers unset for local speech and desktop control.** Review [security and data handling](SECURITY.md) before connecting a provider or sharing a screen.

## Project

- [Architecture and troubleshooting](docs/architecture.md)
- [Contributing and tests](CONTRIBUTING.md)
- [Release notes](CHANGELOG.md)
- [MIT license](LICENSE) and [upstream acknowledgements](NOTICE.md)

To update, quit VoxDeck, run `git pull --ff-only`, then rerun the installer. To uninstall, quit the app, remove its desktop entry at `~/.local/share/applications/voxdeck.desktop` and delete the checkout. Review the configuration under `~/.config/voxdeck` separately before removing saved settings.
