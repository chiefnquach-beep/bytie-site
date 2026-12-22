#!/usr/bin/env python3
"""Build the music folder for music.js from checked source recordings.

  python3 tools/make_music.py SOURCE_FOLDER COLLECTION_JSON OUT_FOLDER

SOURCE_FOLDER    the MP3s as downloaded from the mood-audio release, under their own file names
COLLECTION_JSON  that release's collection.json (it lists each file's SHA-256 and the CC0 dedication)
OUT_FOLDER       where the music folder is written: tracks.json and one folder per mood.
                 It must be new or empty; a README.md already there is left alone.

A mood is one of the collection's categories, except that every category with a single file here
goes into one mood, id "mix", name "Mix", placed last: with one track Skip would only play the same
song again.

What it does, in order:
  1. Checks collection.json against its own pinned SHA-256 and its CC0-1.0 dedication.
  2. Checks every source file it will use against the SHA-256 in collection.json.
     One file that fails stops the run before anything is written.
  3. Encodes each file to 128 kbps MP3 with ffmpeg, tags removed, named by the source's hash.
  4. Measures each encoded file into a level table: four levels (overall, low, middle, high)
     every 0.14 s, each one hex digit scaled to that track's own range. The table is written
     beside the MP3 under the same name with .json, and the player fetches it with the track.
  5. Writes tracks.json, the small list the page reads when it opens (moods, files, seconds,
     source ids and hashes, no level tables), and prints the data-moods line for the page.

A file listed in collection.json but absent from SOURCE_FOLDER is left out, so the folder is the
pick. Needs ffmpeg and ffprobe on the path and nothing beyond the standard library.
"""
import argparse
import array
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import sys

# mood-audio v0.1.0, the index 0xBreadguy/mood pins in tools/build_catalog.py.
PINNED_INDEX_SHA256 = "48d048bf7db4df8e7c29733221149e937034d729290ce378c9f047d47cdc9d92"
CC0_URL = "https://creativecommons.org/publicdomain/zero/1.0/"
RELEASES = "https://github.com/0xBreadguy/mood-audio/releases/tag/"
HOP = 0.14          # seconds per level step: about 7 a second, the comb's own pace
RATE = 11000        # analysis sample rate; HOP * RATE is a whole number of samples
SILENT_DB = -81.0   # digital silence says nothing about a track's range
ID_RE = re.compile(r"[a-z0-9][a-z0-9-]*")
FILE_RE = re.compile(r"[a-z0-9][a-z0-9-]*\.mp3")
MIX_ID, MIX_NAME = "mix", "Mix"
BANDS = ("[a]anull[f]", "[b]lowpass=f=200[l]", "[c]highpass=f=200,lowpass=f=2000[m]", "[d]highpass=f=2000[h]")


class Stop(Exception):
    pass


def sha256_of(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def run(cmd):
    p = subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if p.returncode != 0:
        raise Stop(f"{cmd[0]} failed: {p.stderr.decode('utf-8', 'replace').strip()[-400:]}")
    return p.stdout


def read_index(path, pin):
    with open(path, "rb") as f:
        raw = f.read()
    digest = hashlib.sha256(raw).hexdigest()
    if digest != pin:
        raise Stop(f"{path}: SHA-256 is {digest}, expected {pin}")
    index = json.loads(raw)
    if index.get("license") != "CC0-1.0" or index.get("licenseUrl") != CC0_URL:
        raise Stop(f"{path}: the recordings are not dedicated to CC0-1.0")
    cats = index.get("categories")
    if not isinstance(cats, dict) or not isinstance(index.get("tracks"), list):
        raise Stop(f"{path}: no categories or tracks")
    seen = set()
    for t in index["tracks"]:
        if (not isinstance(t, dict) or not FILE_RE.fullmatch(str(t.get("file")))
                or not re.fullmatch(r"[0-9a-f]{64}", str(t.get("sha256")))
                or t.get("category") not in cats or not ID_RE.fullmatch(str(t.get("category")))
                or t["file"] in seen):
            raise Stop(f"{path}: invalid track entry {t.get('id') if isinstance(t, dict) else t!r}")
        seen.add(t["file"])
    return index, digest


def plan_moods(categories, picked_categories):
    """Which mood each category's tracks go to, and the mood list in order.

    categories: {id: name} in the collection's order. picked_categories: one category id per picked
    track. A category with one track goes to the mix mood, which is listed last.
    """
    count = {}
    for c in picked_categories:
        count[c] = count.get(c, 0) + 1
    if count.get(MIX_ID, 0) > 1 and 1 in count.values():
        raise Stop(f"the collection has its own category {MIX_ID!r}: single tracks cannot be grouped under that id")
    mood_of = {c: (MIX_ID if n == 1 else c) for c, n in count.items()}
    moods = [{"id": k, "name": " ".join(str(v).split())[:24]} for k, v in categories.items() if mood_of.get(k) == k and k != MIX_ID]
    if MIX_ID in mood_of.values():
        moods.append({"id": MIX_ID, "name": MIX_NAME})
    for m in moods:
        if not m["name"] or "," in m["name"] or '"' in m["name"]:
            raise Stop(f"mood {m['id']}: the name {m['name']!r} cannot go in the page's data-moods line")
    return mood_of, moods


def encode(src, dst):
    run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", src, "-map", "0:a:0", "-map_metadata", "-1",
         "-fflags", "+bitexact", "-flags:a", "+bitexact", "-id3v2_version", "0",
         "-c:a", "libmp3lame", "-b:a", "128k", "-ar", "44100", dst])


def seconds_of(path):
    out = run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path])
    return round(float(out.decode().strip()), 2)


def percentile(values, p):
    return values[min(len(values) - 1, int(len(values) * p))]


def levels_of(path):
    """Four hex digits per step: overall, low, middle and high, 0 to f within the track's own range."""
    graph = (f"[0:a:0]aresample={RATE},aformat=sample_fmts=s16:channel_layouts=mono,asplit=4[a][b][c][d];"
             + ";".join(BANDS) + ";[f][l][m][h]amerge=inputs=4[o]")
    raw = run(["ffmpeg", "-nostdin", "-v", "error", "-i", path, "-filter_complex", graph,
               "-map", "[o]", "-f", "s16le", "-c:a", "pcm_s16le", "-"])
    pcm = array.array("h")
    pcm.frombytes(raw[:len(raw) // 8 * 8])
    if sys.byteorder == "big":
        pcm.byteswap()
    win = round(HOP * RATE) * 4
    steps = len(pcm) // win
    db = [[SILENT_DB - 3] * steps for _ in range(4)]
    for s in range(steps):
        for c in range(4):
            seg = pcm[s * win + c:(s + 1) * win:4]
            power = sum(x * x for x in seg) / len(seg) / (32768.0 * 32768.0)
            if power > 0:
                db[c][s] = max(-84.0, 10 * math.log10(power))
    out = [[0] * steps for _ in range(4)]
    for c in range(4):
        heard = sorted(v for v in db[c] if v > SILENT_DB)
        if len(heard) < 10:
            continue
        # The loud end is the 95th percentile, so one peak doesn't flatten the rest. The quiet end is
        # the 10th, held within 30 dB of the loud end and at least 6 dB below it.
        top = percentile(heard, 0.95)
        floor = min(max(percentile(heard, 0.10), top - 30), top - 6)
        for s in range(steps):
            out[c][s] = round(max(0.0, min(1.0, (db[c][s] - floor) / (top - floor))) * 15)
    return "".join("%x%x%x%x" % (out[0][s], out[1][s], out[2][s], out[3][s]) for s in range(steps))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("source")
    ap.add_argument("collection")
    ap.add_argument("out")
    ap.add_argument("--index-sha256", default=PINNED_INDEX_SHA256,
                    help="SHA-256 the collection.json must have (default: mood-audio v0.1.0)")
    a = ap.parse_args(argv)
    try:
        for tool in ("ffmpeg", "ffprobe"):
            if not shutil.which(tool):
                raise Stop(f"{tool} is not installed")
        index, digest = read_index(a.collection, a.index_sha256)
        picked = [t for t in index["tracks"] if os.path.isfile(os.path.join(a.source, t["file"]))]
        if not picked:
            raise Stop(f"{a.source}: none of the collection's files are here")
        for t in picked:        # every hash before any output
            got = sha256_of(os.path.join(a.source, t["file"]))
            if got != t["sha256"]:
                raise Stop(f"{t['file']}: SHA-256 is {got}, collection.json says {t['sha256']}. Nothing was written.")
        print(f"{len(picked)} of {len(index['tracks'])} files present, every SHA-256 matches")
        if os.path.exists(a.out) and [n for n in os.listdir(a.out) if n != "README.md"]:
            raise Stop(f"{a.out}: not empty. Give a new or empty folder (a README.md may stay).")
        mood_of, moods = plan_moods(index["categories"], [t["category"] for t in picked])
        tracks = []
        for t in picked:
            rel = f"{mood_of[t['category']]}/{t['sha256'][:16]}.mp3"
            dst = os.path.join(a.out, rel)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            encode(os.path.join(a.source, t["file"]), dst)
            levels = levels_of(dst)
            with open(dst[:-4] + ".json", "w", encoding="ascii") as f:
                json.dump({"hop": HOP, "levels": levels}, f, separators=(",", ":"))
                f.write("\n")
            tracks.append({"mood": mood_of[t["category"]], "file": rel, "seconds": seconds_of(dst),
                           "source": t.get("id") or t["file"], "sha256": t["sha256"]})
            print(f"  {rel}  {tracks[-1]['seconds']} s  {len(levels) // 4} steps")
        release = str(index.get("release", ""))
        doc = {
            "version": 2, "hop": HOP,
            "source": {"name": "mood-audio", "release": release, "page": RELEASES + release,
                       "indexSha256": digest, "license": "CC0-1.0", "licenseUrl": CC0_URL},
            "moods": moods, "tracks": tracks,
        }
        with open(os.path.join(a.out, "tracks.json"), "w", encoding="utf-8") as f:
            json.dump(doc, f, ensure_ascii=True, separators=(",", ":"))
            f.write("\n")
        print(f"wrote {os.path.join(a.out, 'tracks.json')}: {len(moods)} moods, {len(tracks)} tracks")
        print('data-moods="' + ",".join(f"{m['id']}:{m['name']}" for m in moods) + '"')
    except Stop as e:
        print(f"STOP: {e}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
