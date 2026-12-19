"""Compare final transcripts without recording or dispatching any command."""
import argparse
import contextlib
import os
from pathlib import Path
import subprocess
import tempfile
import wave
from run import ROOT, start_voice

parser = argparse.ArgumentParser()
parser.add_argument("clips", type=Path, nargs="+")
args = parser.parse_args()
os.umask(0o077)
with contextlib.ExitStack() as stack:
    runtime = Path(stack.enter_context(tempfile.TemporaryDirectory(prefix="voxbench-")))
    env = {"PATH": os.environ["PATH"], "HOME": str(Path.home())}
    clips = []
    for i, clip in enumerate(args.clips):
        with wave.open(str(clip), "rb") as wav:
            if (wav.getnchannels(), wav.getframerate(), wav.getsampwidth()) != (1, 16000, 2):
                parser.error("Use mono 16 kHz PCM16 WAV input.")
            if wav.getnframes() > 16000 * 29:
                parser.error("Each clip must be a single utterance under 29 seconds.")
            path = runtime / f"{i}.pcm"
            path.write_bytes(wav.readframes(wav.getnframes()))
            clips.append(path)
    start_voice(stack, env, runtime)
    subprocess.run(["node", ROOT / "scripts/benchmark.cjs", *clips], env=env, check=True)
