"""Write the browser tab logo and the bookmark name from tab.json.

python3 tools/make_tab.py           write favicon.svg, favicon.ico, apple-touch-icon.png and the names in index.html
python3 tools/make_tab.py --check   change nothing; exit 1 if a file does not match tab.json

Needs Pillow.
"""
import html
import io
import json
import re
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SIZE = 16
HEX = re.compile(r"#[0-9a-fA-F]{6}")


def load():
    tab = json.loads((ROOT / "tab.json").read_text(encoding="utf-8"))
    rows, colors = tab["logo"], tab["colors"]
    if len(rows) != SIZE or any(len(row) != SIZE for row in rows):
        sys.exit(f"tab.json: logo must be {SIZE} rows of {SIZE} characters")
    unknown = set("".join(rows)) - set(colors) - {"."}
    if unknown:
        sys.exit(f"tab.json: no color for {sorted(unknown)}")
    for color in [*colors.values(), tab["home_screen_background"]]:
        if not HEX.fullmatch(color):
            sys.exit(f"tab.json: {color!r} is not a #rrggbb color")
    for key in ("bookmark_name", "home_screen_name"):
        if not tab[key].strip():
            sys.exit(f"tab.json: {key} is empty")
    return tab


def svg(tab):
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {SIZE} {SIZE}" shape-rendering="crispEdges">']
    for y, row in enumerate(tab["logo"]):
        for run in re.finditer(r"([^.])\1*", row):
            out.append(f'<path fill="{tab["colors"][run[1]]}" d="M{run.start()} {y}h{len(run[0])}v1H{run.start()}z"/>')
    return ("\n".join(out) + "\n</svg>\n").encode()


def picture(tab):
    image = Image.new("RGBA", (SIZE, SIZE))
    for y, row in enumerate(tab["logo"]):
        for x, key in enumerate(row):
            if key != ".":
                image.putpixel((x, y), tuple(bytes.fromhex(tab["colors"][key][1:])) + (255,))
    return image


def ico(tab):
    # Whole multiples of 16, so every logo pixel stays sharp.
    sizes = [picture(tab).resize((n, n), Image.NEAREST) for n in (48, 32, 16)]
    buffer = io.BytesIO()
    sizes[0].save(buffer, "ICO", sizes=[i.size for i in sizes], append_images=sizes[1:])
    return buffer.getvalue()


def touch_icon(tab):
    # iPhone fills transparent parts with black and rounds the corners, so this one has a ground and a margin.
    canvas = Image.new("RGB", (180, 180), tab["home_screen_background"])
    logo = picture(tab).resize((144, 144), Image.NEAREST)
    canvas.paste(logo, (18, 18), logo)
    buffer = io.BytesIO()
    canvas.save(buffer, "PNG")
    return buffer.getvalue()


def page(tab):
    text = (ROOT / "index.html").read_text(encoding="utf-8")
    name, short = html.escape(tab["bookmark_name"]), html.escape(tab["home_screen_name"])
    for pattern, line in (
        (r"<title>.*?</title>", f"<title>{name}</title>"),
        (r'<meta name="application-name" content="[^"]*">', f'<meta name="application-name" content="{short}">'),
        (r'<meta name="apple-mobile-web-app-title" content="[^"]*">', f'<meta name="apple-mobile-web-app-title" content="{short}">'),
    ):
        text, count = re.subn(pattern, lambda _: line, text)
        if count != 1:
            sys.exit(f"index.html: expected one match for {pattern}, found {count}")
    return text.encode()


def same(name, wanted):
    path = ROOT / name
    if not path.exists():
        return False
    have = path.read_bytes()
    if have == wanted:
        return True
    if not name.endswith((".png", ".ico")):
        return False
    # Another Pillow version may pack the same picture into different bytes.
    a, b = Image.open(io.BytesIO(have)), Image.open(io.BytesIO(wanted))
    if a.info.get("sizes") != b.info.get("sizes"):
        return False
    for size in sorted(a.info.get("sizes") or {a.size}):
        if name.endswith(".ico"):
            a.size = b.size = size
        if a.size != b.size or a.convert("RGBA").tobytes() != b.convert("RGBA").tobytes():
            return False
    return True


def main():
    tab = load()
    files = {
        "favicon.svg": svg(tab),
        "favicon.ico": ico(tab),
        "apple-touch-icon.png": touch_icon(tab),
        "index.html": page(tab),
    }
    stale = [name for name, data in files.items() if not same(name, data)]
    if "--check" in sys.argv[1:]:
        print("TAB CHECK: " + ("FAIL, run tools/make_tab.py: " + ", ".join(stale) if stale else "PASS"))
        sys.exit(bool(stale))
    for name in stale:
        (ROOT / name).write_bytes(files[name])
    print("written: " + (", ".join(stale) or "nothing, all up to date"))


if __name__ == "__main__":
    main()
