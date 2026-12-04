"""Persistent, local inference over line-delimited JSON. Audio stays in memory."""
import base64
import io
import json
import os
from pathlib import Path
import sys
import wave

root = Path(os.environ["STUDIO_SPEECH_DIR"]).resolve() if os.environ.get("STUDIO_SPEECH_DIR") else Path(sys.executable).resolve().parent.parent
kokoro = root / "Kokoro"
whisper = root / "Model"

def downsample_to_16k(audio, rate, np):
    if rate == 16000 or not len(audio):
        return audio
    # Anti-aliased block average before interpolation when downsampling from >=32 kHz.
    factor = int(rate // 16000)
    if factor >= 2:
        trimmed = len(audio) - (len(audio) % factor)
        if trimmed:
            audio = audio[:trimmed].reshape(-1, factor).mean(axis=1)
            rate = rate / factor
    if abs(rate - 16000) < 1:
        return audio.astype(np.float32)
    return np.interp(np.arange(0, len(audio), rate / 16000), np.arange(len(audio)), audio).astype(np.float32)

def make_engine(mode):
    cores = os.cpu_count() or 4
    if mode in ("listen", "caption"):
        import numpy as np
        from faster_whisper import WhisperModel
        models = {}

        def listen(request):
            directory = root / "ModelBaseEnglish" if request.get("recogniser") != "small" else whisper
            if not (directory / "model.bin").is_file():
                directory = whisper
            if directory not in models:
                models[directory] = WhisperModel(str(directory), device="cpu", compute_type="int8",
                                                 cpu_threads=min(2 if mode == "caption" else 4, cores),
                                                 local_files_only=True)
            if request.get("warm"):
                return True
            raw = base64.b64decode(request["data"], validate=True)
            with wave.open(io.BytesIO(raw), "rb") as wav:
                if wav.getnchannels() != 1 or wav.getsampwidth() != 2:
                    raise ValueError("Expected a mono PCM microphone recording.")
                rate = wav.getframerate()
                audio = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2").astype(np.float32) / 32768
            if not len(audio):
                return ""
            audio = downsample_to_16k(audio, rate, np)
            hints = request.get("hotwords") or request.get("name") or None
            segments, _ = models[directory].transcribe(audio, language="en", beam_size=1, temperature=0.0,
                                           without_timestamps=True, condition_on_previous_text=False,
                                           vad_filter=True, hotwords=hints)
            return " ".join(segment.text.strip() for segment in segments).strip()
        return listen

    sys.path.insert(0, str(kokoro))
    import numpy as np
    import onnxruntime as ort
    from kokoro_onnx import Kokoro
    from phonemizer.backend import EspeakBackend
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = min(4, max(2, cores // 2))
    opts.inter_op_num_threads = 1
    session = ort.InferenceSession(str(kokoro / "kokoro-v1.0.int8.onnx"), sess_options=opts,
                                   providers=["CPUExecutionProvider"])
    model = Kokoro.from_session(session, str(kokoro / "voices-v1.0.bin"))
    phones = EspeakBackend("en-gb", preserve_punctuation=True, with_stress=True)

    def speak(request):
        voice = request.get("voice", "bf_emma")
        text = str(request.get("text", "")).strip()
        if not text:
            return ""
        phonemes = phones.phonemize([text], strip=True)[0]
        remaining = "".join(c for c in phonemes if c in model.tokenizer.vocab).strip()
        if not remaining:
            return ""
        samples = []
        rate = 24000
        while remaining:
            cut = len(remaining) if len(remaining) < 400 else remaining.rfind(" ", 0, 400)
            if cut <= 0:
                cut = 396
            piece, remaining = remaining[:cut], remaining[cut:].strip()
            audio, rate = model.create(piece, voice=voice, speed=1.0, is_phonemes=True)
            samples.append((np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes())
        buf = io.BytesIO()
        with wave.open(buf, "wb") as out:
            out.setparams((1, 2, rate, 0, "NONE", ""))
            out.writeframes(b"".join(samples))
        return base64.b64encode(buf.getvalue()).decode("ascii")
    return speak

if __name__ == "__main__":
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TOKENIZERS_PARALLELISM"] = "false"
    handle = make_engine(sys.argv[1])
    for line in sys.stdin:
        req_id = None
        try:
            request = json.loads(line)
            req_id = request.get("id")
            value = True if request.get("warm") and sys.argv[1] == "speak" else handle(request)
            result = {"id": req_id, "value": value}
        except Exception as exc:
            if req_id is None:
                continue
            result = {"id": req_id, "error": str(exc)}
        print(json.dumps(result), flush=True)
