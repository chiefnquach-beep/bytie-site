// Waitlist form. Sends email, consent_version and source to one table; nothing else.
// No cookies, no storage, no analytics.
(function () {
  'use strict';
  var URL_ = 'https://urkvmbesasulngyugoas.supabase.co/rest/v1/waitlist';
  var KEY = 'sb_publishable_V7NGuRRSqDNsLh8BFgPsGw_BDRrz1NG';   // public anon key: insert only, the table cannot be read with it
  var OK = "You're on the list. One email when it's ready.";
  var FAIL = 'Could not save. Try again later.';
  var form = document.getElementById('waitlist'), status = document.getElementById('wl-status');
  if (!form || !status) return;
  var email = form.elements.email, consent = form.elements.consent, trap = form.elements.website;
  var btn = form.querySelector('button');
  var busy = false;

  function say(text, bad) { status.textContent = text; status.classList.toggle('err', !!bad); }
  function done() {
    say(OK, false); form.hidden = true;
    status.focus();                                           // the focused button is gone with the form: keep focus on the message, not BODY
    document.dispatchEvent(new Event('bytie:pulse'));
  }
  function source() {
    var s = '';
    try { s = new URLSearchParams(location.search).get('utm_source') || ''; } catch (e) { s = ''; }
    // only unreserved URL characters and "/": a control character or half an emoji makes the database refuse the row
    return (s || location.pathname).replace(/[^A-Za-z0-9._~\/-]/g, '').slice(0, 64) || '/';
  }

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (busy) return;
    if (trap.value) { done(); return; }                       // a bot filled the hidden field: store nothing
    var addr = email.value.trim().toLowerCase();
    if (addr.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) { say('Enter a valid email address.', true); email.focus(); return; }
    if (!consent.checked) { say('Tick the box to join.', true); consent.focus(); return; }
    busy = true; btn.disabled = true; say('Sending.', false);
    var ctl = window.AbortController ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, 15000) : 0;
    fetch(URL_, {
      method: 'POST',
      headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ email: addr, consent_version: 'w1', source: source() }),
      credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: ctl ? ctl.signal : undefined
    }).then(function (res) {
      if (res.status === 201 || res.status === 409) done();   // a duplicate reads the same as a new address
      else say(FAIL, true);
    }).catch(function () { say(FAIL, true); }).then(function () {
      clearTimeout(timer); busy = false; btn.disabled = false;
    });
  });
})();
