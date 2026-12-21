// Background trace, ported from the bytie app (#viz canvas, "scope" mode, Cipher colours).
// Reacts to pointer and touch movement; a "bytie:pulse" event on document raises the energy.
// Draws nothing under prefers-reduced-motion and parks while the tab is hidden.
// Motion runs on real elapsed time, drawn on every animation frame, so the speed, the trail length and
// the pointer easing are the same at 60, 120 or 144 Hz and a late frame does not show as a hitch.
(function () {
  'use strict';
  var cv = document.getElementById('viz');
  if (!cv || !cv.getContext) return;
  var cx = cv.getContext('2d');
  if (!cx) return;
  var mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var V = { energy: 0.2, px: 0.5, py: 0.5, tx: 0.5, ty: 0.5, t: 0 };   // px, py are drawn; tx, ty are where the pointer is
  var W = 0, H = 0, raf = 0, last = 0;
  var MAX_PX = 2100000;        // backing-store budget: full 2x on a phone, about 1x on a 1080p window (it shows at opacity .32)
  var SPEED = 0.54;            // trace time per second, times (0.7 + energy) (was 2 x 0.009 per 33 ms frame)
  var CALM = 1.827;            // energy settles to 0.12 at this rate per second (was 2 x 3% per 33 ms frame)
  var FADE = 0.61;             // share of the trail left after 33.3 ms (was one 0.39 fill per 33 ms frame)
  var EASE = 10;               // pointer easing rate per second (about 0.1 s to close most of the gap)

  function still() { return !!(mq && mq.matches); }
  function size() {
    var cw = cv.clientWidth, ch = cv.clientHeight;
    var d = Math.min(2, window.devicePixelRatio || 1, Math.sqrt(MAX_PX / Math.max(1, cw * ch)));
    var w = Math.round(cw * d), h = Math.round(ch * d);
    if (w === W && h === H) return;
    W = cv.width = w; H = cv.height = h;
  }
  function steer(x, y) {
    var w = cv.clientWidth || 1, h = cv.clientHeight || 1;
    V.tx = Math.min(1, Math.max(0, x / w)); V.ty = Math.min(1, Math.max(0, y / h));
  }
  function bump(n, cap) { V.energy = Math.min(cap, V.energy + n); }
  // synthetic "audio": a few detuned oscillators; energy is the volume knob
  function wave(x, t) {
    return Math.sin(x * 6 + t * 2.1) * 0.5 + Math.sin(x * 13.7 - t * 3.3) * 0.3 + Math.sin(x * 29 + t * 5.2 + Math.sin(t)) * 0.2;
  }
  function frame(ts) {
    raf = 0;
    if (still() || document.hidden) { cx.clearRect(0, 0, W, H); last = 0; return; }   // parked until visibility or the motion setting changes
    raf = requestAnimationFrame(frame);
    var ms = last ? ts - last : 16.7;                                       // first frame after a park counts as one normal frame
    last = ts;
    if (ms <= 0) return;
    if (ms > 50) ms = 50;                                                   // a stall slows the trace for a moment instead of jumping it
    var dt = ms / 1000, ease = 1 - Math.exp(-dt * EASE);
    V.t += SPEED * (0.7 + V.energy) * dt;
    V.energy += (0.12 - V.energy) * (1 - Math.exp(-dt * CALM));
    V.px += (V.tx - V.px) * ease; V.py += (V.ty - V.py) * ease;
    var t = V.t, e = V.energy;
    cx.fillStyle = 'rgba(2,6,4,' + (1 - Math.pow(FADE, ms / 33.333)).toFixed(4) + ')'; cx.fillRect(0, 0, W, H);   // phosphor trails, same length at any frame rate
    cx.lineWidth = Math.max(1, W / 420);
    for (var k = 0; k < 2; k++) {
      cx.beginPath();
      var cy = H * (0.35 + 0.3 * k) + (V.py - 0.5) * H * 0.15;
      for (var i = 0; i <= 120; i++) {
        var x = i / 120, warp = Math.exp(-Math.pow(x - V.px, 2) * 30) * 1.5;
        var y = cy + wave(x + k * 0.37, t + k) * H * 0.06 * (0.6 + e) * (1 + warp);
        if (i) cx.lineTo(x * W, y); else cx.moveTo(0, y);
      }
      cx.strokeStyle = 'rgba(54,194,106,' + (0.5 - k * 0.2) + ')'; cx.stroke();
    }
  }
  function kick() { if (!raf) raf = requestAnimationFrame(frame); }

  size();
  if (window.ResizeObserver) new ResizeObserver(size).observe(cv);
  window.addEventListener('resize', size);
  window.addEventListener('pointermove', function (ev) { steer(ev.clientX, ev.clientY); }, { passive: true });
  window.addEventListener('pointerdown', function (ev) { steer(ev.clientX, ev.clientY); bump(0.25, 1.6); }, { passive: true });
  window.addEventListener('touchmove', function (ev) { var p = ev.touches[0]; if (p) steer(p.clientX, p.clientY); }, { passive: true });
  document.addEventListener('bytie:pulse', function () { V.energy = 2; kick(); });
  document.addEventListener('visibilitychange', kick);
  if (mq) { if (mq.addEventListener) mq.addEventListener('change', kick); else if (mq.addListener) mq.addListener(kick); }
  kick();
})();
