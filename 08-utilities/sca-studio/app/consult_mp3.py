"""Render recorded WebM segments or a saved fictional transcript to a local MP3."""
import base64
import io
import json
import os
from pathlib import Path
import sys
import tempfile

import av


def transcript_frames(spec):
    from speech import make_engine
    import numpy as np

    speak = make_engine("speak")
    patient = spec["voice"]
    doctor = "bm_george" if patient != "bm_george" else "bm_daniel"
    for turn in spec["turns"]:
        text = turn["text"].strip()
        if not text:
            continue
        voice = doctor if turn["role"] == "doctor" else patient
        wav = speak({"text": text, "voice": voice})
        if not wav:
            raise ValueError("A transcript turn produced no audio.")
        with av.open(io.BytesIO(base64.b64decode(wav))) as source:
            yield from source.decode(audio=0)
        pause = av.AudioFrame.from_ndarray(np.zeros((1, 4320), dtype=np.int16), layout="mono")
        pause.sample_rate = 24000
        yield pause


def recorded_frames(paths):
    for path in paths:
        with av.open(path) as source:
            yield from source.decode(audio=0)


def render(destination, spec):
    destination = Path(destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=destination.parent, suffix=".mp3")
    os.close(fd)
    try:
        with av.open(tmp, "w", format="mp3") as output:
            stream = output.add_stream("libmp3lame", rate=24000)
            stream.layout = "mono"
            stream.bit_rate = 80000
            converter = av.AudioResampler(format="s16p", layout="mono", rate=24000)
            previous_format = None
            count = 0
            frames = recorded_frames(spec["segments"]) if spec.get("segments") else transcript_frames(spec)
            for frame in frames:
                source_format = (frame.sample_rate, frame.layout.name, frame.format.name)
                if previous_format and source_format != previous_format:
                    for pcm in converter.resample(None):
                        output.mux(stream.encode(pcm))
                    converter = av.AudioResampler(format="s16p", layout="mono", rate=24000)
                previous_format = source_format
                frame.pts = None
                for pcm in converter.resample(frame):
                    count += pcm.samples
                    output.mux(stream.encode(pcm))
            for pcm in converter.resample(None):
                output.mux(stream.encode(pcm))
            if not count:
                raise ValueError("No consultation audio was available.")
            output.mux(stream.encode(None))
        os.replace(tmp, destination)
    finally:
        Path(tmp).unlink(missing_ok=True)


if __name__ == "__main__":
    render(sys.argv[1], json.load(sys.stdin))
