# music

The 19 recordings of mood-audio v0.1.0, re-encoded for the player in `music.js`.

- Source: https://github.com/0xBreadguy/mood-audio/releases/tag/v0.1.0
- Rights: the release dedicates every recording to the public domain under CC0 1.0 (https://creativecommons.org/publicdomain/zero/1.0/). Its `collection.json` says `"license": "CC0-1.0"`; the build stops if it does not.
- How they were made: generated with ACE-Step 1.5 Turbo, as the source's README says (`"model": "acestep-v15-turbo"` in `collection.json`).
- What is here: `tracks.json` (moods, files, seconds, each track's source id and the SHA-256 of the original file), and one folder per mood with a 128 kbps MP3 and its level table (`.json`, what the comb moves from) per track. Moods: Deep Focus 5 tracks, Terminal 5, Orbit 5, Mix 4. Mix holds the four source categories that have one recording each (Chillhop, Zen, Hybrid, Jazz Lounge), so that Skip always has another track to go to. Each file is named by the first 16 characters of its original's SHA-256. Titles and tags are not carried over.

Nothing in this folder is edited by hand, this file aside.

## Rebuild

Needs python3, ffmpeg and ffprobe.

1. Download the release's `collection.json` and its MP3s into one folder, under their own names.
2. Delete everything here except this file.
3. `python3 tools/make_music.py THAT_FOLDER THAT_FOLDER/collection.json music`

The tool checks `collection.json` against the SHA-256 pinned in the tool, then every MP3 against the SHA-256 in `collection.json`, and writes nothing if one differs. A file left out of the folder is left out of the build. It prints the `data-moods` line that goes in `index.html`.

The Mix folder was first made on 2026-12-22 by moving the four files and their level tables out of their category folders, not by encoding again: every MP3 and level table is byte for byte what the first build wrote. A rebuild writes the same layout.
