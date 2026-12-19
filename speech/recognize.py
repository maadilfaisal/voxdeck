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

class WhisperConnection(http.client.HTTPConnection):
    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX)
        self.sock.settimeout(self.timeout)
        self.sock.connect(WHISPER_SOCKET)

def whisper_decode(body):
    boundary = secrets.token_hex(16)
    fields = {"language":"en", "temperature":"0", "temperature_inc":"0", "response_format":"json"}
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
        text = json.loads(response.read(1048576))["text"].strip()
        return text
    finally:
        connection.close()

def recognize(body, preview=True):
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
    if not preview and WHISPER_SOCKET:
        with final_lock:
            return whisper_decode(body)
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
        if self.path not in ('/recognize', '/preview') or 'Origin' in self.headers or not hmac.compare_digest(
                self.headers.get('Authorization','').encode(), KEY.encode()):
            return self.reply(403, {})
        try:
            size = int(self.headers.get('Content-Length','0'))
            if size < 44 or size > 1048576 or self.headers.get_content_type() != 'audio/wav':
                return self.reply(400, {})
            body = self.rfile.read(size)
            if len(body) != size:
                return
            preview = self.path == "/preview"
            text = recognize(body, preview=preview)
        except (wave.Error, ValueError, EOFError, OSError):
            return self.reply(400, {})
        except Exception:
            return self.reply(500, {})
        label = 'Moonshine Base' if preview or not WHISPER_SOCKET else 'Whisper Small English'
        self.reply(200, {'text': text, 'model': label})

class LocalServer(ThreadingHTTPServer):
    def handle_error(self, request, addr): pass  # canceled requests

if __name__ == '__main__':
    with LocalServer(('127.0.0.1', 0), Handler) as server:
        print(server.server_port, flush=True)
        server.serve_forever()
