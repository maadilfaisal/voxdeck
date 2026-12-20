"""In-memory, loopback-only English speech recognition for VoxDeck."""
import hmac, http.client, io, json, os, re, secrets, socket, sys, wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Lock
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1] / 'models'

os.environ['OPENBLAS_NUM_THREADS'] = '1'
import numpy as np
import sherpa_onnx
import webrtcvad

KEY = 'Bearer ' + os.environ.pop('OPENDIVE_ASR_TOKEN') if __name__ == '__main__' else None
WHISPER_SOCKET = os.environ.get("OPENDIVE_ACCURATE_SOCKET")
preview_lock = Lock()
final_lock = Lock()
model = sherpa_onnx.OfflineRecognizer.from_moonshine_v2(
    encoder=str(ROOT/'encoder_model.ort'), decoder=str(ROOT/'decoder_model_merged.ort'),
    tokens=str(ROOT/'tokens.txt'), num_threads=2)

# Optional for existing installations. Keep weights resident between phrases.
BIRD = ROOT / "parakeet"
parakeet = None
if (BIRD / "encoder.int8.onnx").is_file():
    parakeet = sherpa_onnx.OfflineRecognizer.from_transducer(
        encoder=str(BIRD / "encoder.int8.onnx"), decoder=str(BIRD / "decoder.int8.onnx"),
        joiner=str(BIRD / "joiner.int8.onnx"), tokens=str(BIRD / "tokens.txt"),
        num_threads=min(4, os.cpu_count() or 1), model_type="nemo_transducer")


def full_speech(samples, energy, dictation):
    # Retain soft initial and final consonants without the entire endpoint pad.
    floor = np.percentile(energy, 15)
    active = np.flatnonzero(energy > max(0.000015, 2.5 * floor))
    if not len(active):
        return ""
    start = max(0, int(active[0]) * 480 - (1600 if dictation else 4000))
    end = (int(active[-1]) + 1) * 480 + (2400 if dictation else 4800)
    stream = parakeet.create_stream()
    stream.accept_waveform(16000, samples[start:end])
    with final_lock:
        parakeet.decode_stream(stream)
    return stream.result.text.strip()


class WhisperConnection(http.client.HTTPConnection):
    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX)
        self.sock.settimeout(self.timeout)
        self.sock.connect(WHISPER_SOCKET)

def whisper_decode(body):
    boundary = secrets.token_hex(16)
    fields = {"language":"en", "temperature":"0", "temperature_inc":"0", "response_format":"verbose_json",
              "no_language_probabilities":"true",
              # 50 encoder frames per second. Allow 400 ms of trailing silence.
              "audio_ctx":str(min(1500, max(280, len(body)//640 - 20)))}
    parts = [
        f'--{boundary}\r\nContent-Disposition: form-data; name="{key}"\r\n\r\n{value}\r\n'.encode()
        for key, value in fields.items()
    ]
    parts.extend([
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="speech.wav"\r\nContent-Type: audio/wav\r\n\r\n'.encode(),
        body, f'\r\n--{boundary}--\r\n'.encode()
    ])
    connection = WhisperConnection("localhost", timeout=12)
    try:
        connection.request("POST", "/inference", b"".join(parts), {"Content-Type":"multipart/form-data; boundary="+boundary})
        response = connection.getresponse()
        if response.status != 200:
            raise RuntimeError("Whisper could not transcribe this clip")
        data = json.loads(response.read(1048576))
        scores = [word["probability"] for segment in data.get("segments", [])
                  for word in segment.get("words", []) if re.search(r"\w", word["word"])]
        return data["text"].strip(), min(scores, default=0)
    finally:
        connection.close()

def recognize(body, preview=True, info=None, dictation=False, partial=False):
    with wave.open(io.BytesIO(body), 'rb') as wav:
        if (wav.getnchannels(), wav.getframerate(), wav.getsampwidth()) != (1, 16000, 2):
            raise ValueError('Expected mono PCM16')
        pcm = wav.readframes(16000 * 32)
    vad = webrtcvad.Vad(1)
    voiced = 0
    for i in range(0, len(pcm)-959, 960):
        if vad.is_speech(pcm[i:i+960], 16000):
            voiced += 1
            if voiced >= 3:
                break
    if voiced < 3:
        return ''
    samples = np.frombuffer(pcm, dtype='<i2').astype(np.float32) / 32768.0
    voiced_samples = np.flatnonzero(np.abs(samples) > 0.005)
    if len(voiced_samples) < 100:
        return ''
    # Reject stationary noise even when WebRTC fires on its initial transient.
    frames = samples[:len(samples)//480*480].reshape(-1, 480)
    energy = np.mean(frames * frames, axis=1)
    if len(energy) >= 10 and energy.max() < 2 * np.median(energy):
        return ''
    if partial and parakeet:
        # Drop previews behind an active final instead of queuing stale audio.
        if final_lock.locked():
            return ""
        info["model"] = "Parakeet partial"
        return full_speech(samples, energy, True)
    if not preview and WHISPER_SOCKET:
        info = {} if info is None else info
        quick = recognize(body) if not dictation and len(pcm) <= 80000 else None
        # Only complete, short, reversible commands can skip Whisper. Never
        # fast-track text entry, an arbitrary URL, Enter, or a close request.
        if quick and re.fullmatch(
                r'(?:stop(?: listening)?|pause listening|scroll (?:up|down)|zoom (?:in|out)|'
                r'open (?:chrome|firefox|calculator|spotify|files|calendar|settings|terminal))'
                r'[.!? ]*', quick, re.I):
            info["model"] = "Moonshine Base"
            return quick
        candidate = full_speech(samples, energy, dictation) if parakeet else ""
        # A fused mode prefix can swallow the first word. Retry only this
        # malformed transition with the tighter dictation audio context.
        if not dictation and re.match(r'^(?:start|begin) dictation[.:,!?]\w', candidate, re.I):
            retry = full_speech(samples, energy, True)
            if re.match(r'^(?:start|begin) dictation[.:,!?]?\s+\w', retry, re.I):
                candidate = retry
        # The desktop parser validates both operands and the exact operator.
        number = r"-?\d{1,12}(?:\.\d{1,9})?"
        arithmetic = (r"(?:(?:open|launch) (?:the )?calculator,? (?:and then|and|then) )?"
                      r"(?:(?:add|subtract|multiply|divide|calculate|compute|solve|what is) )?"
                      + number + r" *(?:and|to|from|by|plus|minus|times|multiplied by|divided by|[+*/x×÷−-]) *"
                      + number + r"(?: (?:strictly |only )?(?:in|on|using|with) (?:the )?calculator)?[.!?]*")
        if candidate and re.fullmatch(arithmetic, candidate, re.I):
            info["model"] = "Parakeet TDT"
            return candidate
        # Limit this fast path to chains of named, local app launches.
        app = r"open (?:chrome|firefox|calculator|spotify|files|calendar|settings|terminal)"
        if candidate and re.fullmatch(r"(?:(?:back to|take me to|switch back to|bring up) )?(?:calculator|firefox|chrome|google chrome|spotify|files|calendar|settings|terminal|text editor|visual studio code|automatic mode)[.!? ]*", candidate, re.I):
            info["model"] = "Parakeet TDT"
            return candidate
        if candidate and re.fullmatch(app + r"(?:,? (?:and then|then|and) " + app + r"){1,11}[.!? ]*", candidate, re.I):
            info["model"] = "Parakeet TDT"
            return candidate
        if candidate and (dictation or re.match(
                r'^(?:(?:please )?(?:type|dictate|(?:start|begin) dictation|correction|change that to|replace that with)\b|'
                r'(?:(?:start|begin|stop|finish|end) dictation|dictation mode|command mode|'
                r'(?:discard|cancel|use|accept|keep) (?:that|draft)|keep it|never mind|'
                r'open (?:chrome|firefox|calculator|spotify|files|calendar|settings|terminal)|'
                r'press (?:the )?enter(?: key)?|(?:next|previous) (?:browser )?tab|scroll (?:up|down)|zoom (?:in|out))'
                r'[.!? ]*$)', candidate, re.I)):
            info["model"] = "Parakeet TDT"
            info["literal"] = True
            return candidate
        with final_lock:
            text, score = whisper_decode(body)
        if candidate:
            info["alternative"] = candidate
        if re.search(r'\b(?:type|dictate|write|search|look up|google)\b', text, re.I):
            info["alternative"] = candidate or (recognize(body) if quick is None else quick)
            # Token scores are a heuristic, not a calibrated probability.
            # Even agreeing models can share a low-confidence substitution.
            info["weak"] = score < 0.55
            info["score"] = score
        return text
    # Keep quiet consonants around the speech and avoid excessive silence.
    start, end = int(voiced_samples[0]), int(voiced_samples[-1]) + 1
    # Use fixed context without delaying recognition to collect additional audio.
    left, right = min(start,4000), min(len(samples)-end,1600)
    def decode(clip):
        stream = model.create_stream()
        stream.accept_waveform(16000, clip)
        with preview_lock:
            model.decode_stream(stream)
        return stream.result.text.strip()
    text = decode(np.pad(samples[start-left:end+right],(4000-left,1600-right)))
    if not text and end-start < 32000:
        # A short command can disappear in padding. Retry only an empty result
        # on the same audio, and accept only an unambiguous navigation or stop command.
        retry = decode(np.pad(samples[start:end],(1920,4000)))
        if re.fullmatch(r'(?:stop(?: listening)?|pause listening|cancel|next tab|previous tab|scroll (?:up|down)|zoom (?:in|out))[.!? ]*',retry,re.I):
            return retry
    return text

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_): pass
    def setup(self):
        super().setup()
        self.connection.settimeout(4)
    def reply(self, code, payload):
        b = json.dumps(payload).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control','no-store')
        self.send_header('Content-Length', str(len(b)))
        self.end_headers()
        self.wfile.write(b)
    def do_POST(self):
        if self.path not in ('/recognize', '/preview', '/dictate', '/partial') or 'Origin' in self.headers or not hmac.compare_digest(
                self.headers.get('Authorization','').encode(), KEY.encode()):
            return self.reply(403, {})
        try:
            size = int(self.headers.get('Content-Length','0'))
            if size < 44 or size > 1048576 or self.headers.get_content_type() != 'audio/wav':
                return self.reply(400, {})
            body = self.rfile.read(size)
            if len(body) != size:
                return
            preview = self.path in ("/preview", "/partial")
            info = {}
            text = recognize(body, preview=preview, info=info, dictation=self.path == "/dictate",
                             partial=self.path == "/partial")
        except (wave.Error, ValueError, EOFError, OSError):
            return self.reply(400, {})
        except Exception:
            return self.reply(500, {})
        label = 'Moonshine Base' if preview or not WHISPER_SOCKET else 'Whisper Small English'
        self.reply(200, {'text': text, 'model': label, **info})

class LocalServer(ThreadingHTTPServer):
    def handle_error(self, request, addr): pass  # canceled requests

if __name__ == '__main__':
    with LocalServer(('127.0.0.1', 0), Handler) as server:
        print(server.server_port, flush=True)
        server.serve_forever()
