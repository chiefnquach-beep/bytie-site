// Background music: a comb key that plays and pauses, and a small panel that picks the mood.
// No titles, art or visible queue. One <audio> element, preload="none". No Web Audio, storage,
// cookies or analytics.
//
// What is fetched when: the page reads music/tracks.json when it opens, a small list of moods and
// files. No audio and no level table is requested before a press. With the list in hand, a press
// sets the source and calls play() inside the handler itself, which iOS Safari asks for, and which
// keeps a skip from the lock screen from leaving the page silent; only further presses within
// 0.3 s of the last one wait, and load once when they stop. A press that comes before the list has
// arrived waits for it and then plays (on iOS that can take a second press). Each track's level
// table is a small file beside it (same name, .json, made ahead of time by tools/make_music.py),
// fetched when that track loads. The comb moves from it, about 7 steps a second, only while
// playing, never on a hidden tab or under reduced motion. Without the table the comb stays still
// and the music plays.
//
// Limits: tracks.json and a level table are given 10 s, a track 20 s to start or to go on after
// it ran dry. Past that the list says so on a press, a table is dropped without a word, and a
// track counts as broken. A pause that did not come from this file (a call, another app, a
// headset) rests in paused and nothing starts again without a press.
//
// Use: bytieMusic.init({ mount: element, base: 'music/', moods: [{ id, name }], onEvent: fn })
// A page can also carry <div data-bytie-music="music/" data-moods="id:Name,id:Name"></div> and the
// script mounts there by itself. Colours come from the CSS variables --bm-ink, --bm-accent and
// --bm-fault on the mount element. onEvent(name, detail) is told play, pause, skip, back, mood,
// ended, refused, failed and offline; detail carries the mood id and never a track title.
//
// The queue rules (function queue) and the comb's six still forms and its motion (function draw,
// function resonate) are ported from 0xBreadguy/mood, plugin/core/Queue.js and
// plugin/surfaces/tine/Bar.qml, at 8502466:
//
//   MIT License
//
//   Copyright (c) 2026 0xBreadguy
//
//   Permission is hereby granted, free of charge, to any person obtaining a copy
//   of this software and associated documentation files (the "Software"), to deal
//   in the Software without restriction, including without limitation the rights
//   to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
//   copies of the Software, and to permit persons to whom the Software is
//   furnished to do so, subject to the following conditions:
//
//   The above copyright notice and this permission notice shall be included in all
//   copies or substantial portions of the Software.
//
//   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
//   IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
//   FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
//   AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
//   LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
//   OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
//   SOFTWARE.
(function () {
  'use strict';

  var SETTLE_MS = 300;         // a press within this long of the last one waits this long, so a run of presses
                               // loads twice at most: at its first press and after its last (see request)
  var LOAD_MS = 20000;         // a track that has not started, or gone on after a stall, by then counts as broken
  var LIST_MS = 10000;         // tracks.json or a level table that has not arrived by then is given up
  var STEP_MS = 140;           // comb step while playing, about 7 a second
  var BEAD_MS = 170;           // loading beads
  var HISTORY_LIMIT = 50;
  var LEVELS_MAX = 400000;     // hex digits in one level table: over 3 hours of music
  var U = 2;                   // CSS px per comb unit (the source draws on a 26 px bar; this key is 48 px)
  var KEY_W = 100, KEY_H = 48, MAX_H = 14, MID = 7, TOP = 8;
  var ID_RE = /^[a-z0-9][a-z0-9-]*$/;
  var FILE_RE = /^[a-z0-9_-]+(\/[a-z0-9_-]+)*\.mp3$/;   // a path under the base folder, never another origin
  var TEXT = {
    play: 'Play music', pause: 'Pause music', moods: 'Moods', panel: 'Music', list: 'Mood', group: 'Playback',
    back: 'Back', skip: 'Skip', playShort: 'Play', pauseShort: 'Pause',
    offline: 'No connection. Music is off.',
    failed: 'Music could not load.',
    broken: 'Two tracks failed to load. Music stopped.',
    sPlaying: 'Playing', sPaused: 'Paused', sLoading: 'Loading', sStopped: 'Stopped'
  };

  // ---- queue: a shuffled bag per mood, back only over what was heard (Queue.js) ----
  function shuffled(ids) {
    var out = ids.slice();
    for (var i = out.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1)), t = out[i]; out[i] = out[j]; out[j] = t;
    }
    return out;
  }
  function queue(ids) {
    var all = ids.slice();
    var q = { bag: [], history: [], forward: [], now: null, heard: false };
    function refill(avoid) {
      q.bag = shuffled(all);
      // The bag is drawn from its end. A new bag must not open with the track that just played.
      if (q.bag.length > 1 && q.bag[q.bag.length - 1] === avoid) {
        var last = q.bag.length - 1, swap = Math.floor(Math.random() * last), t = q.bag[last];
        q.bag[last] = q.bag[swap]; q.bag[swap] = t;
      }
    }
    function remember() {
      if (q.now === null || !q.heard) return;
      q.history.push(q.now);
      if (q.history.length > HISTORY_LIMIT) q.history.shift();
    }
    q.current = function () { return q.now; };
    q.canBack = function () { return q.history.length > 0; };
    q.markHeard = function () { if (q.now !== null) q.heard = true; };
    q.unhear = function () { q.heard = false; };       // passed over within a run of presses: not on the way back
    q.next = function () {
      if (all.length === 0) return null;
      remember();
      if (q.forward.length > 0) q.now = q.forward.pop();
      else { if (q.bag.length === 0) refill(q.now); q.now = q.bag.pop(); }
      q.heard = false;
      return q.now;
    };
    q.back = function () {
      if (q.history.length === 0) return null;
      if (q.now !== null) q.forward.push(q.now);
      q.now = q.history.pop();
      q.heard = false;
      return q.now;
    };
    // Called when the mood is chosen: keep an unheard current track, else move on.
    q.enter = function () { return (q.now === null || q.heard) ? q.next() : q.now; };
    return q;
  }

  function el(tag, cls, attrs) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (attrs) for (var k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  }
  function cleanMoods(list) {
    var out = [], seen = {};
    (Array.isArray(list) ? list : []).forEach(function (m) {
      if (!m || typeof m.id !== 'string' || !ID_RE.test(m.id) || seen[m.id]) return;
      var name = typeof m.name === 'string' ? m.name.trim().slice(0, 24) : '';
      if (!name) return;
      seen[m.id] = true; out.push({ id: m.id, name: name });
    });
    return out;
  }
  function clock() { return window.performance && performance.now ? performance.now() : Date.now(); }
  // A small JSON file from this origin, given up after `ms`: the request is aborted where the
  // browser can, and the promise fails either way.
  function getJson(url, ms) {
    return new Promise(function (ok, no) {
      var ac = window.AbortController ? new AbortController() : null;
      var timer = setTimeout(function () { no(new Error('no answer in ' + ms + ' ms')); if (ac) ac.abort(); }, ms);
      fetch(url, ac ? { credentials: 'same-origin', signal: ac.signal } : { credentials: 'same-origin' }).then(function (r) {
        if (!r.ok) throw new Error('status ' + r.status);
        return r.json();
      }).then(function (j) { clearTimeout(timer); ok(j); }, function (e) { clearTimeout(timer); no(e); });
    });
  }
  function hex(c) { var m = /^#([0-9a-f]{6})$/i.exec(c); return m ? parseInt(m[1], 16) : -1; }
  function mix(a, b, t) {
    var x = hex(a), y = hex(b);
    if (x < 0 || y < 0) return b;
    function ch(s) { return Math.round(((x >> s) & 255) + (((y >> s) & 255) - ((x >> s) & 255)) * t); }
    return 'rgb(' + ch(16) + ',' + ch(8) + ',' + ch(0) + ')';
  }

  var serial = 0;

  function init(opts) {
    opts = opts || {};
    var mount = opts.mount;
    if (!mount || mount.nodeType !== 1 || mount.bytieMusic) return mount && mount.bytieMusic || null;
    var baseUrl = new URL(opts.base || 'music/', document.baseURI);
    if (baseUrl.origin !== location.origin) throw new Error('bytie music: the base path must be on this origin');
    if (baseUrl.pathname.slice(-1) !== '/') baseUrl.pathname += '/';
    var onEvent = typeof opts.onEvent === 'function' ? opts.onEvent : null;
    var mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    var uid = 'bm' + (++serial);

    var S = {
      state: 'stopped',        // stopped, loading, playing, paused, failed, offline
      moods: cleanMoods(opts.moods), mood: 0,
      cat: null, catWait: null, // tracks.json once read: { hop, byMood: { id: [track] } }
      queues: {}, track: null, loaded: null,
      last: -1e9,              // when the last press asked for a track (clock): a press soon after it waits
      passed: null,            // the queue whose track the first press of this run loaded
      own: false,              // audio.pause() was called here and its pause event has not come yet
      want: false, fails: 0, token: 0, message: '',
      settle: 0, loadTimer: 0, tick: 0, open: false, dead: false
    };

    // ---- DOM ----
    var root = el('div', 'bm');
    var msg = el('p', 'bm-msg', { role: 'status' });      // always in the page, empty when there is nothing to say
    var sr = el('p', 'bm-sr', { role: 'status', id: uid + 's' });
    var panel = el('div', 'bm-panel', { role: 'dialog', 'aria-label': TEXT.panel, id: uid + 'p' }); panel.hidden = true;
    var list = el('ul', 'bm-moods', { role: 'listbox', 'aria-label': TEXT.list });
    var ctl = el('div', 'bm-ctl', { role: 'group', 'aria-label': TEXT.group });
    var bBack = el('button', 'bm-btn', { type: 'button' }); bBack.textContent = TEXT.back;
    var bPlay = el('button', 'bm-btn', { type: 'button' });
    var bSkip = el('button', 'bm-btn', { type: 'button' }); bSkip.textContent = TEXT.skip;
    ctl.appendChild(bBack); ctl.appendChild(bPlay); ctl.appendChild(bSkip);
    panel.appendChild(list); panel.appendChild(ctl);
    var dock = el('div', 'bm-dock');
    var key = el('button', 'bm-key', { type: 'button', 'aria-describedby': uid + 's' });
    var cv = el('canvas', 'bm-comb', { 'aria-hidden': 'true' });
    key.appendChild(cv);
    var opener = el('button', 'bm-open', { type: 'button', 'aria-label': TEXT.moods, title: TEXT.moods, 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-controls': uid + 'p' });
    var mark = el('span', 'bm-list', { 'aria-hidden': 'true' });
    mark.appendChild(el('i')); mark.appendChild(el('i')); mark.appendChild(el('i'));
    opener.appendChild(mark);
    dock.appendChild(key); dock.appendChild(opener);
    var audio = el('audio', '', { preload: 'none' }); audio.hidden = true;
    root.appendChild(msg); root.appendChild(sr); root.appendChild(panel); root.appendChild(dock); root.appendChild(audio);
    mount.appendChild(root);
    var cx = cv.getContext && cv.getContext('2d');
    var ink = '#cdeed5', accent = '#36c26a', fault = '#e5484d', dpr = 0;

    function emit(name) {
      if (!onEvent) return;
      try { onEvent(name, { mood: S.moods[S.mood] ? S.moods[S.mood].id : null, state: S.state }); } catch (e) { /* the page's own handler */ }
    }
    function still() { return !!(mq && mq.matches); }
    function moodName() { return S.moods[S.mood] ? S.moods[S.mood].name : ''; }

    // ---- the comb (Bar.qml) ----
    // One tine per mood when there are 9 to 17 of them; fewer or more moods share a comb of 13 or 15.
    var G = { n: 13, active: 6, step: 4, pitch: 6, x0: 0 };
    var R = { sLevel: 0.45, sLow: 0.35, sMid: 0.35, sHigh: 0.25, q0: 12, q1L: 8, q1R: 8, q2: 6, q3: 4, far: [], wake: [], sPulse: 0.3, sMean: 0.3, live: false, bead: 0 };
    function geometry() {
      var m = S.moods.length;
      G.n = m >= 9 && m <= 17 ? m : (m > 17 ? 15 : 13);
      G.active = m <= 1 ? Math.floor(G.n / 2) : (G.n === m ? S.mood : Math.round(S.mood * (G.n - 1) / (m - 1)));
      G.step = Math.max(3, Math.round((G.n - 1) / 3));
      G.pitch = G.n <= 13 ? 6 : 5;
      G.x0 = Math.round((KEY_W - ((G.n - 1) * G.pitch + U)) / 2);
    }
    function landmark(i) {
      if (i === 0 || i === G.n - 1) return true;
      return i % G.step === 0 && (G.n - 1 - i) >= 2;
    }
    function quant(lo, hi, v) {
      var steps = Math.max(1, Math.round((hi - lo) / 2));
      return Math.max(lo, Math.min(hi, lo + Math.round(Math.max(0, Math.min(1, v)) * steps) * 2));
    }
    function calm() {
      R.sLevel = 0.45; R.sLow = 0.35; R.sMid = 0.35; R.sHigh = 0.25;
      R.q0 = 12; R.q1L = 8; R.q1R = 8; R.q2 = 6; R.q3 = 4; R.far = []; R.wake = []; R.sPulse = 0.3; R.sMean = 0.3; R.live = false;
    }
    function farAt(k) { return k < R.far.length ? R.far[k] : 2; }
    function playingHeight(i) {
      var d = Math.abs(i - G.active);
      if (d > 3) { var rest = landmark(i) ? 4 : 2; return R.live ? Math.max(rest, farAt(d - 4)) : rest; }
      if (R.live) {
        if (d === 0) return R.q0;
        if (d === 1) return (G.active === 0 || G.active === G.n - 1) ? Math.max(R.q1L, R.q1R) : (i < G.active ? R.q1L : R.q1R);
        if (d === 2) return R.q2;
        return Math.max(R.q3, farAt(0));     // never a notch between the crest and the comb beyond it
      }
      return d === 0 ? 12 : (d === 1 ? 8 : (d === 2 ? 6 : 4));
    }
    function bar(i, top, len, wide, color, alpha) {
      cx.globalAlpha = alpha; cx.fillStyle = color;
      cx.fillRect(G.x0 + i * G.pitch - (wide ? 1 : 0), TOP + top * U, wide ? 2 * U : U, len * U);
    }
    function blade(deg, color, alpha) {
      var len = (MAX_H - 3) * U / 2, a = deg * Math.PI / 180, mx = KEY_W / 2, my = TOP + MID * U;
      cx.globalAlpha = alpha; cx.strokeStyle = color; cx.lineWidth = 1.4 * U;
      cx.beginPath(); cx.moveTo(mx - Math.sin(a) * len, my + Math.cos(a) * len); cx.lineTo(mx + Math.sin(a) * len, my - Math.cos(a) * len); cx.stroke();
    }
    function draw() {
      if (!cx) return;
      var d = Math.min(3, window.devicePixelRatio || 1);
      if (d !== dpr) { dpr = d; cv.width = Math.round(KEY_W * d); cv.height = Math.round(KEY_H * d); }
      cx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cx.clearRect(0, 0, KEY_W, KEY_H);
      var st = S.state, split = st === 'offline' || st === 'failed', i, dist, on, lm, len;
      for (i = 0; i < G.n; i++) {
        dist = Math.abs(i - G.active); on = dist === 0; lm = landmark(i);
        if (st === 'playing') {
          len = playingHeight(i);
          bar(i, MID - Math.floor(len / 2), len, on,
            on ? accent : (dist === 1 ? mix(ink, accent, 0.62) : (dist === 2 ? mix(ink, accent, 0.28) : ink)),
            on ? 1 : (dist === 1 ? 0.92 : (dist === 2 ? 0.72 : (dist === 3 ? 0.48 : (R.live ? (dist <= 5 ? 0.44 : (dist <= 8 ? 0.38 : (lm ? 0.42 : 0.32))) : (lm ? 0.42 : 0.26))))));
        } else if (st === 'stopped') {
          len = on ? 8 : (lm ? 4 : 2);
          bar(i, MID - Math.floor(len / 2), len, false, ink, on ? 0.88 : (lm ? 0.48 : 0.30));
        } else if (st === 'paused') {
          if (dist > 1) { len = lm ? 4 : 2; bar(i, MID - Math.floor(len / 2), len, false, ink, lm ? 0.46 : 0.28); }
          else {
            var cap = on ? 4 : 2, gap = on ? 2 : 3;      // the tine cleaved by an empty band
            bar(i, MID - gap - cap, cap, on, on ? accent : ink, on ? 1 : 0.65);
            bar(i, MID + gap, cap, on, on ? accent : ink, on ? 1 : 0.65);
          }
        } else if (st === 'loading') {
          len = on ? 3 : 2;
          bar(i, MAX_H - len, len, on, on ? accent : ink, on ? 0.95 : (lm ? 0.36 : 0.20));
        } else if (!(i > 3 && i < G.n - 4)) {             // offline, failed: the comb parted around the middle
          len = lm ? 4 : 2;
          bar(i, MID - Math.floor(len / 2), len, false, ink, lm ? 0.42 : 0.28);
        }
      }
      if (st === 'loading') {
        var peak = still() ? 3 : R.bead;
        for (i = 0; i < 7; i++) {
          var slot = Math.min(G.n - 1, Math.round(i * (G.n - 1) / 6)), w = Math.cos((i - peak) * Math.PI / 3.5);
          var cross = Math.max(0, Math.min(MAX_H - 6, Math.round(3.5 - w * 3)));
          cx.globalAlpha = i === peak ? 1 : Math.max(0.38, 0.52 + w * 0.25);
          cx.fillStyle = i === peak ? accent : ink;
          cx.fillRect(G.x0 + slot * G.pitch, TOP + cross * U, 2 * U, 2 * U);
        }
      }
      if (split) {
        if (st === 'offline') {
          cx.globalAlpha = 0.72; cx.fillStyle = ink;
          cx.fillRect(KEY_W / 2 - 9 * U, TOP + MID * U, 4 * U, U); cx.fillRect(KEY_W / 2 + 5 * U, TOP + MID * U, 4 * U, U);
          blade(26, ink, 0.92);
        } else { blade(45, fault, 1); blade(-45, fault, 1); }
        cx.globalAlpha = 0.92; cx.fillStyle = accent;
        cx.fillRect(G.x0 + G.active * G.pitch, TOP + (MAX_H + 1) * U, 2 * U, 2 * U);
      }
      cx.globalAlpha = 1;
    }
    function colours() {
      if (!cx) return;
      var cs = getComputedStyle(root);
      function read(name, fallback) {
        var v = cs.getPropertyValue(name).trim();
        if (!v) return fallback;
        cx.fillStyle = fallback; cx.fillStyle = v;       // the canvas turns any CSS colour into #rrggbb
        return cx.fillStyle;
      }
      ink = read('--bm-ink', ink); accent = read('--bm-accent', accent); fault = read('--bm-fault', fault);
    }
    // One step of the comb: the levels at this second of the track, smoothed, in even steps.
    function resonate() {
      var t = S.track, hop = S.cat ? S.cat.hop : 0;
      if (!t || !t.levels || !hop) return;
      var at = Math.floor(audio.currentTime / hop) * 4;
      if (at < 0 || at + 3 >= t.levels.length) return;
      var f = [0, 0, 0, 0];
      for (var c = 0; c < 4; c++) { var v = parseInt(t.levels.charAt(at + c), 16); f[c] = v >= 0 ? v / 15 : 0; }
      R.sLevel += (f[0] - R.sLevel) * (f[0] > R.sLevel ? 0.40 : 0.22);
      R.sLow += (f[1] - R.sLow) * (f[1] > R.sLow ? 0.36 : 0.20);
      R.sMid += (f[2] - R.sMid) * (f[2] > R.sMid ? 0.38 : 0.22);
      R.sHigh += (f[3] - R.sHigh) * (f[3] > R.sHigh ? 0.44 : 0.25);
      var n0 = quant(8, MAX_H, R.sLevel), n1L = quant(6, MAX_H - 2, R.sLow), n1R = quant(6, MAX_H - 2, R.sMid);
      var n2 = quant(4, Math.max(6, MAX_H - 4), R.sHigh), n3 = (R.sHigh > 0.52 || R.sLevel > 0.68) ? 6 : 4;
      // The beat against its own recent average reaches each tine beyond the crest a step after the one before.
      var x = Math.max(f[1], f[0]);
      R.sPulse += (x - R.sPulse) * (x > R.sPulse ? 0.70 : 0.34);
      R.sMean += (R.sPulse - R.sMean) * 0.08;
      var farCount = Math.max(0, Math.max(G.active, G.n - 1 - G.active) - 3);
      var wk = R.wake.slice(0, farCount); wk.unshift(0.5 + (R.sPulse - R.sMean) * 3.2); R.wake = wk;
      var nf = [];
      for (var k = 0; k < farCount; k++) nf.push(k + 1 < wk.length ? quant(2, k < 4 ? 6 : 4, wk[k + 1]) : 2);
      var same = R.live && n0 === R.q0 && n1L === R.q1L && n1R === R.q1R && n2 === R.q2 && n3 === R.q3 && nf.join() === R.far.join();
      R.live = true; R.q0 = n0; R.q1L = n1L; R.q1R = n1R; R.q2 = n2; R.q3 = n3; R.far = nf;
      if (!same) draw();                                   // a canvas of 100 x 48: no layout, nothing drawn when nothing changed
    }
    function timer() {
      var want = 0;
      if (!S.dead && !document.hidden && !still()) {
        if (S.state === 'playing' && S.track && S.track.levels) want = STEP_MS;
        else if (S.state === 'loading') want = BEAD_MS;
      }
      if (S.tick) { clearInterval(S.tick); S.tick = 0; }
      if (want !== STEP_MS && R.live) { calm(); draw(); }
      if (want === STEP_MS) S.tick = setInterval(resonate, STEP_MS);
      else if (want === BEAD_MS) S.tick = setInterval(function () { R.bead = (R.bead + 1) % 7; draw(); }, BEAD_MS);
    }

    // ---- what is shown ----
    function render() {
      root.setAttribute('data-state', S.state);
      var going = S.state === 'playing' || S.state === 'loading';
      key.setAttribute('aria-label', going ? TEXT.pause : TEXT.play);
      key.title = going ? TEXT.pause : TEXT.play;
      bPlay.textContent = going ? TEXT.pauseShort : TEXT.playShort;
      var canBack = !!(S.cat && S.moods[S.mood] && S.queues[S.moods[S.mood].id] && S.queues[S.moods[S.mood].id].canBack());
      if (S.open) roomBelow();
      bBack.setAttribute('aria-disabled', canBack ? 'false' : 'true');
      var fail = S.state === 'failed' || S.state === 'offline';
      var say = fail ? '' : (S.state === 'playing' ? TEXT.sPlaying + ' ' + moodName() : (S.state === 'paused' ? TEXT.sPaused : (S.state === 'loading' ? TEXT.sLoading : TEXT.sStopped)));
      if (sr.textContent !== say) sr.textContent = say;
      var shown = fail ? S.message : '';
      if (msg.textContent !== shown) msg.textContent = shown;   // a live region: only its text changes
      Array.prototype.forEach.call(list.children, function (li, i) {
        var cur = i === S.mood;
        li.setAttribute('aria-selected', cur ? 'true' : 'false');
        if (!S.open || !list.contains(document.activeElement)) li.tabIndex = cur ? 0 : -1;
      });
      if ('mediaSession' in navigator) {
        try { navigator.mediaSession.playbackState = S.state === 'playing' ? 'playing' : (S.state === 'paused' ? 'paused' : 'none'); } catch (e) { /* older browsers */ }
      }
      geometry(); timer(); draw();
    }
    function setState(st, message) { S.state = st; S.message = message || ''; render(); }
    function buildList() {
      while (list.firstChild) list.removeChild(list.firstChild);
      S.moods.forEach(function (m, i) {
        var li = el('li', 'bm-mood', { role: 'option', 'data-id': m.id });
        li.appendChild(el('span', 'bm-tee', { 'aria-hidden': 'true' }));
        var name = el('span'); name.textContent = m.name; li.appendChild(name);
        li.tabIndex = i === S.mood ? 0 : -1;
        list.appendChild(li);
      });
    }
    function titled() {
      if (!('mediaSession' in navigator) || !window.MediaMetadata) return;
      try { navigator.mediaSession.metadata = new MediaMetadata({ title: moodName(), artist: 'bytie' }); } catch (e) { /* older browsers */ }
    }

    // ---- tracks.json: read when the page opens, and again on a press if that did not arrive ----
    function catalog() {
      if (S.cat) return Promise.resolve(S.cat);
      if (S.catWait) return S.catWait;
      S.catWait = getJson(new URL('tracks.json', baseUrl).href, LIST_MS).then(function (j) {
        var moods = cleanMoods(j && j.moods), by = {}, hop = j && j.hop > 0 && j.hop <= 2 ? +j.hop : 0;
        (j && Array.isArray(j.tracks) ? j.tracks : []).forEach(function (t) {
          if (!t || typeof t.file !== 'string' || !FILE_RE.test(t.file) || typeof t.mood !== 'string') return;
          (by[t.mood] = by[t.mood] || []).push({ file: t.file, seconds: +t.seconds || 0, levels: '', asked: false });
        });
        moods = moods.filter(function (m) { return by[m.id] && by[m.id].length; });
        if (!moods.length) throw new Error('tracks.json has no tracks');
        var was = S.moods[S.mood] ? S.moods[S.mood].id : null, at = 0;
        moods.forEach(function (m, i) { if (m.id === was) at = i; });
        S.moods = moods; S.mood = at; S.cat = { hop: hop, byMood: by }; S.catWait = null;
        var held = S.open && list.contains(document.activeElement);
        buildList();
        if (held) focusOption(S.mood);
        render();
        return S.cat;
      }, function (e) { S.catWait = null; throw e; });
      return S.catWait;
    }
    function q() {
      var id = S.moods[S.mood].id;
      if (!S.queues[id]) S.queues[id] = queue(S.cat.byMood[id].map(function (_, i) { return i; }));
      return S.queues[id];
    }
    function clearTimers() {
      if (S.settle) { clearTimeout(S.settle); S.settle = 0; }
      if (S.loadTimer) { clearTimeout(S.loadTimer); S.loadTimer = 0; }
    }
    // Our own pause. Its pause event is told apart from one the browser or the system caused.
    function hush() { if (!audio.paused) S.own = true; audio.pause(); }
    function offline() { S.want = false; clearTimers(); S.token++; hush(); setState('offline', TEXT.offline); emit('offline'); }
    function stopFailed(text) {
      S.want = false; clearTimers(); S.token++; S.track = null; S.loaded = null;
      hush(); audio.removeAttribute('src');
      setState('failed', text); emit('failed');
    }
    // The level table of one track, asked for when the track loads. Missing or unreadable: the comb
    // stays still for that track and the next load of it asks again.
    function levels(t) {
      if (t.levels || t.asked) return;
      t.asked = true;
      getJson(new URL(t.file.replace(/\.mp3$/, '.json'), baseUrl).href, LIST_MS).then(function (j) {
        var v = j && j.levels;
        if (typeof v !== 'string' || v.length > LEVELS_MAX || !/^[0-9a-f]+$/.test(v)) throw new Error('levels unreadable');
        t.levels = v;
        if (!S.dead && S.track === t) timer();
      }).catch(function () { t.asked = false; });
    }
    function load(index) {
      var t = S.cat.byMood[S.moods[S.mood].id][index];
      S.track = t; S.loaded = t; calm();
      audio.src = new URL(t.file, baseUrl).href;
      levels(t);
      watch(); start();
    }
    // The time a track has to start sounding: after a load, a resume or a stall.
    function watch() {
      var my = S.token;
      if (S.loadTimer) clearTimeout(S.loadTimer);
      S.loadTimer = setTimeout(function () { S.loadTimer = 0; if (my === S.token) broken(); }, LOAD_MS);
    }
    function start() {
      var my = S.token;
      S.own = false;                                       // a pause event still on its way is older than this play()
      var p = audio.play();
      if (p && p.catch) p.catch(function (e) {
        if (my !== S.token || !e || e.name !== 'NotAllowedError') return;   // a broken source arrives as an error event
        // The browser wants a press of its own for sound: the track is ready, the next press plays it.
        S.want = false; S.token++; clearTimers(); setState('paused');
      });
    }
    // A track that will not play: the next one, and after two in a row a stop with a plain message.
    // A mood with one track has no next one: it stops after that one.
    function broken() {
      if (S.loadTimer) { clearTimeout(S.loadTimer); S.loadTimer = 0; }
      if (navigator.onLine === false) { offline(); return; }
      var others = S.cat && S.moods[S.mood] && S.cat.byMood[S.moods[S.mood].id] ? S.cat.byMood[S.moods[S.mood].id].length - 1 : 0;
      if (others < 1) { S.fails = 0; stopFailed(TEXT.failed); return; }
      S.fails++;
      if (S.fails >= 2) { S.fails = 0; stopFailed(TEXT.broken); return; }
      S.token++;
      setState('loading');
      load(q().next());
    }
    // Every press that needs a track comes through here. `pick` asks the queue; `now` never waits.
    // With tracks.json already read, everything up to audio.play() happens before this returns, inside
    // the press: iOS Safari can refuse a play() that comes after a wait, and can suspend a page that
    // is silent on the lock screen. So the first press of a run loads at once. A press within the
    // settle pause of the one before it waits that pause out, and the sound is left as it is until
    // then: five quick skips load twice at most and end on one track. The track the run's first
    // press loaded was passed over, so it does not join the way back.
    function request(pick, now, name) {
      if (navigator.onLine === false) { offline(); return; }
      var at = clock(), first = now || at - S.last >= SETTLE_MS;
      S.last = at;
      S.want = true; S.fails = 0; clearTimers();
      var my = ++S.token;
      if (first) S.passed = null; else if (S.passed) S.passed.unhear();
      setState('loading');
      function go() {
        var index = pick(q());
        if (index === null) { stopFailed(TEXT.failed); return; }
        S.track = null;
        if (name) emit(name);
        if (first) { load(index); S.passed = q(); }
        else S.settle = setTimeout(function () { S.settle = 0; if (my === S.token) load(index); }, SETTLE_MS);
        render();
      }
      if (S.cat) { go(); return; }
      catalog().then(function () {
        if (my !== S.token) return;
        go();
      }, function () {
        if (my !== S.token) return;
        if (navigator.onLine === false) offline(); else stopFailed(TEXT.failed);
      });
    }
    function ready() { return !!(S.loaded && S.cat && q().current() !== null && S.cat.byMood[S.moods[S.mood].id][q().current()] === S.loaded && audio.getAttribute('src') && !audio.error); }
    function pause() {
      S.want = false; S.token++; clearTimers(); hush();
      setState(ready() ? 'paused' : 'stopped'); emit('pause');
    }
    function play() {
      if (ready() && !audio.ended) {
        // The paused track goes on. It may still have to fetch, so this is a load like any other:
        // shown as loading until it sounds, cancelled by a press, timed, and reported when it fails.
        if (navigator.onLine === false && audio.readyState < 3) { offline(); return; }
        S.want = true; S.fails = 0; S.track = S.loaded; clearTimers(); S.token++;
        setState('loading');
        watch(); start();
        emit('play');
        return;
      }
      request(function (qq) { return qq.enter(); }, true, 'play');
    }
    function toggle() { if (S.state === 'playing' || S.state === 'loading') pause(); else play(); }
    function skip() { request(function (qq) { return qq.next(); }, false, 'skip'); }
    function back() {
      if (!S.cat || !q().canBack()) { emit('refused'); return; }
      request(function (qq) { return qq.back(); }, false, 'back');
    }
    function pickMood(i) {
      if (i < 0 || i >= S.moods.length) return;
      if (i === S.mood) { if (S.state !== 'playing' && S.state !== 'loading') play(); return; }
      var id = S.moods[i].id;
      S.mood = i; S.loaded = null;
      // The list can be replaced when tracks.json arrives, so the mood is found again by id.
      request(function () {
        S.moods.forEach(function (m, k) { if (m.id === id) S.mood = k; });
        return q().enter();
      }, false, 'mood');
    }

    // ---- the audio element ----
    audio.addEventListener('playing', function () {
      if (S.settle || audio.paused) return;               // paused: a second press came before this event was handed over
      if (S.loadTimer) { clearTimeout(S.loadTimer); S.loadTimer = 0; }
      S.want = true; S.fails = 0; S.track = S.loaded;
      if (S.cat && S.track) q().markHeard();
      titled();
      setState('playing');
    });
    // Ran dry after it started: it gets the time a load gets, then counts as broken.
    audio.addEventListener('waiting', function () { if (S.state === 'playing') { setState('loading'); watch(); } });
    audio.addEventListener('pause', function () {
      if (!audio.paused || audio.ended) return;           // play() has been called since, or the track ran out
      if (S.own) { S.own = false; return; }               // ours: whoever called hush() has set the state
      // Paused from outside (a call, another app, a media key, a headset), playing or still loading:
      // it rests, and no timer starts anything.
      if (S.state !== 'playing' && S.state !== 'loading') return;
      S.want = false; S.token++; clearTimers();
      setState(ready() ? 'paused' : 'stopped'); emit('pause');
    });
    audio.addEventListener('ended', function () {
      if (S.state !== 'playing') return;
      emit('ended');
      S.token++; setState('loading'); load(q().next());
    });
    audio.addEventListener('error', function () {
      if (!audio.getAttribute('src') || (S.state !== 'loading' && S.state !== 'playing')) return;
      if (S.settle) return;                               // the track being passed over: the settle pause loads another
      broken();
    });

    // ---- the panel ----
    function options() { return Array.prototype.slice.call(list.children); }
    function focusOption(i) {
      var o = options(); if (!o.length) return;
      i = (i + o.length) % o.length;
      o.forEach(function (li, k) { li.tabIndex = k === i ? 0 : -1; });
      o[i].focus();
    }
    // Where the player sits in the page's own flow (narrow windows) the panel opens below the keys:
    // it is kept no taller than the room between the keys and the bottom of the window.
    function roomBelow() {
      var flow = getComputedStyle(root).position !== 'fixed', h = '';
      if (flow) h = Math.max(142, Math.floor((window.innerHeight || 0) - dock.getBoundingClientRect().bottom - 20)) + 'px';
      if (panel.style.maxHeight !== h) panel.style.maxHeight = h;
    }
    function openPanel() {
      if (S.open) return;
      S.open = true; panel.hidden = false; opener.setAttribute('aria-expanded', 'true');
      if (getComputedStyle(root).position !== 'fixed' && dock.scrollIntoView) dock.scrollIntoView({ block: 'nearest' });
      colours(); render(); focusOption(S.mood);
    }
    function closePanel(refocus) {
      if (!S.open) return;
      S.open = false; panel.hidden = true; panel.style.maxHeight = ''; opener.setAttribute('aria-expanded', 'false');
      render();
      if (refocus) opener.focus();
    }
    opener.addEventListener('click', function () { if (S.open) closePanel(true); else openPanel(); });
    key.addEventListener('click', toggle);
    bPlay.addEventListener('click', toggle);
    bSkip.addEventListener('click', skip);
    bBack.addEventListener('click', back);
    list.addEventListener('click', function (ev) {
      var li = ev.target.closest ? ev.target.closest('.bm-mood') : null;
      if (li) { var i = options().indexOf(li); focusOption(i); pickMood(i); }
    });
    panel.addEventListener('keydown', function (ev) {
      var k = ev.key, a = document.activeElement, o = options(), at = o.indexOf(a), btns = [bBack, bPlay, bSkip], bt = btns.indexOf(a);
      if (k === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closePanel(true); return; }
      if (at >= 0) {
        if (k === 'ArrowDown') { ev.preventDefault(); focusOption(at + 1); }
        else if (k === 'ArrowUp') { ev.preventDefault(); focusOption(at - 1); }
        else if (k === 'Home') { ev.preventDefault(); focusOption(0); }
        else if (k === 'End') { ev.preventDefault(); focusOption(o.length - 1); }
        else if (k === 'Enter' || k === ' ') { ev.preventDefault(); pickMood(at); }
        else if (k === 'Tab' && ev.shiftKey) { ev.preventDefault(); bSkip.focus(); }
      } else if (bt >= 0) {
        if (k === 'ArrowRight') { ev.preventDefault(); btns[(bt + 1) % 3].focus(); }
        else if (k === 'ArrowLeft') { ev.preventDefault(); btns[(bt + 2) % 3].focus(); }
        else if (k === 'ArrowUp') { ev.preventDefault(); focusOption(S.mood); }
        else if (k === 'Tab' && !ev.shiftKey && a === bSkip) { ev.preventDefault(); focusOption(S.mood); }
      }
    });
    function outside(ev) {
      if (!S.open || root.contains(ev.target)) return;
      closePanel(false);
      // Focus goes back to the key unless the press landed on something that takes focus itself.
      setTimeout(function () { var a = document.activeElement; if (!a || a === document.body || a === document.documentElement) opener.focus(); }, 0);
    }
    function online() { if (S.state === 'offline') setState(ready() ? 'paused' : 'stopped'); }
    function visible() { timer(); if (!document.hidden) draw(); }
    function motion() { timer(); draw(); }
    function resized() { if (S.open) roomBelow(); }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('online', online);
    window.addEventListener('resize', resized);
    if (mq) { if (mq.addEventListener) mq.addEventListener('change', motion); else if (mq.addListener) mq.addListener(motion); }

    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.setActionHandler('play', function () { if (S.state !== 'playing' && S.state !== 'loading') play(); });
        navigator.mediaSession.setActionHandler('pause', function () { if (S.state === 'playing' || S.state === 'loading') pause(); });
        navigator.mediaSession.setActionHandler('nexttrack', skip);
        navigator.mediaSession.setActionHandler('previoustrack', back);
      } catch (e) { /* a browser without these actions */ }
    }

    buildList(); colours(); render();
    // The list of moods and files, read now so that the first press can play at once. No audio.
    // A failure here is silent: the press asks again and says what went wrong.
    if (navigator.onLine !== false) catalog().catch(function () { /* the press reports it */ });

    var handle = {
      refresh: function () { colours(); render(); },     // after the page changes theme
      destroy: function () {
        S.dead = true; S.token++; clearTimers(); timer();
        hush(); audio.removeAttribute('src');
        document.removeEventListener('pointerdown', outside, true);
        document.removeEventListener('visibilitychange', visible);
        window.removeEventListener('online', online);
        window.removeEventListener('resize', resized);
        if (mq) { if (mq.removeEventListener) mq.removeEventListener('change', motion); else if (mq.removeListener) mq.removeListener(motion); }
        if ('mediaSession' in navigator) ['play', 'pause', 'nexttrack', 'previoustrack'].forEach(function (a) { try { navigator.mediaSession.setActionHandler(a, null); } catch (e) { /* not set */ } });
        if (root.parentNode) root.parentNode.removeChild(root);
        mount.bytieMusic = null;
      }
    };
    mount.bytieMusic = handle;
    return handle;
  }

  window.bytieMusic = { init: init };

  // A page that carries the mount element needs no call of its own.
  function auto() {
    var m = document.querySelector('[data-bytie-music]');
    if (!m) return;
    var moods = (m.getAttribute('data-moods') || '').split(',').map(function (s) {
      var at = s.indexOf(':');
      return at > 0 ? { id: s.slice(0, at).trim(), name: s.slice(at + 1) } : null;
    });
    init({ mount: m, base: m.getAttribute('data-bytie-music') || 'music/', moods: moods });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', auto); else auto();
})();
