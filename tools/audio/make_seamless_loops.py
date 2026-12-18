"""Bake a seamless loop point into the looping sounds (python + ffmpeg, no other dependency).

Exported loops usually click or stutter where Web Audio wraps around:
- they start with ~50 ms of silence (an MP3 encoder delay kept through the conversion);
- their last sample does not meet their first one.

For each file: trim the leading silence, then crossfade the last `fade` seconds into the first
ones (equal power, for uncorrelated noise) and drop that head, so the end flows into the start.
The file gets `fade` seconds shorter. Processed files are tagged and skipped on the next run, so
a new export just has to replace the file and run this again:

    python tools/audio/make_seamless_loops.py
"""

import array
import json
import math
import os
import subprocess
import sys

ROOT = os.path.join(os.path.dirname(__file__), "..", "..", "public", "sounds")
TAG = "seamless_loop"
SILENCE = 10 ** (-60 / 20)

# Crossfade length in seconds: long for ambiences and drones, short for sounds with a pulse.
# heartbeat and breathing start and end in silence: they already loop cleanly. Rhythmic sounds
# (panic_breathing) must not be crossfaded: cut them by hand in the pauses, on whole cycles.
# radio.ogg is not a loop: the exit corridor plays it once and the run ends with it
LOOPS = {
    "ambience/house.ogg": 2.0,
    "ambience/cellar.ogg": 2.0,
    "ambience/corridor.ogg": 2.0,
    "ambience/title.ogg": 2.0,
    "ambience/fireplace.ogg": 1.0,
    "ambience/violin.ogg": 1.5,
    "ambience/tv.ogg": 1.0,
    "ambience/clock.ogg": 0.05,
    "nanny/sing.ogg": 0.5,
    "doll/crying.ogg": 0.4,
    "doll/tinnitus_loop.ogg": 0.5,
}


def probe(path):
    out = subprocess.run(
        [
            "ffprobe", "-v", "error", "-show_entries",
            "stream=sample_rate,channels:stream_tags:format_tags", "-of", "json", path,
        ],
        capture_output=True, check=True, text=True,
    ).stdout
    data = json.loads(out)
    stream = data["streams"][0]
    tags = {**data.get("format", {}).get("tags", {}), **stream.get("tags", {})}
    tagged = any(key.lower() == TAG for key in tags)
    return int(stream["sample_rate"]), int(stream["channels"]), tagged


def decode(path, rate, channels):
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", path, "-ar", str(rate), "-ac", str(channels),
         "-f", "f32le", "-"],
        capture_output=True, check=True,
    ).stdout
    samples = array.array("f")
    samples.frombytes(raw)
    return samples


def encode(path, samples, rate, channels):
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(rate), "-ac", str(channels),
         "-i", "-", "-c:a", "libvorbis", "-q:a", "6", "-metadata", f"{TAG}=1", path],
        input=samples.tobytes(), check=True,
    )


def make_seamless(samples, channels, fade_frames):
    frames = len(samples) // channels
    start = 0
    while start < frames and all(
        abs(samples[start * channels + c]) <= SILENCE for c in range(channels)
    ):
        start += 1
    body = samples[start * channels:]
    frames = len(body) // channels
    fade_frames = min(fade_frames, frames // 3)

    # out = body[fade:], whose last `fade` frames are body's tail fading out over its head fading in
    out = body[fade_frames * channels:]
    tail = (frames - 2 * fade_frames) * channels
    for i in range(fade_frames):
        t = (i + 0.5) / fade_frames * math.pi / 2
        fade_out, fade_in = math.cos(t), math.sin(t)
        for c in range(channels):
            k = i * channels + c
            out[tail + k] = out[tail + k] * fade_out + body[k] * fade_in
    return out, start


def main():
    for relative, fade in LOOPS.items():
        path = os.path.normpath(os.path.join(ROOT, relative))
        if not os.path.exists(path):
            print(f"missing  {relative}")
            continue
        rate, channels, tagged = probe(path)
        if tagged:
            print(f"skipped  {relative} (already seamless)")
            continue
        samples = decode(path, rate, channels)
        out, trimmed = make_seamless(samples, channels, int(fade * rate))
        encode(path, out, rate, channels)
        print(
            f"done     {relative}: trimmed {trimmed / rate * 1000:.0f} ms of silence, "
            f"{fade} s crossfade, {len(out) // channels / rate:.2f} s long"
        )


if __name__ == "__main__":
    sys.exit(main())
