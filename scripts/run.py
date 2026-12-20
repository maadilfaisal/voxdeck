"""Start an isolated desktop session and supervise its speech workers."""
import argparse
import contextlib
import os
from pathlib import Path
import secrets
import select
import signal
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
MODEL = ROOT / "models/ggml-small.en-q5_1.bin"
ELECTRON = ROOT / "node_modules/electron/dist/electron"


def launch(stack, args, env, pipe=False):
    process = subprocess.Popen(args, cwd=ROOT, env=env, stdin=subprocess.DEVNULL,
                               stdout=subprocess.PIPE if pipe else subprocess.DEVNULL,
                               stderr=None if env.get("VOXDECK_DEBUG") == "1" else subprocess.DEVNULL)
    stack.callback(stop, process)
    return process


def stop(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(4)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def start_voice(stack, env, runtime):
    sock = runtime / "w.sock"
    server = launch(stack, [ROOT / "native/whisper-server", "-m", MODEL,
                           "--host", sock, "-t", str(min(4, os.cpu_count() or 1)),
                           "-ac", "280", "-nt", "-bs", "3", "-nf", "-sns"], env)
    for _ in range(300):
        if server.poll() is not None:
            raise RuntimeError("Whisper exited during startup. Check the model installation.")
        if sock.exists():
            break
        time.sleep(.05)
    else:
        raise RuntimeError("Whisper did not open the private socket.")
    env["OPENDIVE_ASR_TOKEN"] = secrets.token_hex(32)
    worker = launch(stack, [ROOT / ".venv/bin/python", "-I", ROOT / "speech/recognize.py"],
                    dict(env, OPENDIVE_ACCURATE_SOCKET=str(sock)), pipe=True)
    if not select.select([worker.stdout], [], [], 20)[0]:
        raise RuntimeError("The speech worker did not respond.")
    port = worker.stdout.readline().strip()
    if not port.isdigit():
        raise RuntimeError("Speech worker failed. Rerun bash scripts/install.sh.")
    env.update(OPENDIVE_WHISPER_PORT=port.decode(), OPENDIVE_VOICE_ASR_PROVIDER="moonshine",
               OPENDIVE_FINAL_ASR_LABEL="Parakeet + Whisper" if (ROOT / "models/parakeet/encoder.int8.onnx").exists() else "Whisper Small English")
    return [server, worker]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--text-only", action="store_true", help="Skip speech model startup")
    parser.add_argument("--smoke", action="store_true", help="Check startup and quit without microphone input")
    args = parser.parse_args()
    os.umask(0o077)
    env = {k: v for k, v in os.environ.items() if not k.startswith(("OPENDIVE_", "ELECTRON_", "NODE_", "CODEX_"))
           and not k.endswith("_API_KEY")}
    sandbox = Path("/opt/google/chrome/chrome-sandbox")
    if sandbox.is_file() and sandbox.stat().st_uid == 0 and sandbox.stat().st_mode & 0o4000:
        env["CHROME_DEVEL_SANDBOX"] = str(sandbox)
    with contextlib.ExitStack() as stack:
        runtime = Path(stack.enter_context(tempfile.TemporaryDirectory(
            prefix="voxdeck-", dir=env.get("XDG_RUNTIME_DIR") if len(os.fsencode(env.get("XDG_RUNTIME_DIR",""))) < 70 else "/tmp")))
        if args.smoke:
            env["XDG_CONFIG_HOME"] = str(runtime / "config")
        ready = runtime / "ready"
        env.update(OPENDIVE_READY_FILE=str(ready), OPENDIVE_RUNS_DIR=str(runtime / "runs"),
                   OPENDIVE_SKIP_ONBOARDING="1", OPENDIVE_CONFIRM="1", OPENDIVE_SAVE_FRAMES="0",
                   OPENDIVE_ALWAYS_LISTEN="0", OPENDIVE_LIVE_PROVIDER="none",
                   OPENDIVE_VOICE_SILENCE_MS="630", OPENDIVE_VOICE_MAX_MS="30000",
                   OPENDIVE_VOICE_AUTOSTART="1", OPENDIVE_DECIDER="local", OPENDIVE_MAX_STEPS="12",
                   OPENDIVE_VOICE_ASR_PROVIDER="none", OPENDIVE_OFFLINE_DEMO="0")
        workers = [] if args.text_only else start_voice(stack, env, runtime)
        app = launch(stack, [ELECTRON, ROOT, "--ozone-platform=x11"], env)
        for _ in range(300):
            if app.poll() is not None:
                return app.returncode
            if ready.is_file() and ready.read_text() == str(app.pid):
                break
            time.sleep(.05)
        else:
            raise RuntimeError("The desktop window did not become ready.")
        if args.smoke:
            print("VoxDeck ready. Speech workers:", len(workers))
            return 0
        while app.poll() is None:
            if any(p.poll() is not None for p in workers):
                raise RuntimeError("Speech worker exited. Restart VoxDeck.")
            time.sleep(.3)
        return app.returncode


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    try:
        sys.exit(main())
    except (OSError, RuntimeError) as error:
        sys.exit(f"{error}  Set VOXDECK_DEBUG=1 for diagnostics.")
