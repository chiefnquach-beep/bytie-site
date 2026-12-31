// Browser test for music.js on the page itself.
//   node tools/test_music.mjs
// Needs playwright with Chromium, ffmpeg and python3. It copies the site to /tmp/music-test/site,
// makes short test tones there with ffmpeg (no music is downloaded, nothing is written to the repo),
// runs them through tools/make_music.py, serves the copy on 127.0.0.1 and drives it. Then one pass
// over the repo as it is, with the real music folder: every mood plays a track and the comb moves.
// Screenshots go to /tmp/music-shots2. Traces are off.
//   node tools/test_music.mjs --only flows,layout     runs the named parts alone
//   parts: flows press faults review motion layout message frames shots real
// The test tones mirror the real folder: three moods with three tones each and four categories with
// one tone each, which the tool groups into Mix. Tests of the 10 s and 20 s limits run with every
// timer of 5 s or more cut to a tenth (opts.fast), so a limit is waited out in 1 or 2 s.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORK = '/tmp/music-test';
const SITE = path.join(WORK, 'site');
const SHOTS = '/tmp/music-shots2';
const MOODS = { 'deep-focus': 'Deep Focus', terminal: 'Terminal', orbit: 'Orbit', chillhop: 'Chillhop', 'asian-lofi': 'Zen', hybrid: 'Hybrid', jazzhop: 'Jazz Lounge' };
const SINGLE = ['chillhop', 'asian-lofi', 'hybrid', 'jazzhop'];   // one tone each: the tool must group them into Mix
const ONLY = (() => { const i = process.argv.indexOf('--only'); return i > 0 && process.argv[i + 1] ? process.argv[i + 1].split(',') : null; })();
const SIZES = { phone: { width: 390, height: 844, deviceScaleFactor: 2, hasTouch: true, isMobile: true }, desktop: { width: 1440, height: 900, deviceScaleFactor: 1 } };

let failed = 0;
const lines = [];
function say(s) { lines.push(s); console.log(s); }
function check(name, ok, detail) { if (!ok) failed++; say(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? '  [' + detail + ']' : ''}`); }

// ---- fixtures: tones, a collection.json for them, then the real tool ----
function build() {
  fs.rmSync(WORK, { recursive: true, force: true });
  const src = path.join(WORK, 'source');
  fs.mkdirSync(src, { recursive: true });
  const tracks = [];
  let n = 0;
  for (const mood of Object.keys(MOODS)) {
    for (let k = 0; k < (SINGLE.includes(mood) ? 1 : 3); k++) {
      const file = `tone-${mood}-${k}.mp3`, out = path.join(src, file);
      const hz = 180 + 37 * n++, secs = mood === 'orbit' ? 14 : 3;
      execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=${secs}`,
        '-af', `tremolo=f=${1.5 + k}:d=0.9,volume=0.25`, '-c:a', 'libmp3lame', '-b:a', '64k', out]);
      const raw = fs.readFileSync(out);
      tracks.push({ id: 'test:' + file.slice(0, -4), category: mood, title: 'Test tone', file, seconds: secs, size: raw.length, sha256: createHash('sha256').update(raw).digest('hex') });
    }
  }
  const index = JSON.stringify({ version: 1, release: 'test', creator: 'test tones', license: 'CC-BY-4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/', categories: MOODS, tracks });
  fs.writeFileSync(path.join(WORK, 'collection.json'), index);
  const pin = createHash('sha256').update(index).digest('hex');
  const tool = path.join(REPO, 'tools', 'make_music.py');
  // A source file that does not match its hash must stop the run with nothing written.
  const bad = path.join(WORK, 'bad-source');
  fs.cpSync(src, bad, { recursive: true });
  fs.appendFileSync(path.join(bad, tracks[4].file), 'x');
  let stopped = false, stopText = '';
  try { execFileSync('python3', [tool, bad, path.join(WORK, 'collection.json'), path.join(WORK, 'bad-out'), '--index-sha256', pin], { stdio: 'pipe' }); }
  catch (e) { stopped = e.status === 1; stopText = String(e.stderr).trim(); }
  check('make_music.py stops on a file that fails its SHA-256, nothing written', stopped && !fs.existsSync(path.join(WORK, 'bad-out')), stopText.slice(0, 60));
  let pinned = false;
  try { execFileSync('python3', [tool, src, path.join(WORK, 'collection.json'), path.join(WORK, 'bad-out')], { stdio: 'pipe' }); }
  catch (e) { pinned = e.status === 1; }
  check('make_music.py refuses a collection.json that is not the pinned one', pinned);
  fs.mkdirSync(SITE, { recursive: true });
  for (const f of ['index.html', 'style.css', 'bg.js', 'waitlist.js', 'music.js', 'fonts', 'privacy']) fs.cpSync(path.join(REPO, f), path.join(SITE, f), { recursive: true });
  execFileSync('python3', [tool, src, path.join(WORK, 'collection.json'), path.join(SITE, 'music'), '--index-sha256', pin], { stdio: 'pipe' });
  const made = JSON.parse(fs.readFileSync(path.join(SITE, 'music', 'tracks.json'), 'utf8'));
  check('make_music.py takes a collection under another licence and records that licence', made.source.license === 'CC-BY-4.0' && made.source.licenseUrl === 'https://creativecommons.org/licenses/by/4.0/', made.source.license);
  const table = (t) => { try { return JSON.parse(fs.readFileSync(path.join(SITE, 'music', t.file.replace(/\.mp3$/, '.json')), 'utf8')).levels; } catch (e) { return ''; } };
  check('make_music.py wrote tracks.json with 4 moods, 13 tracks and the source hash for each, and a level table in a file of its own per track',
    made.moods.length === 4 && made.tracks.length === 13 && made.tracks.every((t) => /^[0-9a-f]{64}$/.test(t.sha256) && fs.existsSync(path.join(SITE, 'music', t.file)) && /^[0-9a-f]{80,}$/.test(table(t))));
  const per = (id) => made.tracks.filter((t) => t.mood === id).length;
  const mixed = made.tracks.filter((t) => t.mood === 'mix');
  check('fix 7: make_music.py groups every category that has one track into the mood mix, named Mix, placed last; no mood is left with one track',
    made.moods.map((m) => `${m.id}:${m.name}`).join(',') === 'deep-focus:Deep Focus,terminal:Terminal,orbit:Orbit,mix:Mix' && per('mix') === 4 && made.moods.every((m) => per(m.id) >= 2)
    && mixed.every((t) => t.file.startsWith('mix/') && SINGLE.some((c) => t.source.includes(c))) && !SINGLE.some((c) => fs.existsSync(path.join(SITE, 'music', c))),
    made.moods.map((m) => `${m.id} ${per(m.id)}`).join(', '));
  const listSize = fs.statSync(path.join(SITE, 'music', 'tracks.json')).size;
  check('tracks.json is a small list with no level tables in it', made.tracks.every((t) => !('levels' in t)) && listSize < 8000, `${listSize} bytes`);
}

// ---- a plain static server with byte ranges ----
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.txt': 'text/plain' };
function serve(root = SITE) {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const file = path.join(root, path.normalize(p));
    if (!file.startsWith(root + path.sep) || p.includes('/.') || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('not found'); return; }
    // server.cut = { bytes }: the first MP3 asked for after that is sent only up to that byte and the
    // connection is then left open, as a download that ran dry.
    const cut = server.cut && p.endsWith('.mp3') && (server.cut.path === p || !server.cut.path) ? server.cut : null;
    if (cut) cut.path = p;
    const size = fs.statSync(file).size, head = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (m && (m[1] || m[2])) {
      const start = m[1] ? +m[1] : Math.max(0, size - +m[2]), end = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
      res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
      if (cut) { if (start < cut.bytes) fs.createReadStream(file, { start, end: Math.min(end, cut.bytes - 1) }).pipe(res, { end: false }); else res.flushHeaders(); }
      else fs.createReadStream(file, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { ...head, 'Content-Length': size });
      if (cut) fs.createReadStream(file, { start: 0, end: Math.min(size, cut.bytes) - 1 }).pipe(res, { end: false });
      else fs.createReadStream(file).pipe(res);
    }
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

// ---- helpers on a page ----
const state = (page) => page.locator('.bm').getAttribute('data-state');
const waitState = (page, st, ms = 8000) => page.waitForFunction((s) => document.querySelector('.bm')?.getAttribute('data-state') === s, st, { timeout: ms }).then(() => true, () => false);
const src = (page) => page.evaluate(() => { const a = document.querySelector('.bm audio'); return a.getAttribute('src') ? new URL(a.src).pathname : ''; });
const shape = (page) => page.evaluate(() => {     // the comb as a silhouette: where anything is drawn, colour ignored
  const c = document.querySelector('.bm-comb'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let s = ''; for (let i = 3; i < d.length; i += 4) s += d[i] > 40 ? '1' : '0'; return s;
});
const pixels = (page) => page.evaluate(() => document.querySelector('.bm-comb').toDataURL());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function open(browser, base, size, opts = {}) {
  const { width, height, ...device } = size;
  const context = await browser.newContext({ viewport: { width, height }, ...device, reducedMotion: opts.reduced ? 'reduce' : 'no-preference' });
  const page = await context.newPage();
  // log.list: requests for tracks.json. log.levels: level tables. log.mp3: audio. log.music: all three.
  const log = { all: [], music: [], mp3: [], list: [], levels: [], gaveUp: [], listed: 0, problems: [] };
  page.on('request', (r) => {
    const u = new URL(r.url());
    log.all.push(u.origin + u.pathname);
    if (u.pathname.startsWith('/music/')) log.music.push(u.pathname);
    if (u.pathname.endsWith('.mp3') || r.resourceType() === 'media') log.mp3.push(u.pathname);
    else if (u.pathname.endsWith('/tracks.json')) log.list.push(u.pathname);
    else if (u.pathname.startsWith('/music/') && u.pathname.endsWith('.json')) log.levels.push(u.pathname);
  });
  page.on('requestfinished', (r) => { if (new URL(r.url()).pathname.endsWith('/tracks.json')) log.listed++; });
  page.on('requestfailed', (r) => { const u = new URL(r.url()).pathname; log.gaveUp.push(u); if (u.endsWith('/tracks.json')) log.listed++; });
  // opts.fast: every timer of 5 s or more runs in a tenth of its time (the player's 10 s and 20 s limits).
  if (opts.fast) await page.addInitScript(() => { const st = window.setTimeout; window.setTimeout = (fn, ms, ...a) => st(fn, ms >= 5000 ? ms / 10 : ms, ...a); });
  // Before any page script: note every play() and whether it ran before a click handler returned.
  await page.addInitScript(() => {
    window.__press = 0; window.__plays = []; window.__ms = {};
    // The lock screen's keys: keep the handlers the page gives the media session, so a test can press one.
    if (navigator.mediaSession) { const set = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession); navigator.mediaSession.setActionHandler = (a, f) => { window.__ms[a] = f; return set(a, f); }; }
    const add = EventTarget.prototype.addEventListener, rem = EventTarget.prototype.removeEventListener, wrapped = new WeakMap();
    EventTarget.prototype.addEventListener = function (type, fn, o) {
      if (type !== 'click' || typeof fn !== 'function') return add.call(this, type, fn, o);
      let w = wrapped.get(fn);
      if (!w) { w = function (ev) { window.__press++; try { return fn.call(this, ev); } finally { window.__press--; } }; wrapped.set(fn, w); }
      return add.call(this, type, w, o);
    };
    EventTarget.prototype.removeEventListener = function (type, fn, o) { return rem.call(this, type, (type === 'click' && wrapped.get(fn)) || fn, o); };
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      window.__plays.push({ inPress: window.__press > 0, src: this.getAttribute('src') ? new URL(this.src).pathname : '' });
      return play.apply(this, arguments);
    };
  });
  page.on('console', (m) => { if (m.type() === 'error' && !opts.quiet) log.problems.push(m.text()); });
  page.on('pageerror', (e) => log.problems.push(String(e)));
  if (opts.route) await opts.route(page);
  await page.goto(base + '/', { waitUntil: 'load' });
  await page.evaluate(() => { window.cspHits = []; document.addEventListener('securitypolicyviolation', (e) => window.cspHits.push(e.violatedDirective + ' ' + e.blockedURI)); });
  if (!opts.absent) await page.waitForSelector('.bm-key');
  // The page reads tracks.json as it opens. Wait until that has come back (or failed), unless told not to.
  if (!opts.absent && !opts.noList) { for (let i = 0; i < 100 && !log.listed; i++) await sleep(30); await sleep(80); }
  return { context, page, log };
}
const uniq = (a) => [...new Set(a)];

async function flows(browser, base, label, size) {
  const origin = new URL(base).origin;
  const { context, page, log } = await open(browser, base, size);
  const T = (s) => `${label}: ${s}`;

  await sleep(1200);
  const a0 = await page.evaluate(() => { const a = document.querySelectorAll('audio'); return { n: a.length, preload: a[0].getAttribute('preload'), src: a[0].getAttribute('src'), ctx: !!(window.AudioContext && 0) }; });
  check(T('at load the only request under music/ is tracks.json, once: no audio, no level table'), log.mp3.length === 0 && log.levels.length === 0 && log.list.length === 1 && log.music.length === 1, `${log.all.length} requests, under music/: ${log.music.join(' ') || 'none'}`);
  check(T('one audio element, preload none, no source'), a0.n === 1 && a0.preload === 'none' && a0.src === null);
  check(T('resting state is stopped; the mood list is there before any fetch'), await state(page) === 'stopped' && await page.locator('.bm-mood').count() === 4);
  const box = await page.locator('.bm-key').boundingBox(), obox = await page.locator('.bm-open').boundingBox();
  check(T('both keys are at least 44 px'), Math.min(box.width, box.height, obox.width, obox.height) >= 44, `${box.width}x${box.height}, ${obox.width}x${obox.height}`);
  check(T('the key has a name and a state for screen readers'), await page.locator('.bm-key').getAttribute('aria-label') === 'Play music' && (await page.locator('.bm-sr').textContent()) === 'Stopped' && await page.locator('.bm-sr').getAttribute('role') === 'status');

  // play
  await page.locator('.bm-key').click();
  const p0 = await page.evaluate(() => window.__plays[0] || null);
  check(T('play: play() was called before the click handler returned, with the source set'), !!p0 && p0.inPress && /^\/music\/deep-focus\/[0-9a-f]+\.mp3$/.test(p0.src), JSON.stringify(p0));
  check(T('play: a press loads then plays'), await waitState(page, 'playing'));
  const first = await src(page);
  await sleep(400);
  const run1 = await page.evaluate(() => { const a = document.querySelector('.bm audio'); return { paused: a.paused, t: a.currentTime }; });
  check(T('play: sound is running; one tracks.json, one track and that track\'s level table fetched'), !run1.paused && run1.t > 0 && uniq(log.mp3).length === 1 && log.list.length === 1 && log.levels.length === 1 && log.levels[0] === first.replace(/\.mp3$/, '.json'), `t=${run1.t.toFixed(2)} ${first} ${log.levels.join(' ')}`);
  check(T('play: the key now says Pause music, state says the mood'), await page.locator('.bm-key').getAttribute('aria-label') === 'Pause music' && (await page.locator('.bm-sr').textContent()) === 'Playing Deep Focus');
  const media = await page.evaluate(() => ({ title: navigator.mediaSession.metadata && navigator.mediaSession.metadata.title, st: navigator.mediaSession.playbackState }));
  check(T('media session is titled with the mood name'), media.title === 'Deep Focus' && media.st === 'playing', JSON.stringify(media));

  // pause, resume
  await page.locator('.bm-key').click();
  check(T('pause: a press pauses'), await waitState(page, 'paused') && await page.evaluate(() => document.querySelector('.bm audio').paused));
  await page.locator('.bm-key').click();
  check(T('pause: the next press goes on with the same track, no new fetch'), await waitState(page, 'playing') && await src(page) === first && uniq(log.mp3).length === 1);

  // panel
  await page.locator('.bm-open').click();
  const p1 = await page.evaluate(() => ({ hidden: document.querySelector('.bm-panel').hidden, role: document.querySelector('.bm-panel').getAttribute('role'), name: document.querySelector('.bm-panel').getAttribute('aria-label'),
    exp: document.querySelector('.bm-open').getAttribute('aria-expanded'), list: document.querySelector('.bm-moods').getAttribute('role'),
    sel: [...document.querySelectorAll('.bm-mood[aria-selected=true]')].map((e) => e.textContent), focus: document.activeElement.textContent, focusRole: document.activeElement.getAttribute('role') }));
  check(T('panel: opens as a named dialog with a listbox, current mood marked and focused'), !p1.hidden && p1.role === 'dialog' && p1.name === 'Music' && p1.exp === 'true' && p1.list === 'listbox' && p1.sel.join() === 'Deep Focus' && p1.focus === 'Deep Focus' && p1.focusRole === 'option', JSON.stringify(p1));
  const pb = await page.locator('.bm-panel').boundingBox(), vp = page.viewportSize();
  check(T('window is the size under test'), await page.evaluate(() => innerWidth) === size.width);
  check(T('panel: fits inside the window'), pb.x >= 0 && pb.y >= 0 && pb.x + pb.width <= vp.width && pb.y + pb.height <= vp.height, `${Math.round(pb.width)}x${Math.round(pb.height)} at ${Math.round(pb.x)},${Math.round(pb.y)}`);
  const small = await page.evaluate(() => [...document.querySelectorAll('.bm-mood,.bm-btn')].filter((e) => e.getBoundingClientRect().height < 44).length);
  check(T('panel: every row and key is at least 44 px tall'), small === 0);
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
  check(T('panel: arrow keys move through the moods'), await page.evaluate(() => document.activeElement.textContent) === 'Orbit');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Escape');
  check(T('panel: Escape closes it and focus returns to the key'), await page.evaluate(() => document.querySelector('.bm-panel').hidden && document.activeElement === document.querySelector('.bm-open') && document.querySelector('.bm-open').getAttribute('aria-expanded') === 'false'));
  await page.keyboard.press('Enter');
  check(T('panel: the key opens it from the keyboard'), await page.evaluate(() => !document.querySelector('.bm-panel').hidden));
  await page.mouse.click(20, 20);
  await sleep(50);
  check(T('panel: an outside press closes it and focus returns to the key'), await page.evaluate(() => document.querySelector('.bm-panel').hidden && document.activeElement === document.querySelector('.bm-open')));

  // skip, back
  await page.locator('.bm-open').click();
  check(T('back: nothing earlier, so Back is marked unavailable'), await page.locator('.bm-btn', { hasText: 'Back' }).getAttribute('aria-disabled') === 'true');
  await page.locator('.bm-btn', { hasText: 'Skip' }).click();
  await waitState(page, 'loading', 1000);
  const okSkip = await waitState(page, 'playing');
  const second = await src(page);
  check(T('skip: plays another track of the same mood'), okSkip && second !== first && second.startsWith('/music/deep-focus/'), second);
  await page.locator('.bm-btn', { hasText: 'Back' }).click();
  await waitState(page, 'loading', 1000);
  check(T('back: returns to the track heard before'), await waitState(page, 'playing') && await src(page) === first);
  // quick skips: five presses, two loads at most (the first press at once, the rest settle into one);
  // none of the passed-over tracks joins the way back
  await page.locator('.bm-btn', { hasText: 'Skip' }).click();   // forward again to `second`
  await waitState(page, 'loading', 1000); await waitState(page, 'playing');
  const heard = await src(page);
  await sleep(500);                                             // heard for longer than the settle pause
  const before = await page.evaluate(() => { window.loads = []; document.querySelector('.bm audio').addEventListener('loadstart', (e) => window.loads.push(new URL(e.target.src).pathname)); return window.__plays.length; });
  for (let i = 0; i < 5; i++) await page.locator('.bm-btn', { hasText: 'Skip' }).click({ delay: 0 });
  await sleep(450);
  await waitState(page, 'playing');
  await sleep(400);
  const burst = await page.evaluate(() => window.loads), ends = await src(page);
  check(T('fix 6: five quick skips start two loads at most and end on one track, playing'), burst.length >= 1 && burst.length <= 2 && await state(page) === 'playing' && ends === burst[burst.length - 1] && await page.evaluate(() => !document.querySelector('.bm audio').paused), `${burst.length} loads started`);
  const calls = await page.evaluate((n) => window.__plays.slice(n), before);
  check(T('fix 6: the first skip of the run calls play() inside its handler with the new source; the presses after it settle into one later load'), calls.length === burst.length && calls[0].inPress && calls[0].src !== heard && calls.slice(1).every((x) => !x.inPress), JSON.stringify(calls.map((x) => x.inPress)));
  await page.locator('.bm-btn', { hasText: 'Back' }).click();
  await waitState(page, 'loading', 1000); await waitState(page, 'playing');
  check(T('quick skips: Back goes to the last track actually heard'), await src(page) === heard, `${await src(page)} vs ${heard}`);

  // mood
  await page.locator('.bm-mood', { hasText: 'Terminal' }).click();
  await waitState(page, 'loading', 1000);
  const okMood = await waitState(page, 'playing');
  const m1 = await page.evaluate(() => ({ sel: [...document.querySelectorAll('.bm-mood[aria-selected=true]')].map((e) => e.textContent).join(), title: navigator.mediaSession.metadata.title, sr: document.querySelector('.bm-sr').textContent }));
  check(T('mood: picking one plays it, marks it and retitles the media session'), okMood && (await src(page)).startsWith('/music/terminal/') && m1.sel === 'Terminal' && m1.title === 'Terminal' && m1.sr === 'Playing Terminal', JSON.stringify(m1));
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  await sleep(350);
  check(T('mood: arrows and Enter pick another one'), await waitState(page, 'playing') && (await src(page)).startsWith('/music/mix/') && (await page.locator('.bm-sr').textContent()) === 'Playing Mix');

  // fix 7: Mix holds the four single tracks, so Skip there goes to another track
  const x1 = await src(page);
  await sleep(350);
  await page.locator('.bm-btn', { hasText: 'Skip' }).click();
  await sleep(100);
  const okMix = await waitState(page, 'playing'), x2 = await src(page);
  check(T('fix 7: Skip in Mix plays a different track of Mix'), okMix && x2 !== x1 && x2.startsWith('/music/mix/'), `${x1} -> ${x2}`);

  // end of track (the tones are 3 s long)
  const t1 = await src(page);
  const moved = await page.waitForFunction((was) => { const a = document.querySelector('.bm audio'); return new URL(a.src).pathname !== was && !a.paused && a.currentTime > 0.2; }, t1, { timeout: 9000 }).then(() => true, () => false);
  check(T('end of track: the next one of the mood starts by itself'), moved && (await src(page)).startsWith('/music/mix/') && await state(page) === 'playing', `${t1} -> ${await src(page)}`);
  await page.keyboard.press('Escape');

  // nothing left the origin, nothing stored
  const away = uniq(log.all.filter((u) => !u.startsWith(origin)));
  check(T('no request left the page origin'), away.length === 0, away.join(' ') || `${log.all.length} requests, all ${origin}`);
  const kept = await page.evaluate(() => ({ ls: localStorage.length, ss: sessionStorage.length, ck: document.cookie, csp: window.cspHits }));
  check(T('no storage, no cookies, no CSP block, no page errors'), kept.ls === 0 && kept.ss === 0 && kept.ck === '' && kept.csp.length === 0 && log.problems.length === 0, JSON.stringify(kept) + ' ' + log.problems.join(' | '));
  await context.close();
}

// The first press of each control, on a fresh page each time: play() must run inside the click handler.
async function press(browser, base, label, size) {
  const T = (s) => `${label}: ${s}`;
  const ways = [
    ['the comb key', 'deep-focus', async (page) => { await page.locator('.bm-key').click(); }],
    ['Play in the panel', 'deep-focus', async (page) => { await page.locator('.bm-open').click(); await page.locator('.bm-btn', { hasText: 'Play' }).click(); }],
    ['Skip', 'deep-focus', async (page) => { await page.locator('.bm-open').click(); await page.locator('.bm-btn', { hasText: 'Skip' }).click(); }],
    ['a mood pick', 'mix', async (page) => { await page.locator('.bm-open').click(); await page.locator('.bm-mood', { hasText: 'Mix' }).click(); }],
  ];
  for (const [name, mood, act] of ways) {
    const s = await open(browser, base, size);
    const before = await s.page.evaluate(() => ({ plays: window.__plays.length, src: document.querySelector('.bm audio').getAttribute('src') }));
    await act(s.page);
    const plays = await s.page.evaluate(() => window.__plays.slice());
    const ok = await waitState(s.page, 'playing');
    await sleep(300);
    const after = await s.page.evaluate(() => { const a = document.querySelector('.bm audio'); return { paused: a.paused, t: a.currentTime }; });
    check(T(`first press, ${name}: the source is set and play() is called before the click handler returns, then it plays`),
      before.plays === 0 && before.src === null && plays.length === 1 && plays[0].inPress && plays[0].src.startsWith(`/music/${mood}/`) && ok && !after.paused && after.t > 0
      && uniq(s.log.mp3).length === 1 && s.log.list.length === 1 && s.log.problems.length === 0,
      `${JSON.stringify(plays)} ${uniq(s.log.mp3).length} track requested ${s.log.problems.join(' | ')}`);
    await s.context.close();
  }
  // the press comes before tracks.json has arrived: the old path, play() after the wait
  let hold = true;
  const s = await open(browser, base, size, { noList: true, route: (page) => page.route('**/tracks.json', async (r) => { while (hold) await sleep(30); await r.continue().catch(() => {}); }) });
  await s.page.locator('.bm-key').click();
  await sleep(250);
  const waiting = await s.page.evaluate(() => ({ st: document.querySelector('.bm').getAttribute('data-state'), plays: window.__plays.length }));
  hold = false;
  const ok = await waitState(s.page, 'playing');
  const plays = await s.page.evaluate(() => window.__plays.slice());
  check(T('first press before tracks.json has arrived: it waits as before, asks for the list once, then plays'),
    waiting.st === 'loading' && waiting.plays === 0 && ok && plays.length === 1 && !plays[0].inPress && s.log.list.length === 1 && uniq(s.log.mp3).length === 1, `${JSON.stringify(waiting)} ${JSON.stringify(plays)} ${s.log.list.length} list request`);
  await s.context.close();
}

async function faults(browser, base, label, size) {
  const T = (s) => `${label}: ${s}`;
  // one broken track, then a good one
  let n = 0;
  let s = await open(browser, base, size, { quiet: true, route: (page) => page.route('**/*.mp3', (r) => (n++ === 0 ? r.fulfill({ status: 404, body: 'gone' }) : r.continue())) });
  await s.page.locator('.bm-key').click();
  check(T('failed load: one broken track is passed over and the next plays'), await waitState(s.page, 'playing') && uniq(s.log.mp3).length === 2, uniq(s.log.mp3).join(' '));
  await s.context.close();
  // two broken in a row
  s = await open(browser, base, size, { quiet: true, route: (page) => page.route('**/*.mp3', (r) => r.fulfill({ status: 404, body: 'gone' })) });
  await s.page.locator('.bm-key').click();
  const stopped = await waitState(s.page, 'failed');
  await sleep(600);
  const f = await s.page.evaluate(() => ({ msg: document.querySelector('.bm-msg').textContent, shown: document.querySelector('.bm-msg').getBoundingClientRect().height > 20, role: document.querySelector('.bm-msg').getAttribute('role'), label: document.querySelector('.bm-key').getAttribute('aria-label') }));
  check(T('failed load: two broken tracks in a row, two different ones, stop with a plain message'), stopped && f.shown && f.msg === 'Two tracks failed to load. Music stopped.' && f.role === 'status' && f.label === 'Play music' && s.log.mp3.length === 2 && uniq(s.log.mp3).length === 2, `${JSON.stringify(f)} ${s.log.mp3.length} requests`);
  await s.context.close();
  // no tracks.json
  s = await open(browser, base, size, { quiet: true, route: (page) => page.route('**/tracks.json', (r) => r.fulfill({ status: 404, body: 'gone' })) });
  await s.page.locator('.bm-key').click();
  check(T('failed load: a missing tracks.json says so and fetches no audio'), await waitState(s.page, 'failed') && await s.page.locator('.bm-msg').textContent() === 'Music could not load.' && s.log.mp3.length === 0);
  await s.context.close();
  // tracks.json fails as the page opens, then is there on the press
  let asked = 0;
  s = await open(browser, base, size, { quiet: true, route: (page) => page.route('**/tracks.json', (r) => (asked++ === 0 ? r.abort() : r.continue())) });
  await sleep(300);
  const quiet = await s.page.evaluate(() => document.querySelector('.bm').getAttribute('data-state') === 'stopped' && document.querySelector('.bm-msg').textContent === '');
  await s.page.locator('.bm-key').click();
  check(T('failed load: a tracks.json that failed as the page opened shows nothing, and the press asks again and plays'), quiet && await waitState(s.page, 'playing') && s.log.list.length === 2 && uniq(s.log.mp3).length === 1, `${s.log.list.length} requests for tracks.json`);
  await s.context.close();
  // offline before the first press, then back online
  s = await open(browser, base, size, { quiet: true });
  await s.context.setOffline(true);
  await s.page.locator('.bm-key').click();
  const off = await waitState(s.page, 'offline', 3000);
  check(T('offline: a press says so and fetches nothing'), off && await s.page.locator('.bm-msg').textContent() === 'No connection. Music is off.' && s.log.mp3.length === 0 && s.log.levels.length === 0 && s.log.list.length === 1);
  check(T('offline: the rest of the page is unchanged'), await s.page.evaluate(() => !!document.querySelector('#waitlist button') && document.querySelector('h1').textContent === 'Learn / Prove / Build'));
  await s.context.setOffline(false);
  check(T('offline: back online it rests, and does not start by itself'), await waitState(s.page, 'stopped', 3000) && s.log.mp3.length === 0 && s.log.levels.length === 0);
  await s.page.locator('.bm-key').click();
  check(T('offline: the next press plays'), await waitState(s.page, 'playing'));
  // offline while playing: the next track cannot load
  await s.context.setOffline(true);
  await s.page.locator('.bm-open').click();
  await s.page.locator('.bm-btn', { hasText: 'Skip' }).click();
  check(T('offline: a skip without a connection says so'), await waitState(s.page, 'offline', 3000) && await s.page.evaluate(() => document.querySelector('.bm audio').paused));
  await s.context.close();
}

// ---- the reviewer's cases, fixes 1 to 4, 6 and 8 (5 is the part "message", 7 is in the build and in flows) ----
async function review(browser, base, server) {
  const size = SIZES.desktop;
  const label = (page) => page.locator('.bm-key').getAttribute('aria-label');
  const audioPaused = (page) => page.evaluate(() => document.querySelector('.bm audio').paused);
  const msgText = (page) => page.locator('.bm-msg').textContent();
  // Hold back the first MP3 the page asks for until `gate.open` is set; `gate.as` says how it is answered.
  const holdFirst = (gate) => (page) => page.route('**/*.mp3', async (r) => {
    const u = new URL(r.request().url()).pathname;
    if (!gate.path) gate.path = u;
    if (u !== gate.path) { await r.continue().catch(() => {}); return; }
    while (!gate.open) await sleep(30);
    if (gate.as === 404) await r.fulfill({ status: 404, body: 'gone' }).catch(() => {}); else if (gate.as !== 'never') await r.continue().catch(() => {});
  });

  // fix 1: play, pause, play on a track that is slow to arrive
  let gate = { open: false, as: 'ok' };
  let s = await open(browser, base, size, { quiet: true, route: holdFirst(gate) });
  await s.page.locator('.bm-key').click();
  await waitState(s.page, 'loading', 1000);
  await s.page.locator('.bm-key').click();
  const rested = await state(s.page);
  await s.page.locator('.bm-key').click();
  const a = { st: await state(s.page), key: await label(s.page), sr: await s.page.locator('.bm-sr').textContent() };
  check('fix 1: play, pause, play on a slow track shows loading at once, and the key says Pause music', rested === 'paused' && a.st === 'loading' && a.key === 'Pause music' && a.sr === 'Loading', `after pause ${rested}; after play ${JSON.stringify(a)}`);
  await s.page.locator('.bm-key').click();
  const b = { st: await state(s.page), key: await label(s.page) };
  gate.open = true;
  await sleep(900);
  const c = { st: await state(s.page), paused: await audioPaused(s.page) };
  check('fix 1: one more press cancels it: paused, and it stays silent when the track arrives (a double press on a paused player does not leave it playing)', b.st === 'paused' && b.key === 'Play music' && c.st === 'paused' && c.paused && uniq(s.log.mp3).length === 1, `${JSON.stringify(b)} then ${JSON.stringify(c)}`);
  await s.page.locator('.bm-key').click();
  check('fix 1: the press after that plays the same track', await waitState(s.page, 'playing') && await src(s.page) === gate.path && uniq(s.log.mp3).length === 1);
  await s.context.close();

  // two presses handed over back to back on a paused player, with the track already there
  s = await open(browser, base, size, { quiet: true });
  await s.page.locator('.bm-key').click(); await waitState(s.page, 'playing');
  let wrong = 0;
  for (let i = 0; i < 20; i++) {
    if (await state(s.page) === 'playing') await s.page.locator('.bm-key').click();
    await waitState(s.page, 'paused', 1000);
    await s.page.locator('.bm-key').dblclick();
    await sleep(250);
    if (await state(s.page) !== 'paused' || !(await audioPaused(s.page))) wrong++;
  }
  check('round 2: two presses back to back on a paused player end paused and silent, 20 times', wrong === 0, `${wrong} wrong`);
  await s.page.locator('.bm-key').click();
  check('round 2: one press after that plays', await waitState(s.page, 'playing', 2000) && !(await audioPaused(s.page)));
  await s.context.close();

  gate = { open: false, as: 404 };
  s = await open(browser, base, size, { quiet: true, route: holdFirst(gate) });
  await s.page.locator('.bm-key').click(); await waitState(s.page, 'loading', 1000);
  await s.page.locator('.bm-key').click(); await s.page.locator('.bm-key').click();
  gate.open = true;
  const moved = await s.page.waitForFunction((was) => { const a = document.querySelector('.bm audio'); return document.querySelector('.bm').getAttribute('data-state') === 'playing' && a.getAttribute('src') && new URL(a.src).pathname !== was; }, gate.path, { timeout: 6000 }).then(() => true, () => false);
  check('fix 1: a resumed track that then fails with 404 is reported: it is passed over and the next one plays', moved && uniq(s.log.mp3).length === 2, `state ${await state(s.page)}, ${uniq(s.log.mp3).length} tracks asked for`);
  await s.context.close();

  gate = { open: false, as: 'never' };
  s = await open(browser, base, size, { quiet: true, fast: true, route: holdFirst(gate) });
  await s.page.locator('.bm-key').click(); await waitState(s.page, 'loading', 1000);
  await s.page.locator('.bm-key').click(); await s.page.locator('.bm-key').click();
  const timed = await s.page.waitForFunction((was) => { const a = document.querySelector('.bm audio'); return document.querySelector('.bm').getAttribute('data-state') === 'playing' && a.getAttribute('src') && new URL(a.src).pathname !== was; }, gate.path, { timeout: 6000 }).then(() => true, () => false);
  check('fix 1: a resumed track that never arrives runs into the time limit and the next one plays', timed && uniq(s.log.mp3).length === 2, `state ${await state(s.page)}, ${uniq(s.log.mp3).length} tracks asked for`);
  gate.open = true;
  await s.context.close();

  // fix 2: a tracks.json that is accepted and never answered
  let hang = true;
  s = await open(browser, base, size, { quiet: true, fast: true, noList: true, route: (page) => page.route('**/tracks.json', async (r) => { if (hang) return; await r.continue().catch(() => {}); }) });
  await sleep(200);
  await s.page.locator('.bm-key').click();
  const w0 = await state(s.page);
  const gave = await waitState(s.page, 'failed', 4000);
  const g = { msg: await msgText(s.page), lists: s.log.list.length, mp3: s.log.mp3.length, aborted: s.log.gaveUp.filter((u) => u.endsWith('/tracks.json')).length };
  check('fix 2: a tracks.json that never answers is given up at the time limit with a plain message, the request aborted, no audio asked for', w0 === 'loading' && gave && g.msg === 'Music could not load.' && g.mp3 === 0 && g.lists === 1 && g.aborted === 1, JSON.stringify(g));
  hang = false;
  await s.page.locator('.bm-key').click();
  check('fix 2: the next press sends a fresh request for tracks.json and plays', await waitState(s.page, 'playing') && s.log.list.length === 2 && await msgText(s.page) === '', `${s.log.list.length} requests for tracks.json`);
  await s.context.close();
  // the same at page open, with no press: nothing is shown
  s = await open(browser, base, size, { quiet: true, fast: true, noList: true, route: (page) => page.route('**/tracks.json', () => {}) });
  await sleep(1800);
  check('fix 2: with no press, a tracks.json that never answers is dropped without a word', await state(s.page) === 'stopped' && await msgText(s.page) === '' && s.log.gaveUp.filter((u) => u.endsWith('/tracks.json')).length === 1);
  await s.context.close();
  // a level table that never answers
  s = await open(browser, base, size, { quiet: true, fast: true, route: (page) => page.route(/\/music\/[^/]+\/[^/]+\.json$/, () => {}) });
  await s.page.locator('.bm-key').click();
  const lp = await waitState(s.page, 'playing');
  let dropped = false;
  for (let i = 0; i < 40 && !dropped; i++) { dropped = s.log.gaveUp.some((u) => /\/music\/[^/]+\/[^/]+\.json$/.test(u)); if (!dropped) await sleep(100); }
  const l = { st: await state(s.page), msg: await msgText(s.page), paused: await audioPaused(s.page) };
  check('fix 2: a level table that never answers is given up at the same limit, silently, and the music plays on', lp && dropped && l.st === 'playing' && l.msg === '' && !l.paused, JSON.stringify(l));
  await s.context.close();

  // fix 3: a track that runs dry after it started (the server sends the first 4 s of a 14 s tone and then nothing)
  server.cut = { bytes: 64000 };
  s = await open(browser, base, size, { quiet: true, fast: true });
  await s.page.locator('.bm-open').click();
  await s.page.locator('.bm-mood', { hasText: 'Orbit' }).click();
  const dry = await src(s.page);
  const began = await waitState(s.page, 'playing', 1500) && dry === server.cut.path;
  const stalled = await waitState(s.page, 'loading', 9000);
  const at = Date.now();
  const went = await s.page.waitForFunction((was) => { const a = document.querySelector('.bm audio'); return document.querySelector('.bm').getAttribute('data-state') === 'playing' && new URL(a.src).pathname !== was && !a.paused; }, dry, { timeout: 8000 }).then(() => true, () => false);
  check('fix 3: a track that stalls after it started gets the same time limit, then counts as broken and the next one plays', began && stalled && went && server.cut.path === dry && uniq(s.log.mp3).length === 2 && await msgText(s.page) === '', `began ${began}, stalled ${stalled}, moved on ${went} after ${Date.now() - at} ms (the 20 s limit runs in 2 s here)`);
  await s.context.close();

  // fix 4: a pause from outside while it rebuffers
  server.cut = { bytes: 64000 };
  s = await open(browser, base, size, { quiet: true, fast: true });
  await s.page.locator('.bm-open').click();
  await s.page.locator('.bm-mood', { hasText: 'Orbit' }).click();
  const dry2 = await src(s.page);
  const st2 = await waitState(s.page, 'playing', 1500) && dry2 === server.cut.path && await waitState(s.page, 'loading', 9000);
  await s.page.evaluate(() => document.querySelector('.bm audio').pause());      // not through the player: as a call or another app does
  const r1 = await waitState(s.page, 'paused', 1000);
  await sleep(3500);                                                             // past the time limit
  const r2 = { st: await state(s.page), key: await label(s.page), src: await src(s.page), tracks: uniq(s.log.mp3).length, paused: await audioPaused(s.page) };
  check('fix 4: an outside pause while it rebuffers rests in paused, and nothing starts by itself after the time limit', st2 && r1 && r2.st === 'paused' && r2.key === 'Play music' && r2.src === dry2 && r2.tracks === 1 && r2.paused, JSON.stringify(r2));
  await s.context.close();
  server.cut = null;

  // fix 4: a pause from outside while the first load is still waiting
  gate = { open: false, as: 'ok' };
  s = await open(browser, base, size, { quiet: true, fast: true, route: holdFirst(gate) });
  await s.page.locator('.bm-key').click();
  await waitState(s.page, 'loading', 1000);
  await s.page.evaluate(() => document.querySelector('.bm audio').pause());
  const o1 = await waitState(s.page, 'paused', 1000);
  await sleep(3500);
  const o2 = { st: await state(s.page), key: await label(s.page), tracks: uniq(s.log.mp3).length, msg: await msgText(s.page) };
  gate.open = true;
  await sleep(700);
  const o3 = { st: await state(s.page), paused: await audioPaused(s.page) };
  check('fix 4: an outside pause while loading rests in paused; the load timer starts no other track and the track stays silent when it arrives', o1 && o2.st === 'paused' && o2.key === 'Play music' && o2.tracks === 1 && o2.msg === '' && o3.st === 'paused' && o3.paused, `${JSON.stringify(o2)} ${JSON.stringify(o3)}`);
  await s.page.locator('.bm-key').click();
  check('fix 4: the next press plays that track', await waitState(s.page, 'playing') && await src(s.page) === gate.path && uniq(s.log.mp3).length === 1);
  // and our own pause is still ours: playing, an outside pause rests; a press on the key pauses and a press plays
  await s.page.evaluate(() => document.querySelector('.bm audio').pause());
  const p1 = await waitState(s.page, 'paused', 1000);
  await s.page.locator('.bm-key').click();
  const p2 = await waitState(s.page, 'playing');
  await s.page.locator('.bm-open').click();
  await sleep(400);
  await s.page.locator('.bm-btn', { hasText: 'Skip' }).click();
  await sleep(600);
  const p3 = { st: await state(s.page), paused: await audioPaused(s.page) };
  check('fix 4: while playing an outside pause rests in paused; the player\'s own pauses and loads are not taken for one (a skip ends playing)', p1 && p2 && p3.st === 'playing' && !p3.paused, JSON.stringify(p3));
  await s.context.close();

  // fix 6: skips
  s = await open(browser, base, size, { quiet: true });
  await s.page.locator('.bm-open').click();
  await s.page.evaluate(() => { window.loads = []; document.querySelector('.bm audio').addEventListener('loadstart', (e) => window.loads.push(new URL(e.target.src).pathname)); });
  for (let i = 0; i < 5; i++) await s.page.locator('.bm-btn', { hasText: 'Skip' }).click({ delay: 0 });
  await sleep(450);
  const k1 = await waitState(s.page, 'playing');
  await sleep(500);
  const k = await s.page.evaluate(() => ({ loads: window.loads, plays: window.__plays.slice(), src: new URL(document.querySelector('.bm audio').src).pathname, paused: document.querySelector('.bm audio').paused }));
  check('fix 6: five quick skips as the very first presses start two loads at most, the first inside the press, and end on one track, playing',
    k1 && k.loads.length >= 1 && k.loads.length <= 2 && k.plays.length === k.loads.length && k.plays[0].inPress && k.plays[0].src.startsWith('/music/deep-focus/') && k.src === k.loads[k.loads.length - 1] && !k.paused && await state(s.page) === 'playing' && uniq(s.log.mp3).length <= 2,
    `${k.loads.length} loads, play() inside a press: ${k.plays.map((x) => x.inPress).join(', ')}`);
  const n0 = await s.page.evaluate(() => window.__plays.length), was = k.src;
  await s.page.locator('.bm-btn', { hasText: 'Skip' }).click();
  const one = await s.page.evaluate((n) => window.__plays.slice(n), n0);
  const k2 = await waitState(s.page, 'playing');
  check('fix 6: one skip while playing sets the new source and calls play() before its handler returns', one.length === 1 && one[0].inPress && one[0].src !== was && k2 && await src(s.page) === one[0].src, JSON.stringify(one));
  await sleep(500);
  const lock = await s.page.evaluate(() => { const n = window.__plays.length, was = new URL(document.querySelector('.bm audio').src).pathname; window.__ms.nexttrack(); const p = window.__plays.slice(n); return { calls: p.length, changed: p.length === 1 && p[0].src !== was && p[0].src !== '' }; });
  const k3 = await waitState(s.page, 'playing');
  check('fix 6: the lock screen\'s next-track key loads at once: play() on the new source has been called when the handler returns', lock.calls === 1 && lock.changed && k3, JSON.stringify(lock));
  await s.context.close();

  // fix 8: a mood with one track that fails
  s = await open(browser, base, size, { quiet: true, route: async (page) => {
    await page.route('**/tracks.json', async (r) => { const res = await r.fetch(), j = await res.json(); let kept = false; j.tracks = j.tracks.filter((t) => t.mood !== 'mix' || (!kept && (kept = true))); await r.fulfill({ response: res, json: j }); });
    await page.route('**/*.mp3', (r) => r.fulfill({ status: 404, body: 'gone' }));
  } });
  await s.page.locator('.bm-open').click();
  await s.page.locator('.bm-mood', { hasText: 'Mix' }).click();
  const e1 = await waitState(s.page, 'failed');
  await sleep(700);
  const e = { msg: await msgText(s.page), asked: s.log.mp3.length, st: await state(s.page) };
  check('fix 8: a mood with one track that fails stops after that one, and does not say two tracks failed', e1 && e.msg === 'Music could not load.' && e.asked === 1 && e.st === 'failed', JSON.stringify(e));
  await s.context.close();
}

async function motion(browser, base) {
  // moving: the comb changes while a track with a level table plays
  let s = await open(browser, base, SIZES.desktop);
  await s.page.locator('.bm-open').click();
  await s.page.locator('.bm-mood', { hasText: 'Orbit' }).click();
  await waitState(s.page, 'playing');
  const seen = new Set();
  for (let i = 0; i < 20; i++) { seen.add(await pixels(s.page)); await sleep(150); }
  check('motion: the comb moves while playing', seen.size >= 3, `${seen.size} different frames in 3 s`);
  // hidden tab: the step timer stops
  await s.page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  await sleep(200);
  const h = new Set();
  for (let i = 0; i < 10; i++) { h.add(await pixels(s.page)); await sleep(150); }
  const still = await s.page.evaluate(() => !document.querySelector('.bm audio').paused);
  check('motion: on a hidden tab the comb stops and the sound goes on', h.size === 1 && still, `${h.size} frame`);
  await s.page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
  await s.page.locator('.bm-key').click();
  await waitState(s.page, 'paused');
  const p = new Set();
  for (let i = 0; i < 6; i++) { p.add(await pixels(s.page)); await sleep(150); }
  check('motion: the comb is still when paused', p.size === 1);
  await s.context.close();

  // no level table for the track: the comb stays still, the music plays, nothing is shown
  s = await open(browser, base, SIZES.desktop, { quiet: true, route: (page) => page.route(/\/music\/[^/]+\/[^/]+\.json$/, (r) => r.fulfill({ status: 404, body: 'gone' })) });
  await s.page.locator('.bm-open').click();
  await s.page.locator('.bm-mood', { hasText: 'Orbit' }).click();
  const bare = await waitState(s.page, 'playing');
  await sleep(300);
  const t0 = await s.page.evaluate(() => document.querySelector('.bm audio').currentTime);
  const n = new Set();
  for (let i = 0; i < 12; i++) { n.add(await pixels(s.page)); await sleep(150); }
  const b = await s.page.evaluate(() => { const a = document.querySelector('.bm audio'); return { paused: a.paused, t: a.currentTime, st: document.querySelector('.bm').getAttribute('data-state'), msg: document.querySelector('.bm-msg').textContent === '' }; });
  check('motion: a missing level table leaves the comb still and the music playing, with no message', bare && s.log.levels.length === 1 && n.size === 1 && !b.paused && b.t > t0 + 1 && b.st === 'playing' && b.msg && s.log.problems.length === 0, `${n.size} frame, ${s.log.levels.length} level request, t ${t0.toFixed(2)} -> ${b.t.toFixed(2)}`);
  await s.context.close();

  // reduced motion: a still comb in every state, and six different still forms
  const forms = {};
  s = await open(browser, base, SIZES.desktop, { reduced: true });
  forms.stopped = await shape(s.page);
  let hold = true;
  await s.page.route('**/*.mp3', async (r) => { while (hold) await sleep(50); await r.continue().catch(() => {}); });
  await s.page.locator('.bm-open').click();
  await s.page.locator('.bm-mood', { hasText: 'Orbit' }).click();
  await waitState(s.page, 'loading');
  await sleep(500);
  const l = new Set();
  for (let i = 0; i < 6; i++) { l.add(await pixels(s.page)); await sleep(180); }
  forms.loading = await shape(s.page);
  hold = false;
  await waitState(s.page, 'playing');
  const r = new Set();
  for (let i = 0; i < 14; i++) { r.add(await pixels(s.page)); await sleep(150); }
  forms.playing = await shape(s.page);
  check('reduced motion: the comb is still while loading and while playing', l.size === 1 && r.size === 1 && await s.page.evaluate(() => document.querySelector('.bm audio').currentTime > 1), `loading ${l.size} frame, playing ${r.size} frame`);
  await s.page.keyboard.press('Escape');
  await s.page.locator('.bm-key').click();
  await waitState(s.page, 'paused');
  forms.paused = await shape(s.page);
  await s.context.close();
  s = await open(browser, base, SIZES.desktop, { reduced: true, quiet: true, route: (page) => page.route('**/*.mp3', (q) => q.fulfill({ status: 404, body: 'gone' })) });
  await s.page.locator('.bm-key').click();
  await waitState(s.page, 'failed');
  forms.failed = await shape(s.page);
  await s.context.close();
  s = await open(browser, base, SIZES.desktop, { reduced: true, quiet: true });
  await s.context.setOffline(true);
  await s.page.locator('.bm-key').click();
  await waitState(s.page, 'offline');
  forms.offline = await shape(s.page);
  await s.context.close();
  const names = Object.keys(forms), diff = [];
  let least = Infinity;
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    let d = 0; const a = forms[names[i]], b = forms[names[j]];
    for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) d++;
    least = Math.min(least, d); diff.push(`${names[i]}/${names[j]} ${d}`);
  }
  check('states: stopped, loading, playing, paused, failed and offline are six different shapes with motion and colour taken away', names.length === 6 && least >= 40, `fewest differing pixels ${least}: ${diff.join(', ')}`);
}

// Above 960 px the player is fixed in the bottom right corner. At 960 px and under it sits in the page's
// top row, right of the tag, and scrolls with the page. At every scroll position of the whole page the
// two keys must be clear of the waitlist form, the footer text, the tag and the heading.
async function layout(browser, base) {
  for (const [w, h] of [[320, 568], [390, 844], [768, 1024], [961, 700], [1440, 900]]) {
    const flow = w <= 960;
    // Mounting: hold music.js back, measure the page, let it in, measure again.
    const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    let hold = true;
    await page.route('**/music.js', async (r) => { while (hold) await sleep(30); await r.continue().catch(() => {}); });
    await page.goto(base + '/', { waitUntil: 'commit' });
    await page.waitForFunction(() => document.querySelector('footer p:last-child') && document.fonts.status === 'loaded' && [...document.styleSheets].length > 0);
    await sleep(400);
    const measure = () => page.evaluate(() => JSON.stringify([...document.querySelectorAll('main, .top, .tag, h1, main > p, .box, #waitlist, #waitlist *, footer, footer p')].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }).concat([[document.documentElement.scrollWidth, document.documentElement.scrollHeight]])));
    const had = await page.evaluate(() => !!document.querySelector('.bm'));
    const m0 = await measure();
    await page.evaluate(() => { window.shifts = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.shifts.push(e.value); }).observe({ type: 'layout-shift' }); });
    hold = false;
    await page.waitForSelector('.bm-key');
    await sleep(500);
    const m1 = await measure(), shifts = await page.evaluate(() => window.shifts);
    check(`layout ${w} px: no layout shift when the player mounts (every box of the page where it was, no layout-shift entry)`, !had && m0 === m1 && shifts.length === 0, `${JSON.parse(m0).length} boxes compared, ${shifts.length} shift entries`);

    const r = await page.evaluate(() => {
      const dock = () => document.querySelector('.bm-dock').getBoundingClientRect();
      const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      const textRects = (el) => { const g = document.createRange(); g.selectNodeContents(el); return [...g.getClientRects()]; };
      const boxes = (sel) => [...document.querySelectorAll(sel)].map((e) => e.getBoundingClientRect());
      const groups = {
        form: () => boxes('#wl-email, #wl-consent, #waitlist button, .consent a').concat(textRects(document.querySelector('label[for=wl-email]')), textRects(document.querySelector('.consent span')), textRects(document.querySelector('#wl-status'))),
        footer: () => [...document.querySelectorAll('footer p')].flatMap(textRects),
        tag: () => textRects(document.querySelector('.tag')),
        heading: () => textRects(document.querySelector('h1')),
      };
      const max = document.documentElement.scrollHeight - innerHeight;
      const out = { max, steps: 0, over: { form: 0, footer: 0, tag: 0, heading: 0 }, position: getComputedStyle(document.querySelector('.bm')).position, sideways: document.documentElement.scrollWidth > innerWidth };
      scrollTo(0, 0);
      const d0 = dock(), main = document.querySelector('main').getBoundingClientRect(), tag = document.querySelector('.tag').getBoundingClientRect(), tagText = groups.tag();
      out.at0 = { left: d0.left, top: d0.top, right: d0.right, bottom: d0.bottom, w: d0.width, h: d0.height };
      out.rowRight = Math.round(main.right - 24 - d0.right);
      out.rowCentre = Math.round((d0.top + d0.bottom) / 2 - (tag.top + tag.bottom) / 2);
      out.afterTag = Math.round(d0.left - Math.max(...tagText.map((x) => x.right)));
      out.toHeading = Math.round(Math.min(...groups.heading().map((x) => x.top)) - d0.bottom);
      out.moved = 0; out.offCorner = 0;
      const ys = []; for (let y = 0; y < max; y += 2) ys.push(y); ys.push(max);
      for (const y of ys) {
        scrollTo(0, y);
        const d = dock(); out.steps++;
        for (const k in groups) if (groups[k]().some((x) => x.width > 0 && x.height > 0 && hit(x, d))) out.over[k]++;
        if (Math.abs(d.top + scrollY - d0.top) > 0.5) out.moved++;                         // not moving with the page
        if (Math.abs(innerWidth - d.right - 16) > 1 || Math.abs(innerHeight - d.bottom - 16) > 1) out.offCorner++;
      }
      scrollTo(0, 0);
      return out;
    });
    const clear = r.over.form === 0 && r.over.footer === 0 && r.over.tag === 0 && r.over.heading === 0;
    check(`layout ${w} px: over the whole scroll (${r.steps} positions) the keys never overlap the waitlist form, the footer text, the tag or the heading; no sideways scroll`, clear && r.steps > 1 && !r.sideways && r.at0.w >= 150 && r.at0.h >= 50, JSON.stringify({ over: r.over, scroll: r.max, keys: r.at0 }));
    if (flow) check(`layout ${w} px: the player is in the top row, right of the tag, and scrolls with the page`,
      r.position === 'relative' && r.moved === 0 && r.rowRight === 0 && Math.abs(r.rowCentre) <= 1 && r.afterTag >= 16 && r.toHeading >= 8,
      JSON.stringify({ position: r.position, moved: r.moved, rowRight: r.rowRight, rowCentre: r.rowCentre, afterTag: r.afterTag, toHeading: r.toHeading }));
    else check(`layout ${w} px: the player is fixed in the bottom right corner at every scroll position`, r.position === 'fixed' && r.offCorner === 0, JSON.stringify({ position: r.position, offCorner: r.offCorner }));

    const fits = async () => { const pb = await page.locator('.bm-panel').boundingBox(), db = await page.locator('.bm-dock').boundingBox();
      return { ok: pb.x >= 0 && pb.y >= 0 && pb.x + pb.width <= w && pb.y + pb.height <= h, below: pb.y >= db.y + db.height, above: pb.y + pb.height <= db.y, text: `${Math.round(pb.width)}x${Math.round(pb.height)} at ${Math.round(pb.x)},${Math.round(pb.y)}` }; };
    await page.locator('.bm-open').click();
    const f0 = await fits();
    const side = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    const m2 = await measure();
    check(`layout ${w} px: the open panel is ${flow ? 'below' : 'above'} the keys, inside the window, and moves nothing on the page`, f0.ok && (flow ? f0.below : f0.above) && !side && m2 === m1, f0.text);
    await page.keyboard.press('Escape');
    if (flow) {
      // scrolled until the keys are half out of the window, then opened from the keyboard
      await page.evaluate(() => scrollTo(0, document.querySelector('.bm-dock').getBoundingClientRect().top + scrollY + 25));
      await page.locator('.bm-open').focus();
      await page.keyboard.press('Enter');
      await sleep(100);
      const f1 = await fits();
      check(`layout ${w} px: opened with the keys half scrolled out, the keys come back into view and the panel is inside the window`, f1.ok && f1.below, f1.text);
      await page.keyboard.press('Escape');
      // a short window (a phone on its side): the list scrolls inside the panel
      await page.setViewportSize({ width: w, height: 300 });
      await page.evaluate(() => scrollTo(0, 0));
      await page.locator('.bm-open').click();
      const pb = await page.locator('.bm-panel').boundingBox();
      const rows = await page.evaluate(() => { const l = document.querySelector('.bm-moods'); return { scrolls: l.scrollHeight > l.clientHeight, keys: [...document.querySelectorAll('.bm-btn')].every((e) => e.getBoundingClientRect().height >= 44) }; });
      check(`layout ${w} px: in a window 300 px tall the panel stays inside it and the mood list scrolls`, pb.y >= 0 && pb.y + pb.height <= 300 && rows.scrolls && rows.keys, `${Math.round(pb.width)}x${Math.round(pb.height)} at ${Math.round(pb.x)},${Math.round(pb.y)}`);
    }
    await context.close();
  }
}

// ---- fix 5: the failure message at every width. It must not cover the form, the heading, the tag or
// the footer text at any scroll position, must move nothing on the page, and must be a live region that
// was already in the page when its text arrived. ----
async function message(browser, base) {
  for (const [w, h] of [[320, 568], [390, 844], [768, 1024], [961, 700], [1024, 768], [1100, 800], [1440, 900], [568, 320], [844, 390]]) {
    const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await page.route('**/*.mp3', (r) => r.fulfill({ status: 404, body: 'gone' }));
    await page.goto(base + '/', { waitUntil: 'load' });
    await page.waitForSelector('.bm-key');
    await page.waitForFunction(() => document.fonts.status === 'loaded');
    await sleep(500);
    const measure = () => page.evaluate(() => JSON.stringify([...document.querySelectorAll('main, .top, .tag, h1, main > p, .box, #waitlist, #waitlist *, footer, footer p, .bm-dock')].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }).concat([[document.documentElement.scrollWidth, document.documentElement.scrollHeight]])));
    const m0 = await measure();
    const live0 = await page.evaluate(() => { const m = document.querySelector('.bm-msg'); window.msg0 = m; window.shifts = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.shifts.push(e.value); }).observe({ type: 'layout-shift' });
      return !!m && m.getAttribute('role') === 'status' && !m.hidden && getComputedStyle(m).display !== 'none' && getComputedStyle(m).visibility !== 'hidden' && m.textContent === ''; });
    await page.locator('.bm-key').click();
    const failed = await waitState(page, 'failed');
    await sleep(600);
    const m1 = await measure();
    const r = await page.evaluate(() => {
      const m = document.querySelector('.bm-msg'), box = () => m.getBoundingClientRect();
      const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      const textRects = (el) => { const g = document.createRange(); g.selectNodeContents(el); return [...g.getClientRects()]; };
      const boxes = (sel) => [...document.querySelectorAll(sel)].map((e) => e.getBoundingClientRect());
      const groups = {
        form: () => boxes('#wl-email, #wl-consent, #waitlist button, .consent a').concat(textRects(document.querySelector('label[for=wl-email]')), textRects(document.querySelector('.consent span'))),
        footer: () => [...document.querySelectorAll('footer p')].flatMap(textRects),
        tag: () => textRects(document.querySelector('.tag')),
        heading: () => textRects(document.querySelector('h1')),
        keys: () => boxes('.bm-dock'),
      };
      const out = { same: m === window.msg0, text: m.textContent, role: m.getAttribute('role'), shown: !m.hidden && getComputedStyle(m).display !== 'none', shifts: window.shifts.length,
        over: { form: 0, footer: 0, tag: 0, heading: 0, keys: 0 }, steps: 0, outside: 0, sideways: document.documentElement.scrollWidth > innerWidth, fixed: getComputedStyle(document.querySelector('.bm')).position === 'fixed' };
      scrollTo(0, 0);
      const b0 = box(); out.box = [Math.round(b0.left), Math.round(b0.top), Math.round(b0.width), Math.round(b0.height)];
      out.inside0 = b0.width > 60 && b0.height > 20 && b0.left >= 0 && b0.top >= 0 && b0.right <= innerWidth && b0.bottom <= innerHeight;
      const max = document.documentElement.scrollHeight - innerHeight, ys = []; for (let y = 0; y < max; y += 2) ys.push(y); ys.push(Math.max(0, max));
      for (const y of ys) {
        scrollTo(0, y);
        const b = box(); out.steps++;
        for (const k in groups) if (groups[k]().some((x) => x.width > 0 && x.height > 0 && hit(x, b))) out.over[k]++;
        if (b.left < 0 || b.right > innerWidth || (out.fixed && (b.top < 0 || b.bottom > innerHeight))) out.outside++;
      }
      scrollTo(0, 0);
      return out;
    });
    const clear = Object.values(r.over).every((n) => n === 0);
    check(`fix 5, ${w} x ${h}: over the whole scroll (${r.steps} positions) the message covers none of the form, the heading, the tag, the footer text or the keys, and stays inside the window`,
      failed && r.text === 'Two tracks failed to load. Music stopped.' && clear && r.inside0 && r.outside === 0 && !r.sideways, JSON.stringify({ over: r.over, box: r.box, outside: r.outside }));
    check(`fix 5, ${w} x ${h}: the message moves nothing on the page (every box where it was, no layout-shift entry)`, m0 === m1 && r.shifts === 0, `${JSON.parse(m0).length} boxes compared, ${r.shifts} shift entries`);
    check(`fix 5, ${w} x ${h}: the message is a status region that was in the page, empty and not hidden, before its text arrived`, live0 && r.same && r.role === 'status' && r.shown);
    await context.close();
  }
}

// ---- bg.js frame times with the player absent, idle and playing ----
// Three measurements:
//   1. Full speed, 6 s each, twice: absent, idle, playing. Judged: the best mean and p95 with the player
//      within 1 ms and 3 ms of the page without it.
//   2. Processor slowed 4 times on a 2x screen: PAIRS pairs of 4 s, absent and playing one right after
//      the other, the order swapped from pair to pair so that a drift of the machine cancels. Judged: the
//      upper end of the 95% interval of the mean paired difference in mean frame time (playing minus
//      absent, Student's t on the pairs) must not be over 0.5 ms.
//   3. Slowed 6 times: 5 pairs, printed for information and not judged. There the trace sits on the edge
//      between 60 and 30 frames a second and single runs differ by more than 10 ms, so no figure a short
//      test can afford settles it.
const PAIRS = 20, PAIR_MS = 4000, LIMIT_MS = 0.5;
const T975 = [0, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.160, 2.145, 2.131, 2.120, 2.110, 2.101, 2.093, 2.086, 2.080, 2.074, 2.069, 2.064, 2.060, 2.056, 2.052, 2.048, 2.045, 2.042];
function paired(diffs) {
  const n = diffs.length, mean = diffs.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(diffs.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (n - 1));
  const half = (n - 1 < T975.length ? T975[n - 1] : 1.96) * sd / Math.sqrt(n);
  return { n, mean, sd, lo: mean - half, hi: mean + half };
}
async function frames(browser, base) {
  const measure = (page, ms) => page.evaluate((ms) => new Promise((done) => {
    const d = []; let last = 0, t0 = 0;
    function f(ts) { if (!t0) t0 = ts; if (last) d.push(ts - last); last = ts; if (ts - t0 < ms) requestAnimationFrame(f); else done(d); }
    requestAnimationFrame(f);
  }), ms);
  const stat = (d) => { const s = [...d].sort((a, b) => a - b), q = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))];
    return { frames: d.length, mean: d.reduce((a, b) => a + b, 0) / d.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: s[s.length - 1], over25: d.filter((x) => x > 25).length }; };
  const all = [];
  async function run(mode, rate, ms, tag) {
    const slow = rate > 1;
    const s = await open(browser, base, slow ? { ...SIZES.desktop, deviceScaleFactor: 2 } : SIZES.desktop, { absent: mode === 'absent', route: mode === 'absent' ? (page) => page.route('**/music.js', (r) => r.abort()) : null, quiet: true });
    const cdp = await s.context.newCDPSession(s.page);
    await cdp.send('Performance.enable');
    if (mode === 'playing') {
      await s.page.locator('.bm-open').click();
      await s.page.locator('.bm-mood', { hasText: 'Orbit' }).click();   // 14 s tones, so the measured window holds no track change
      await waitState(s.page, 'playing');
      await s.page.keyboard.press('Escape');
    }
    if (slow) await cdp.send('Emulation.setCPUThrottlingRate', { rate });
    await s.page.mouse.move(700, 300);
    await sleep(1000);
    const m = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
    const m0 = await m(), d = await measure(s.page, ms), m1 = await m();
    const st = stat(d);
    st.mode = mode; st.rate = rate;
    st.layouts = m1.LayoutCount - m0.LayoutCount; st.styles = m1.RecalcStyleCount - m0.RecalcStyleCount; st.script = (m1.ScriptDuration - m0.ScriptDuration) * 1000;
    st.sound = mode === 'playing' ? await s.page.evaluate(() => !document.querySelector('.bm audio').paused && document.querySelector('.bm').getAttribute('data-state') === 'playing') : null;
    all.push(st);
    say(`frames ${mode.padEnd(7)} ${tag}: ${st.frames} frames in ${ms / 1000} s, mean ${st.mean.toFixed(2)} ms, p50 ${st.p50.toFixed(2)}, p95 ${st.p95.toFixed(2)}, p99 ${st.p99.toFixed(2)}, max ${st.max.toFixed(1)}, over 25 ms: ${st.over25}; layouts ${st.layouts}, style recalcs ${st.styles}, script ${st.script.toFixed(0)} ms`);
    await s.context.close();
    return st;
  }
  async function pairs(rate, count) {
    const out = [];
    for (let i = 0; i < count; i++) {
      const order = i % 2 ? ['playing', 'absent'] : ['absent', 'playing'], got = {};
      for (const mode of order) got[mode] = await run(mode, rate, PAIR_MS, `${rate}x slower, pair ${i + 1} of ${count}`);
      out.push(got);
    }
    return out;
  }
  const full = { absent: [], idle: [], playing: [] };
  for (const round of [1, 2]) for (const mode of ['absent', 'idle', 'playing']) full[mode].push(await run(mode, 1, 6000, `full speed, run ${round}`));
  const four = await pairs(4, PAIRS);
  const six = await pairs(6, 5);
  const playing = all.filter((x) => x.mode === 'playing');
  check('frames: music was playing through every measured window', playing.every((x) => x.sound), `${playing.length} windows`);
  check('frames: the playing comb causes no layout', playing.every((x) => x.layouts === 0), `layouts ${uniq(playing.map((x) => x.layouts)).join(', ')} over ${playing.length} windows`);
  const best = (mode, k) => Math.min(...full[mode].map((x) => x[k]));
  check('frames: at full speed the background trace keeps its frame rate with music playing (mean within 1 ms and p95 within 3 ms of the page without the player)',
    best('playing', 'mean') <= best('absent', 'mean') + 1 && best('playing', 'p95') <= best('absent', 'p95') + 3 && best('idle', 'mean') <= best('absent', 'mean') + 1,
    `mean absent ${best('absent', 'mean').toFixed(2)}, idle ${best('idle', 'mean').toFixed(2)}, playing ${best('playing', 'mean').toFixed(2)} ms`);
  const d4 = paired(four.map((x) => x.playing.mean - x.absent.mean)), p4 = paired(four.map((x) => x.playing.p95 - x.absent.p95));
  const avg = (set, mode) => set.reduce((a, x) => a + x[mode].mean, 0) / set.length;
  check(`frames: with the processor slowed 4 times, ${PAIRS} alternating pairs of ${PAIR_MS / 1000} s: the upper end of the 95% interval of the mean paired difference in mean frame time (playing minus absent) is not over ${LIMIT_MS} ms`,
    four.length >= 20 && d4.hi <= LIMIT_MS,
    `difference ${d4.mean.toFixed(2)} ms, 95% interval ${d4.lo.toFixed(2)} to ${d4.hi.toFixed(2)}, sd ${d4.sd.toFixed(2)}, ${d4.n} pairs; mean frame absent ${avg(four, 'absent').toFixed(2)}, playing ${avg(four, 'playing').toFixed(2)} ms; p95 difference ${p4.mean.toFixed(2)} (${p4.lo.toFixed(2)} to ${p4.hi.toFixed(2)}), not judged`);
  const d6 = paired(six.map((x) => x.playing.mean - x.absent.mean));
  say(`info frames: slowed 6 times, ${d6.n} pairs, not judged: mean frame absent ${avg(six, 'absent').toFixed(2)}, playing ${avg(six, 'playing').toFixed(2)} ms; paired difference ${d6.mean.toFixed(2)} ms, 95% interval ${d6.lo.toFixed(2)} to ${d6.hi.toFixed(2)}; pairs ${six.map((x) => (x.playing.mean - x.absent.mean).toFixed(1)).join(', ')}`);
}

// ---- screenshots of each resting state and the open panel ----
async function shots(browser, base) {
  for (const [label, size] of [['390', { width: 390, height: 844, deviceScaleFactor: 2, hasTouch: true, isMobile: true }], ['1440', { width: 1440, height: 900, deviceScaleFactor: 2 }]]) {
    const near = async (page, name) => { const v = page.viewportSize(), d = await page.locator('.bm-dock').boundingBox();   // the keys and what is around them
      const x = Math.max(0, Math.min(v.width - 300, d.x + d.width + 16 - 300)), y = Math.max(0, Math.min(v.height - 180, d.y - 90));   // room for the message above the keys
      await page.screenshot({ path: path.join(SHOTS, `${label}-key-${name}.png`), clip: { x, y, width: 300, height: 180 } }); };
    let hold = true;
    let s = await open(browser, base, size, { quiet: true, reduced: true });
    await s.page.evaluate(() => scrollTo(0, 99999));
    await s.page.screenshot({ path: path.join(SHOTS, `${label}-page-end.png`) });
    await s.page.evaluate(() => scrollTo(0, 0));
    await near(s.page, 'stopped');
    await s.page.route('**/*.mp3', async (r) => { while (hold) await sleep(50); await r.continue().catch(() => {}); });
    await s.page.locator('.bm-key').click(); await waitState(s.page, 'loading'); await sleep(300);
    await near(s.page, 'loading');
    hold = false; await waitState(s.page, 'playing'); await sleep(300);
    await near(s.page, 'playing');
    await s.page.locator('.bm-open').click(); await sleep(200);
    await s.page.screenshot({ path: path.join(SHOTS, `${label}-panel.png`) });
    await s.page.keyboard.press('Escape');
    await s.page.locator('.bm-key').click(); await waitState(s.page, 'paused');
    await near(s.page, 'paused');
    await s.context.close();
    s = await open(browser, base, size, { quiet: true, route: (page) => page.route('**/*.mp3', (q) => q.fulfill({ status: 404, body: 'gone' })) });
    await s.page.locator('.bm-key').click(); await waitState(s.page, 'failed'); await sleep(200);
    await near(s.page, 'failed');
    await s.context.close();
    s = await open(browser, base, size, { quiet: true });
    await s.context.setOffline(true);
    await s.page.locator('.bm-key').click(); await waitState(s.page, 'offline'); await sleep(200);
    await near(s.page, 'offline');
    await s.context.close();
    // the comb moving, without reduced motion
    s = await open(browser, base, size, { quiet: true });
    await s.page.locator('.bm-open').click(); await s.page.locator('.bm-mood', { hasText: 'Orbit' }).click(); await waitState(s.page, 'playing'); await sleep(1500);
    await s.page.screenshot({ path: path.join(SHOTS, `${label}-panel-moving.png`) });
    await s.context.close();
  }
  say(`screenshots: ${fs.readdirSync(SHOTS).length} files in ${SHOTS}`);
}

// ---- one pass over the repo as it is, with the real music folder ----
async function real(browser) {
  const list = path.join(REPO, 'music', 'tracks.json');
  if (!fs.existsSync(list)) { check('real music: music/tracks.json is in the repo', false); return; }
  const doc = JSON.parse(fs.readFileSync(list, 'utf8'));
  const sizeOf = (f) => { try { return fs.statSync(path.join(REPO, 'music', f)).size; } catch (e) { return 0; } };
  const whole = doc.tracks.every((t) => /^[0-9a-f]{64}$/.test(t.sha256) && t.file === `${t.mood}/${t.sha256.slice(0, 16)}.mp3` && sizeOf(t.file) > 100000 && sizeOf(t.file.replace(/\.mp3$/, '.json')) > 100 && !('levels' in t));
  const listed = new Set(doc.tracks.flatMap((t) => [t.file, t.file.replace(/\.mp3$/, '.json')]).concat(['tracks.json', 'README.md']));
  const extra = fs.readdirSync(path.join(REPO, 'music'), { recursive: true }).map(String).filter((f) => fs.statSync(path.join(REPO, 'music', f)).isFile() && !listed.has(f.split(path.sep).join('/')));
  const bytes = [...listed].reduce((n, f) => n + sizeOf(f), 0);
  check('real music: every listed track is there with its level table, named by its source hash; the source release is named; nothing unlisted in the folder',
    whole && /^https:\/\/github\.com\/0xBreadguy\/mood-audio\/releases\/tag\//.test(doc.source.page) && extra.length === 0,
    `${doc.tracks.length} tracks, ${doc.moods.length} moods, ${(bytes / 1048576).toFixed(1)} MB, tracks.json ${sizeOf('tracks.json')} bytes${extra.length ? ', unlisted: ' + extra.join(' ') : ''}`);
  const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
  const line = 'data-moods="' + doc.moods.map((m) => `${m.id}:${m.name}`).join(',') + '"';
  check('real music: the data-moods line in index.html is the one the tool printed', html.includes(line), line);
  const count = doc.moods.map((m) => `${m.name} ${doc.tracks.filter((t) => t.mood === m.id).length}`).join(', ');
  check('fix 7, real music: Deep Focus 5, Terminal 5, Orbit 5, Mix 4, Mix last', count === 'Deep Focus 5, Terminal 5, Orbit 5, Mix 4' && doc.moods[doc.moods.length - 1].id === 'mix', count);

  const server = await serve(REPO);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const s = await open(browser, base, SIZES.desktop);
    check('real music: at load one request for tracks.json, no audio, no level table', s.log.list.length === 1 && s.log.mp3.length === 0 && s.log.levels.length === 0);
    await s.page.locator('.bm-open').click();
    for (const m of doc.moods) {
      const mine = doc.tracks.filter((t) => t.mood === m.id);
      await s.page.locator(`.bm-mood[data-id="${m.id}"]`).click();
      const ok = await s.page.waitForFunction((id) => { const a = document.querySelector('.bm audio'); return document.querySelector('.bm').getAttribute('data-state') === 'playing' && a.getAttribute('src') && new URL(a.src).pathname.startsWith(`/music/${id}/`) && !a.paused; }, m.id, { timeout: 15000 }).then(() => true, () => false);
      const at = await src(s.page), t = mine.find((x) => '/music/' + x.file === at);
      const dur = await s.page.evaluate(() => document.querySelector('.bm audio').duration);
      // from the middle of the track, where there is music to follow
      await s.page.evaluate(() => { document.querySelector('.bm audio').currentTime = 45; });
      await s.page.waitForFunction(() => { const a = document.querySelector('.bm audio'); return !a.seeking && !a.paused && a.currentTime > 45.3 && document.querySelector('.bm').getAttribute('data-state') === 'playing'; }, null, { timeout: 15000 }).catch(() => {});
      const seen = new Set();
      for (let i = 0; i < 20; i++) { seen.add(await pixels(s.page)); await sleep(150); }
      const now = await s.page.evaluate(() => { const a = document.querySelector('.bm audio'); return { t: a.currentTime, paused: a.paused, sr: document.querySelector('.bm-sr').textContent }; });
      await sleep(400);
      await s.page.locator('.bm-btn', { hasText: 'Skip' }).click();
      const other = await s.page.waitForFunction((was) => { const a = document.querySelector('.bm audio'); return document.querySelector('.bm').getAttribute('data-state') === 'playing' && new URL(a.src).pathname !== was && !a.paused; }, at, { timeout: 15000 }).then(() => true, () => false);
      const at2 = await src(s.page);
      check(`fix 7, real music: ${m.name} has ${mine.length} tracks and Skip plays another one of them`, mine.length >= 2 && other && mine.some((x) => '/music/' + x.file === at2) && at2 !== at, `${at} -> ${at2}`);
      await sleep(400);
      check(`real music: ${m.name} plays one of its ${mine.length} track${mine.length === 1 ? '' : 's'} and the comb moves`,
        ok && !!t && Math.abs(dur - t.seconds) <= 1 && !now.paused && now.t > 47 && now.sr === 'Playing ' + m.name && seen.size >= 3 && s.log.levels.includes(at.replace(/\.mp3$/, '.json')),
        `${at} ${dur.toFixed(2)} s (listed ${t ? t.seconds : '?'}), ${seen.size} different frames in 3 s`);
    }
    const away = uniq(s.log.all.filter((u) => !u.startsWith(base)));
    const kept = await s.page.evaluate(() => ({ ls: localStorage.length, ss: sessionStorage.length, ck: document.cookie, csp: window.cspHits }));
    check('real music: no request left the page origin, nothing stored, no CSP block, no page errors', away.length === 0 && kept.ls === 0 && kept.ss === 0 && kept.ck === '' && kept.csp.length === 0 && s.log.problems.length === 0, away.join(' ') + s.log.problems.join(' | '));
    await s.context.close();
    // screenshots with the real music: the page top while playing at 390 and 1440 px, the open panel at 390 px
    fs.mkdirSync(SHOTS, { recursive: true });
    for (const [label, size] of [['390', SIZES.phone], ['1440', { ...SIZES.desktop, deviceScaleFactor: 2 }]]) {
      const p = await open(browser, base, size, { quiet: true });
      await p.page.locator('.bm-key').click();
      await waitState(p.page, 'playing', 15000);
      await p.page.evaluate(() => { document.querySelector('.bm audio').currentTime = 45; });
      await sleep(2500);
      await p.page.screenshot({ path: path.join(SHOTS, `real-${label}-top-playing.png`) });
      if (label === '390') { await p.page.locator('.bm-open').click(); await sleep(400); await p.page.screenshot({ path: path.join(SHOTS, 'real-390-panel.png') }); }
      await p.context.close();
    }
    say(`screenshots: real-390-top-playing.png, real-1440-top-playing.png, real-390-panel.png in ${SHOTS}`);
  } finally { server.close(); }
}

const PARTS = ['flows', 'press', 'faults', 'review', 'motion', 'layout', 'message', 'frames', 'shots', 'real'];
if (ONLY && ONLY.some((x) => !PARTS.includes(x))) { console.error(`--only takes: ${PARTS.join(' ')}`); process.exit(2); }
const on = (name) => !ONLY || ONLY.includes(name);
build();
if (!ONLY) fs.rmSync(SHOTS, { recursive: true, force: true });
fs.mkdirSync(SHOTS, { recursive: true });
const server = await serve();
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ args: ['--autoplay-policy=document-user-activation-required'] });
try {
  if (on('flows')) { await flows(browser, base, 'phone 390', SIZES.phone); await flows(browser, base, 'desktop 1440', SIZES.desktop); }
  if (on('press')) { await press(browser, base, 'phone 390', SIZES.phone); await press(browser, base, 'desktop 1440', SIZES.desktop); }
  if (on('faults')) { await faults(browser, base, 'phone 390', SIZES.phone); await faults(browser, base, 'desktop 1440', SIZES.desktop); }
  if (on('review')) await review(browser, base, server);
  if (on('motion')) await motion(browser, base);
  if (on('layout')) await layout(browser, base);
  if (on('message')) await message(browser, base);
  if (on('frames')) await frames(browser, base);
  if (on('shots')) await shots(browser, base);
  if (on('real')) await real(browser);
} finally {
  await browser.close();
  server.close();
}
if (ONLY) say(`ran only: ${ONLY.join(', ')}`);
say(failed ? `MUSIC TEST: FAIL (${failed})` : (ONLY ? 'MUSIC TEST: PARTS PASS (not the full run)' : 'MUSIC TEST: PASS'));
process.exit(failed ? 1 : 0);
