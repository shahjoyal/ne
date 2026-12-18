(function () {
'use strict';

var app = document.getElementById('app');
var syncEl = document.getElementById('sync');
var state = null;      // everything loaded from the server
var info = {};         // storage description shown in Host mode
var mode = 'host';
var game = null;

var ROUND = {
  r1: { n: 1, title: 'Guess the Movie', sub: 'Which film is this scene from?', kind: 'image', add: 'Add scenes', ph: 'Movie name' },
  r2: { n: 2, title: 'Guess the Hero', sub: 'Listen to the entry song. Who is the hero?', kind: 'audio', add: 'Add songs', ph: 'Hero name' },
  r3: { n: 3, title: 'Guess the Movie by Musical Scene', sub: 'Which film is this song scene from?', kind: 'image', add: 'Add scenes', ph: 'Movie name' },
  r4: { n: 4, title: 'Guess the Couple', sub: 'Match each star with their partner before time runs out.' }
};

function $(sel, root) { return (root || document).querySelector(sel); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

/* ---------- server calls and save status ---------- */
var inflight = 0, syncErr = '';
var pending = {}, timers = {};
function setSync() {
  if (!syncEl) return;
  syncEl.className = 'sync' + (syncErr ? ' err' : '');
  syncEl.textContent = syncErr ? 'Not saved: ' + syncErr : (inflight > 0 || Object.keys(pending).length ? 'Saving…' : 'All changes saved');
}
function api(method, url, body, isForm) {
  var o = { method: method, credentials: 'same-origin', headers: {} };
  if (isForm) o.body = body;
  else if (body !== undefined) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(body); }
  inflight++; setSync();
  return fetch(url, o).then(function (r) {
    return r.json().catch(function () { return {}; }).then(function (j) {
      if (r.status === 401) { showLogin(); throw new Error('Please log in again.'); }
      if (!r.ok) throw new Error(j.error || 'Request failed (' + r.status + ')');
      syncErr = ''; return j;
    });
  }).catch(function (e) { syncErr = e.message; throw e; })
    .then(function (v) { inflight--; setSync(); return v; }, function (e) { inflight--; setSync(); throw e; });
}
function later(key, fn) {
  pending[key] = fn; clearTimeout(timers[key]); setSync();
  timers[key] = setTimeout(function () { run(key); }, 600);
}
function run(key) {
  var fn = pending[key]; if (!fn) return;
  delete pending[key]; clearTimeout(timers[key]);
  fn().catch(function () {}); setSync();
}
function flush() { Object.keys(pending).forEach(run); }
function cancel(key) { delete pending[key]; clearTimeout(timers[key]); setSync(); }
window.addEventListener('beforeunload', flush);

/* ---------- loading ---------- */
function build(d) {
  var s = { settings: d.settings, r1: [], r2: [], r3: [], couples: d.couples, players: d.players, session: { awards: {}, r4: {}, used: d.settings.used || [] } };
  d.questions.forEach(function (q) { if (s[q.round]) s[q.round].push(q); });
  d.awards.forEach(function (a) { (s.session.awards[a.questionId] = s.session.awards[a.questionId] || {})[a.playerId] = true; });
  d.r4.forEach(function (r) { s.session.r4[r.playerId] = { matched: r.matched, timeMs: r.timeMs }; });
  return s;
}
function load() { return api('GET', '/api/state').then(function (d) { state = build(d); }); }

/* ---------- helpers ---------- */
function ready(k) { return state[k].filter(function (x) { return x.url; }); }
function pairsReady() { return state.couples.filter(function (c) { return c.a.trim() && c.b.trim(); }); }
function pl() { return state.players.filter(function (p) { return p.name.trim(); }); }
function noun() { return state.settings.pmode === 'teams' ? 'Group' : 'Player'; }
function pts(k) { return state.settings.points[k]; }
function activeRounds() {
  var r = ['r1', 'r2', 'r3'].filter(function (k) { return ready(k).length; });
  if (pairsReady().length >= 2) r.push('r4');
  return r;
}
function r4of(pid) { return state.session.r4[pid]; }
function roundScore(pid, k) {
  if (k === 'r4') { var r = r4of(pid); return (r ? r.matched : 0) * pts('r4'); }
  var n = 0;
  state[k].forEach(function (q) { var a = state.session.awards[q.id]; if (a && a[pid]) n++; });
  return n * pts(k);
}
function totalScore(pid) { return ['r1', 'r2', 'r3', 'r4'].reduce(function (s, k) { return s + roundScore(pid, k); }, 0); }
function fmtT(ms) { var sec = ms / 1000, m = Math.floor(sec / 60), r = sec - m * 60; return m + ':' + (r < 10 ? '0' : '') + r.toFixed(1); }
function fmt(ms) { var s = Math.ceil(ms / 1000); var m = Math.floor(s / 60); var r = s % 60; return m + ':' + (r < 10 ? '0' : '') + r; }
function shuffle(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }

function boardHtml(sortKey, title, sub) {
  var rounds = activeRounds(), hasR4 = rounds.indexOf('r4') >= 0;
  var useTime = (sortKey === 'r4' || sortKey === 'total');
  var rows = pl().map(function (p) {
    var r = r4of(p.id);
    return { p: p, tot: totalScore(p.id), by: sortKey === 'total' ? totalScore(p.id) : roundScore(p.id, sortKey), time: (r && typeof r.timeMs === 'number') ? r.timeMs : Infinity };
  });
  rows.sort(function (a, b) {
    if (b.by !== a.by) return b.by - a.by;
    if (useTime && a.time !== b.time) return a.time < b.time ? -1 : 1;
    return b.tot - a.tot || a.p.name.localeCompare(b.p.name);
  });
  var h = '<div class="kicker">' + esc(sub || '') + '</div><h2 class="big" style="font-size:clamp(2rem,7vw,4rem)">' + esc(title) + '</h2>';
  h += '<div class="tscroll"><table class="btable"><thead><tr><th class="rk">#</th><th>' + noun() + '</th>';
  rounds.forEach(function (k) { h += '<th class="num ' + (sortKey === k ? 'sortcol' : '') + '">R' + ROUND[k].n + '</th>'; });
  if (hasR4) h += '<th class="num">R4 time</th>';
  h += '<th class="num">Total</th></tr></thead><tbody>';
  var rank = 0, prev = null, prevT = null;
  rows.forEach(function (r, i) {
    if (r.by !== prev || (useTime && r.time !== prevT)) { rank = i + 1; prev = r.by; prevT = r.time; }
    h += '<tr class="' + (rank <= 3 && r.by > 0 ? 'r' + rank : '') + '"><td class="rk">' + rank + '</td><td>' + esc(r.p.name) + '</td>';
    rounds.forEach(function (k) { h += '<td class="num ' + (sortKey === k ? 'sortcol' : '') + '">' + roundScore(r.p.id, k) + '</td>'; });
    if (hasR4) h += '<td class="num tm">' + (isFinite(r.time) ? fmtT(r.time) : '–') + '</td>';
    h += '<td class="num tot">' + r.tot + '</td></tr>';
  });
  return h + '</tbody></table></div>';
}

/* ---------- login ---------- */
function showLogin(msg) {
  document.body.classList.add('loggedout');
  stopAudio(); stopTimer(); game = null; state = null;
  app.innerHTML = '<div class="login"><h1>Bollywood Mania</h1><p>Enter the host password to continue.</p>'
    + '<form id="lf"><label for="pw">Password</label><input class="txt" id="pw" type="password" autocomplete="current-password" required>'
    + '<button class="btn primary xl" type="submit">Log in</button><p class="err" id="lerr" role="alert">' + esc(msg || '') + '</p></form></div>';
  var f = $('#lf');
  $('#pw').focus();
  f.addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('button', f); btn.disabled = true;
    fetch('/api/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: $('#pw').value }) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (x) {
        if (!x.ok) { $('#lerr').textContent = x.j.error || 'Could not log in.'; btn.disabled = false; return; }
        start();
      }).catch(function () { $('#lerr').textContent = 'Could not reach the server.'; btn.disabled = false; });
  });
}
function start() {
  fetch('/api/me', { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (m) {
    if (!m.authed) { showLogin(); return; }
    info = m.storage || {};
    document.body.classList.remove('loggedout');
    return load().then(function () { setMode(location.hash === '#play' ? 'play' : 'host'); });
  }).catch(function () { app.innerHTML = '<div class="login"><h1>Bollywood Mania</h1><p>Could not reach the server.</p></div>'; });
}
document.getElementById('logout').addEventListener('click', function () {
  flush();
  fetch('/api/logout', { method: 'POST', credentials: 'same-origin' }).then(function () { showLogin(); });
});

/* ---------- host view ---------- */
function chipHtml(label, n, min) { return '<span class="chip ' + (n >= min ? 'ok' : '') + '">' + label + ': ' + n + '</span>'; }

function renderHost() {
  var np = pairsReady().length;
  var html = '<div class="host">';
  html += '<section class="summary"><div><h1>Set up the party</h1>'
    + '<p>Upload your scenes and songs, type the answers, and list the couples. Every change is saved to your database as you type. When you are done, start the game and put this screen on the TV.</p>'
    + '<div class="counts">' + chipHtml('Round 1 scenes', ready('r1').length, 1) + chipHtml('Round 2 songs', ready('r2').length, 1) + chipHtml('Round 3 scenes', ready('r3').length, 1) + chipHtml('Round 4 couples', np, 2) + chipHtml(noun() + 's', pl().length, 1) + '</div>'
    + '<div class="storage">Data: ' + esc(info.db || '') + ' · Files: ' + esc(info.media || '') + '</div></div>'
    + '<button class="btn primary xl" data-act="start">Start the game</button></section>';
  html += scoringSection();
  ['r1', 'r2', 'r3'].forEach(function (k) { html += roundSection(k); });
  html += couplesSection();
  html += '<p class="note">Answers stay hidden in Game mode until you press Reveal answer. Switch to Game mode at any time to test a round.</p></div>';
  app.innerHTML = html;
}

function scoringSection() {
  var T = noun();
  var h = '<section class="rsec"><div class="rhead"><div><h2><span>Scoring</span> · ' + T + 's and points</h2><p>Add who is playing. In Game mode you tap who got each answer right, and the leaderboard updates by round.</p></div>'
    + '<div class="seg" role="group" aria-label="Score by">'
    + '<button data-act="set-pmode" data-v="players" aria-pressed="' + (state.settings.pmode === 'players') + '">Individual players</button>'
    + '<button data-act="set-pmode" data-v="teams" aria-pressed="' + (state.settings.pmode === 'teams') + '">Groups</button></div></div>';
  h += '<div class="pairs">';
  if (!state.players.length) h += '<div class="empty">No ' + T.toLowerCase() + 's yet. Add them below, or leave this empty to play without scoring.</div>';
  state.players.forEach(function (p, i) {
    h += '<div class="prow"><input class="txt" id="pn-' + i + '" type="text" maxlength="80" placeholder="' + T + ' name" value="' + esc(p.name) + '" data-f="pname" data-i="' + i + '" autocomplete="off">'
      + '<button class="btn small ghost" data-act="remove-player" data-i="' + i + '" aria-label="Remove ' + T.toLowerCase() + ' ' + (i + 1) + '">Remove</button></div>';
  });
  h += '</div><div class="addrow"><button class="btn small gold" data-act="add-player">Add ' + T.toLowerCase() + '</button></div>';
  h += '<div class="ptsgrid">'
    + ['r1', 'r2', 'r3'].map(function (k) { return '<label for="pt-' + k + '">Round ' + ROUND[k].n + ' · points per right answer<input class="txt" id="pt-' + k + '" type="number" min="0" step="1" value="' + pts(k) + '" data-f="points" data-k="' + k + '"></label>'; }).join('')
    + '<label for="pt-r4">Round 4 · points per matched couple<input class="txt" id="pt-r4" type="number" min="0" step="1" value="' + pts('r4') + '" data-f="points" data-k="r4"></label></div>';
  h += '<div class="addrow"><button class="btn small ghost" data-act="reset-scores" id="reset-scores">Reset all scores</button><span class="note" id="reset-note" style="align-self:center">Scores are saved until you reset them.</span></div></section>';
  return h;
}

function roundSection(k) {
  var R = ROUND[k], items = state[k], isAudio = R.kind === 'audio';
  var h = '<section class="rsec"><div class="rhead"><div><h2><span>Round ' + R.n + '</span> · ' + R.title + '</h2><p>' + R.sub + '</p></div>'
    + '<div class="addrow"><span class="btn gold small filebtn">' + R.add + ' (pick several)<input type="file" multiple accept="' + (isAudio ? 'audio/*' : 'image/*') + '" data-act="add-files" data-k="' + k + '" aria-label="' + R.add + '"></span>'
    + '<button class="btn small ghost" data-act="add-empty" data-k="' + k + '">Add empty card</button></div></div>';
  if (!items.length) {
    h += '<div class="empty">No ' + (isAudio ? 'songs' : 'scenes') + ' yet. Use “' + R.add + '” to upload ' + (isAudio ? 'the entry songs' : 'the images') + ' in one go.</div>';
  } else {
    h += '<div class="cards">';
    items.forEach(function (it, i) {
      h += '<div class="mc"><div class="top"><span>' + (isAudio ? 'Song ' : 'Scene ') + (i + 1) + '</span><button class="btn small ghost" data-act="remove" data-k="' + k + '" data-i="' + i + '" aria-label="Remove card ' + (i + 1) + '">Remove</button></div>';
      if (isAudio) {
        h += '<div class="thumb audio-thumb">' + (it.url ? '<strong style="color:var(--fg)">' + esc(it.name || 'Audio added') + '</strong><audio controls preload="none" src="' + esc(it.url) + '" style="width:100%;max-width:100%"></audio>' : 'Click to choose an audio file')
          + '<input type="file" accept="audio/*" data-act="replace" data-k="' + k + '" data-i="' + i + '" aria-label="Choose audio for song ' + (i + 1) + '" ' + (it.url ? 'style="height:28px;bottom:auto;top:0"' : '') + '></div>';
      } else {
        h += '<div class="thumb">' + (it.url ? '<img alt="Scene ' + (i + 1) + '" loading="lazy" src="' + esc(it.url) + '"><div class="ov">Click to replace</div>' : 'Click to choose an image')
          + '<input type="file" accept="image/*" data-act="replace" data-k="' + k + '" data-i="' + i + '" aria-label="Choose image for scene ' + (i + 1) + '"></div>';
      }
      h += '<input class="txt" type="text" maxlength="200" id="ans-' + k + '-' + i + '" placeholder="' + R.ph + ' (your answer)" value="' + esc(it.answer) + '" data-f="answer" data-k="' + k + '" data-i="' + i + '" autocomplete="off"></div>';
    });
    h += '</div>';
  }
  return h + '</section>';
}

function couplesSection() {
  var R = ROUND.r4, pool = pairsReady().length, per = state.settings.perTurn || 6;
  var h = '<section class="rsec"><div class="rhead"><div><h2><span>Round 4</span> · ' + R.title + '</h2><p>Type each pair once. Every turn draws random couples from this list and mixes the names across two boxes, so a later player never sees the same set. Keep far more couples here than you show per turn.</p></div>'
    + '<div class="timerbox"><label for="perturn">Couples per turn</label><input class="txt" id="perturn" type="number" min="2" max="30" step="1" value="' + per + '" data-f="perTurn">'
    + '<label for="timer-sec">Time limit (seconds)</label><input class="txt" id="timer-sec" type="number" min="10" max="600" step="5" value="' + state.settings.timer + '" data-f="timer"></div></div>';
  h += '<p class="note">' + pool + ' couples in the pool. ' + (pool >= per * 2 ? 'Enough for about ' + Math.floor(pool / per) + ' players with different sets.' : 'Add more couples so each player gets a different set.') + '</p>';
  h += '<div class="pairs">';
  state.couples.forEach(function (c, i) {
    h += '<div class="pair"><input class="txt" id="ca-' + i + '" type="text" maxlength="80" placeholder="First name" value="' + esc(c.a) + '" data-f="a" data-i="' + i + '" autocomplete="off">'
      + '<span class="amp" aria-hidden="true">&amp;</span>'
      + '<input class="txt" id="cb-' + i + '" type="text" maxlength="80" placeholder="Their partner" value="' + esc(c.b) + '" data-f="b" data-i="' + i + '" autocomplete="off">'
      + '<button class="btn small ghost" data-act="remove-pair" data-i="' + i + '" aria-label="Remove pair ' + (i + 1) + '">Remove</button></div>';
  });
  h += '</div><div class="addrow"><button class="btn small" data-act="add-pair">Add a couple</button><button class="btn small ghost" data-act="add-examples">Add example couples</button></div></section>';
  return h;
}

/* host: uploads */
function uploadFiles(k, files) {
  var list = Array.prototype.slice.call(files).sort(function (a, b) { return a.name.localeCompare(b.name, undefined, { numeric: true }); });
  app.classList.add('busy');
  var chain = Promise.resolve();
  list.forEach(function (f) {
    chain = chain.then(function () {
      var fd = new FormData(); fd.append('round', k); fd.append('file', f);
      return api('POST', '/api/questions', fd, true).then(function (q) { state[k].push(q); renderHost(); app.classList.add('busy'); });
    });
  });
  chain.catch(function () {}).then(function () { app.classList.remove('busy'); renderHost(); });
}
app.addEventListener('change', function (e) {
  var t = e.target, act = t.getAttribute('data-act');
  if (!act || !t.files || !t.files.length) return;
  if (act === 'add-files') uploadFiles(t.getAttribute('data-k'), t.files);
  if (act === 'replace') {
    var k = t.getAttribute('data-k'), it = state[k][+t.getAttribute('data-i')];
    var fd = new FormData(); fd.append('file', t.files[0]);
    app.classList.add('busy');
    api('PUT', '/api/questions/' + it.id, fd, true).then(function (q) { it.url = q.url; it.name = q.name; }).catch(function () {}).then(function () { app.classList.remove('busy'); renderHost(); });
  }
});

/* host: typing (saved shortly after you stop) */
app.addEventListener('input', function (e) {
  var t = e.target, f = t.getAttribute('data-f');
  if (!f) return;
  var k = t.getAttribute('data-k'), i = +t.getAttribute('data-i');
  if (f === 'answer') { var q = state[k][i]; q.answer = t.value; later('q' + q.id, function () { return api('PUT', '/api/questions/' + q.id, { answer: q.answer }); }); }
  else if (f === 'pname') { var p = state.players[i]; p.name = t.value; later('p' + p.id, function () { return api('PUT', '/api/players/' + p.id, { name: p.name }); }); }
  else if (f === 'a' || f === 'b') { var c = state.couples[i]; c[f] = t.value; later('c' + c.id, function () { return api('PUT', '/api/couples/' + c.id, { a: c.a, b: c.b }); }); }
  else if (f === 'points') { var pv = parseFloat(t.value); state.settings.points[k] = isNaN(pv) || pv < 0 ? 0 : pv; saveSettings(); }
  else if (f === 'perTurn') { var pt = parseInt(t.value, 10); if (pt >= 2) { state.settings.perTurn = Math.min(pt, 30); saveSettings(); } }
  else if (f === 'timer') { var v = parseInt(t.value, 10); if (v >= 5) { state.settings.timer = Math.min(v, 3600); saveSettings(); } }
});
function saveSettings() {
  var s = state.settings;
  later('settings', function () { return api('PUT', '/api/settings', { pmode: s.pmode, timer: s.timer, perTurn: s.perTurn, points: s.points }); });
}

/* host and game: clicks */
app.addEventListener('click', function (e) {
  var b = e.target.closest('[data-act]');
  if (!b || b.tagName === 'INPUT') return;
  var act = b.getAttribute('data-act'), k = b.getAttribute('data-k'), i = +b.getAttribute('data-i');
  if (act === 'add-empty') { api('POST', '/api/questions', { round: k }).then(function (q) { state[k].push(q); renderHost(); }).catch(function () {}); }
  else if (act === 'remove') { var q = state[k][i]; cancel('q' + q.id); state[k].splice(i, 1); delete state.session.awards[q.id]; renderHost(); api('DELETE', '/api/questions/' + q.id).catch(function () {}); }
  else if (act === 'add-pair') { api('POST', '/api/couples', { a: '', b: '' }).then(function (c) { state.couples.push(c); renderHost(); var el = $('#ca-' + (state.couples.length - 1)); if (el) el.focus(); }).catch(function () {}); }
  else if (act === 'remove-pair') { var c = state.couples[i]; cancel('c' + c.id); state.couples.splice(i, 1); renderHost(); api('DELETE', '/api/couples/' + c.id).catch(function () {}); }
  else if (act === 'add-examples') { api('POST', '/api/couples/seed').then(function (list) { state.couples = list; renderHost(); }).catch(function () {}); }
  else if (act === 'set-pmode') { state.settings.pmode = b.getAttribute('data-v'); saveSettings(); renderHost(); }
  else if (act === 'add-player') { api('POST', '/api/players', { name: '' }).then(function (p) { state.players.push(p); renderHost(); var pe = $('#pn-' + (state.players.length - 1)); if (pe) pe.focus(); }).catch(function () {}); }
  else if (act === 'remove-player') {
    var gone = state.players[i]; cancel('p' + gone.id); state.players.splice(i, 1);
    delete state.session.r4[gone.id];
    Object.keys(state.session.awards).forEach(function (qid) { delete state.session.awards[qid][gone.id]; });
    renderHost(); api('DELETE', '/api/players/' + gone.id).catch(function () {});
  }
  else if (act === 'reset-scores') {
    if (!b.getAttribute('data-armed')) { b.setAttribute('data-armed', '1'); b.textContent = 'Tap again to erase all scores'; b.classList.add('primary'); }
    else { state.session = { awards: {}, r4: {}, used: [] }; renderHost(); api('DELETE', '/api/scores').then(function () { var rn = $('#reset-note'); if (rn) rn.textContent = 'All scores cleared.'; }).catch(function () {}); }
  }
  else if (act === 'award') {
    var st0 = game.steps[game.s], qid = st0.it.id, pid = b.getAttribute('data-pid');
    var aw = state.session.awards; aw[qid] = aw[qid] || {};
    var on = !aw[qid][pid]; if (on) aw[qid][pid] = true; else delete aw[qid][pid];
    renderPlay();
    api('PUT', '/api/awards', { questionId: qid, playerId: pid, on: on }).catch(function () {});
  }
  else if (act === 'cp-player') { game.cpPlayer = b.getAttribute('data-pid'); renderPlay(); }
  else if (act === 'cp-again') { game.cp = null; game.cpPlayer = null; renderPlay(); }
  else if (act === 'g-board') { game.showBoard = !game.showBoard; renderPlay(); }
  else if (act === 'start') { setMode('play'); }
  else if (act === 'g-next') go(1);
  else if (act === 'g-prev') go(-1);
  else if (act === 'g-primary') primary();
  else if (act === 'g-disc') toggleAudio();
  else if (act === 'g-restart') { startGame(); }
  else if (act === 'g-hostmode') { setMode('host'); }
  else if (act === 'g-fs') { try { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(function () {}); } catch (err) {} }
  else if (act === 'cp-start') cpStart();
  else if (act === 'cp-show') { game.cp.showAnswers = true; renderPlay(); }
});

/* ---------- game ---------- */
function buildSteps() {
  var s = [{ t: 'title' }];
  ['r1', 'r2', 'r3'].forEach(function (k) {
    var items = ready(k);
    if (!items.length) return;
    s.push({ t: 'intro', k: k });
    items.forEach(function (it, i) { s.push({ t: 'q', k: k, i: i, n: items.length, it: it }); });
    if (pl().length) s.push({ t: 'board', k: k });
  });
  if (pairsReady().length >= 2) { s.push({ t: 'intro', k: 'r4' }); s.push({ t: 'couples' }); if (pl().length) s.push({ t: 'board', k: 'r4' }); }
  s.push({ t: 'end' });
  return s;
}
function startGame() {
  stopAudio(); stopTimer();
  game = { steps: buildSteps(), s: 0, revealed: false, cp: null, cpPlayer: null, showBoard: false };
  renderPlay();
}
function go(d) {
  var n = game.s + d;
  if (n < 0 || n >= game.steps.length) return;
  stopAudio(); stopTimer();
  game.s = n; game.revealed = false; game.cp = null; game.cpPlayer = null; game.showBoard = false;
  renderPlay();
  window.scrollTo(0, 0);
}
function primary() {
  var st = game.steps[game.s];
  if (st.t === 'q' && !game.revealed) { game.revealed = true; renderPlay(); return; }
  go(1);
}

/* audio */
var audio = null;
function stopAudio() { if (audio) { try { audio.pause(); } catch (e) {} audio = null; } }
function toggleAudio() {
  var st = game.steps[game.s];
  var disc = $('.disc'), bar = $('.progress i');
  if (audio) { if (audio.paused) { audio.play().catch(function () {}); disc.classList.add('on'); } else { audio.pause(); disc.classList.remove('on'); } return; }
  audio = new Audio(st.it.url);
  audio.addEventListener('timeupdate', function () { if (audio && audio.duration && bar) bar.style.width = (audio.currentTime / audio.duration * 100) + '%'; });
  audio.addEventListener('ended', function () { if (disc) disc.classList.remove('on'); audio = null; if (bar) bar.style.width = '0'; });
  audio.play().then(function () { if (disc) disc.classList.add('on'); }).catch(function () {});
}

/* couples round */
var tick = null;
function stopTimer() { if (tick) { clearInterval(tick); tick = null; } }
function cpFinish() {
  var cp = game.cp; cp.over = true; stopTimer();
  cp.timeMs = cp.score > 0 ? cp.lastAt : null;
  if (game.cpPlayer) {
    var pid = game.cpPlayer;
    state.session.r4[pid] = { matched: cp.score, timeMs: cp.timeMs };
    api('PUT', '/api/r4', { playerId: pid, matched: cp.score, timeMs: cp.timeMs }).catch(function () {});
  }
}
function cpDraw() {
  var pool = pairsReady(), N = Math.min(Math.max(2, state.settings.perTurn || 6), pool.length);
  var used = state.session.used, unused = pool.filter(function (p) { return used.indexOf(p.id) < 0; });
  var chosen = shuffle(unused).slice(0, N);
  if (chosen.length < N) {
    var ids = chosen.map(function (p) { return p.id; });
    var rest = shuffle(pool.filter(function (p) { return ids.indexOf(p.id) < 0; })).slice(0, N - chosen.length);
    chosen = chosen.concat(rest);
    state.session.used = chosen.map(function (p) { return p.id; });
  } else {
    state.session.used = used.concat(chosen.map(function (p) { return p.id; }));
  }
  api('PUT', '/api/used', { used: state.session.used }).catch(function () {});
  return chosen;
}
function cpStart() {
  if (pl().length && !game.cpPlayer) return;
  var ps = cpDraw().map(function (p, i) { return { id: i, a: p.a.trim(), b: p.b.trim() }; });
  /* half the pairs put their first name on the left, half on the right, so both boxes mix boys and girls */
  var order = shuffle(ps), half = Math.ceil(ps.length / 2), L = [], R = [];
  order.forEach(function (p, idx) {
    if (idx < half) { L.push({ id: p.id, name: p.a }); R.push({ id: p.id, name: p.b }); }
    else { L.push({ id: p.id, name: p.b }); R.push({ id: p.id, name: p.a }); }
  });
  var now = Date.now();
  game.cp = {
    pairs: ps, left: shuffle(L), right: shuffle(R),
    selL: null, selR: null, matched: {}, score: 0, lock: false, over: false,
    total: state.settings.timer, start: now, end: now + state.settings.timer * 1000, lastAt: 0, bad: null, showAnswers: false, timeMs: null
  };
  renderPlay();
  tick = setInterval(cpTick, 200);
}
function cpTick() {
  var cp = game && game.cp; if (!cp || cp.over) { stopTimer(); return; }
  var left = Math.max(0, cp.end - Date.now());
  var clock = $('.clock'), bar = $('.tbar i');
  if (clock) { clock.textContent = fmt(left); clock.classList.toggle('low', left <= 10000); }
  if (bar) bar.style.width = (left / (cp.total * 1000) * 100) + '%';
  if (left <= 0) { cpFinish(); renderPlay(); }
}
function cpPick(side, id) {
  var cp = game.cp; if (!cp || cp.over || cp.lock || cp.matched[id]) return;
  if (side === 'l') cp.selL = (cp.selL === id ? null : id); else cp.selR = (cp.selR === id ? null : id);
  if (cp.selL !== null && cp.selR !== null) {
    if (cp.selL === cp.selR) {
      cp.matched[cp.selL] = true; cp.score++; cp.lastAt = Date.now() - cp.start; cp.selL = cp.selR = null;
      if (cp.score === cp.pairs.length) { cp.allDone = true; cpFinish(); }
      renderPlay();
    } else {
      cp.lock = true; cp.bad = { l: cp.selL, r: cp.selR }; renderPlay();
      setTimeout(function () { if (!game || !game.cp) return; cp.lock = false; cp.bad = null; cp.selL = cp.selR = null; renderPlay(); }, 900);
    }
  } else renderPlay();
}
app.addEventListener('click', function (e) {
  var c = e.target.closest('.nc'); if (!c || mode !== 'play') return;
  cpPick(c.getAttribute('data-side'), +c.getAttribute('data-id'));
});

/* ---------- game screens ---------- */
function renderPlay() {
  if (!game) { startGame(); return; }
  var st = game.steps[game.s], first = game.s === 0;
  var h = '<div class="play"><div class="stage">';
  var primaryLabel = 'Next';

  if (st.t === 'title') {
    var any = game.steps.length > 2;
    h += '<div class="kicker">The birthday quiz</div><h1 class="big">Bollywood<br><em>Mania</em></h1><p class="sub">Four rounds of scenes, songs and star couples. Ready, lights, camera.</p>';
    if (!any) h += '<p class="sub" style="color:var(--gold-deep)">Nothing to play yet. Go to Host mode and add some scenes, songs or couples.</p>';
    primaryLabel = 'Let’s play';
  }
  else if (st.t === 'intro') {
    var R = ROUND[st.k];
    h += '<div class="kicker">Round ' + R.n + '</div><h2 class="big">' + esc(R.title) + '</h2><p class="sub">' + esc(R.sub) + '</p>';
    primaryLabel = 'Start round';
  }
  else if (st.t === 'q') {
    var R2 = ROUND[st.k], isAudio = R2.kind === 'audio';
    h += '<div class="qmeta"><span class="kicker">Round ' + R2.n + ' · ' + esc(R2.title) + '</span><span class="chip">' + (isAudio ? 'Song ' : 'Scene ') + (st.i + 1) + ' of ' + st.n + '</span></div>';
    if (isAudio) {
      h += '<button class="disc" data-act="g-disc" aria-label="Play or pause the entry song"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg></button><div class="progress"><i></i></div><p class="sub">Press the record to play the entry song.</p>';
    } else {
      h += '<div class="frame"><img alt="Mystery scene" src="' + esc(st.it.url) + '"></div>';
    }
    h += '<div class="answer" aria-live="polite">' + (game.revealed ? '<div class="reveal">' + esc(st.it.answer || '(no answer typed)') + '</div>' : '') + '</div>';
    if (game.revealed && pl().length) {
      var awd = state.session.awards[st.it.id] || {};
      h += '<div class="award"><div class="note">Who got it right? +' + pts(st.k) + ' each</div><div class="pchips">'
        + pl().map(function (p) { return '<button class="pc' + (awd[p.id] ? ' on' : '') + '" data-act="award" data-pid="' + p.id + '" aria-pressed="' + (!!awd[p.id]) + '">' + esc(p.name) + '</button>'; }).join('') + '</div></div>';
    }
    var nx = game.steps[game.s + 1], lastQ = nx && nx.t !== 'q';
    primaryLabel = !game.revealed ? 'Reveal answer' : (lastQ ? 'Next round' : 'Next question');
    if (game.revealed && nx && nx.t === 'board') primaryLabel = 'See standings';
    if (game.revealed && nx && nx.t === 'end') primaryLabel = 'Finish';
  }
  else if (st.t === 'board') {
    h += boardHtml(st.k, 'Round ' + ROUND[st.k].n + ' standings', 'After ' + ROUND[st.k].title);
    primaryLabel = 'Continue';
    if (game.steps[game.s + 1] && game.steps[game.s + 1].t === 'end') primaryLabel = 'Final results';
  }
  else if (st.t === 'couples') {
    h += couplesHtml();
    var cp = game.cp;
    primaryLabel = (cp && cp.over) || !cp ? 'Next' : 'Skip round';
    var nc = game.steps[game.s + 1];
    if (nc && nc.t === 'end') primaryLabel = 'Finish';
    if (cp && cp.over && nc && nc.t === 'board') primaryLabel = 'See standings';
  }
  else if (st.t === 'end') {
    if (pl().length) {
      var top = pl().map(function (p) { return { p: p, t: totalScore(p.id) }; }).sort(function (a, b) { return b.t - a.t; });
      var winners = top.filter(function (r) { return r.t === top[0].t && r.t > 0; }).map(function (r) { return r.p.name; });
      h += boardHtml('total', 'Final leaderboard', winners.length ? ('Winner' + (winners.length > 1 ? 's' : '') + ': ' + winners.join(' & ')) : 'That’s a wrap');
      h += '<p class="sub">Happy birthday! Time for cake.</p>';
    } else {
      h += '<div class="kicker">That’s a wrap</div><h2 class="big">Thank you for <em>playing</em></h2><p class="sub">Happy birthday! Time for cake.</p>';
    }
    primaryLabel = 'Play again';
  }
  if (game.showBoard && pl().length && st.t !== 'end') {
    app.innerHTML = '<div class="play"><div class="stage">' + boardHtml('total', 'Leaderboard', 'Overall so far') + '</div><div class="controls"><button class="btn gold xl" data-act="g-board">Back to the game</button></div></div>';
    return;
  }

  h += '</div><div class="controls">'
    + '<button class="btn" data-act="g-prev" ' + (first ? 'disabled' : '') + '>Back</button>'
    + '<span class="count">' + (game.s + 1) + ' / ' + game.steps.length + '</span>'
    + '<button class="btn primary xl" data-act="' + (st.t === 'end' ? 'g-restart' : 'g-primary') + '">' + primaryLabel + (st.t === 'end' ? '' : ' &rarr;') + '</button>'
    + (pl().length && st.t !== 'end' ? '<button class="btn" data-act="g-board">Leaderboard</button>' : '')
    + '<button class="btn ghost" data-act="g-fs" title="Toggle full screen">Full screen</button>'
    + '<button class="btn ghost" data-act="g-hostmode">Host mode</button></div></div>';
  app.innerHTML = h;
  if (st.t === 'couples' && game.cp && !game.cp.over) cpTick();
}

function couplesHtml() {
  var cp = game.cp;
  var pool = pairsReady().length, N = Math.min(Math.max(2, state.settings.perTurn || 6), pool);
  if (!cp) {
    return '<div class="kicker">Round 4</div><h2 class="big">Guess the <em>Couple</em></h2>'
      + '<ul class="rules"><li>The names are mixed across two boxes. Tap one name, then tap its partner in the other box.</li><li>A match turns green and scores a point. A miss flashes red.</li><li>' + N + ' random couples, ' + state.settings.timer + ' seconds. Every turn gets a new set.</li><li>Same points? The faster finisher wins.</li></ul>'
      + (pl().length ? '<div class="award"><div class="note">Who is playing this round? +' + pts('r4') + ' per matched couple</div><div class="pchips">'
        + pl().map(function (p) { var r = r4of(p.id); return '<button class="pc' + (game.cpPlayer === p.id ? ' pick' : '') + '" data-act="cp-player" data-pid="' + p.id + '">' + esc(p.name) + (r ? '<small>played: ' + r.matched + (typeof r.timeMs === 'number' ? ' · ' + fmtT(r.timeMs) : '') + '</small>' : '') + '</button>'; }).join('') + '</div></div>' : '')
      + '<button class="btn gold xl" data-act="cp-start" ' + (pl().length && !game.cpPlayer ? 'disabled' : '') + '>Start the timer</button>';
  }
  var left = Math.max(0, cp.end - Date.now());
  var h = '<div class="cp-top"><span class="clock ' + (left <= 10000 && !cp.over ? 'low' : '') + '">' + (cp.over ? '0:00' : fmt(left)) + '</span><div class="tbar"><i style="width:' + (cp.over ? 0 : left / (cp.total * 1000) * 100) + '%"></i></div><span class="score">Matched ' + cp.score + ' / ' + cp.pairs.length + '</span></div>';
  h += '<div class="cols">';
  ['l', 'r'].forEach(function (side) {
    h += '<div class="panel" role="group" aria-label="' + (side === 'l' ? 'Left box' : 'Right box') + '">';
    (side === 'l' ? cp.left : cp.right).forEach(function (c) {
      var cls = 'nc', dis = false;
      if (cp.matched[c.id]) { cls += ' good'; dis = true; }
      else if (cp.bad && cp.bad[side] === c.id) { cls += ' bad'; }
      else if ((side === 'l' ? cp.selL : cp.selR) === c.id) { cls += ' sel'; }
      if (cp.over || cp.lock) dis = true;
      h += '<button class="' + cls + '" data-side="' + side + '" data-id="' + c.id + '" ' + (dis ? 'disabled' : '') + '>' + esc(c.name) + '</button>';
    });
    h += '</div>';
  });
  h += '</div>';
  if (cp.over) {
    h += '<div class="result"><h2 class="big" style="font-size:clamp(1.8rem,6vw,3rem)">' + (cp.allDone ? 'All matched!' : 'Time’s up!') + ' <em>' + cp.score + ' / ' + cp.pairs.length + '</em></h2>';
    if (cp.timeMs !== null) h += '<p class="sub">Last match at <strong>' + fmtT(cp.timeMs) + '</strong>. On equal points the faster time wins.</p>';
    if (game.cpPlayer) {
      var who = pl().filter(function (p) { return p.id === game.cpPlayer; })[0];
      if (who) h += '<p class="sub"><strong style="color:var(--gold-deep)">' + esc(who.name) + '</strong> earns ' + (cp.score * pts('r4')) + ' points (' + cp.score + ' × ' + pts('r4') + ')</p>';
    }
    if (!cp.showAnswers && cp.score < cp.pairs.length) h += '<button class="btn" data-act="cp-show">Show the right pairs</button>';
    if (cp.showAnswers) {
      h += '<div class="reveal-list">' + cp.pairs.map(function (p) { var got = cp.matched[p.id]; return '<span class="' + (got ? 'got' : 'miss') + '">' + esc(p.a) + ' &amp; ' + esc(p.b) + '</span>'; }).join('') + '</div>';
    }
    if (pl().length) h += '<button class="btn" data-act="cp-again">Another ' + noun().toLowerCase() + '’s turn</button>';
    h += '</div>';
  }
  return h;
}

/* keyboard (game mode only) */
document.addEventListener('keydown', function (e) {
  if (mode !== 'play' || !game || !state) return;
  var tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea') return;
  if (e.key === 'ArrowRight') { go(1); }
  else if (e.key === 'ArrowLeft') { go(-1); }
  else if ((e.key === ' ' || e.key === 'Enter') && tag !== 'button') { e.preventDefault(); var st = game.steps[game.s]; if (st.t === 'end') startGame(); else primary(); }
});

/* ---------- mode switching ---------- */
function setMode(m) {
  if (!state) return;
  flush();
  mode = m;
  stopAudio(); stopTimer();
  document.getElementById('tab-host').setAttribute('aria-selected', m === 'host');
  document.getElementById('tab-play').setAttribute('aria-selected', m === 'play');
  try { history.replaceState(null, '', m === 'play' ? '#play' : '#host'); } catch (e) {}
  if (m === 'host') { game = null; renderHost(); }
  else { startGame(); }
  window.scrollTo(0, 0);
}
document.querySelectorAll('.tab').forEach(function (t) {
  t.addEventListener('click', function () {
    setMode(t.getAttribute('data-mode'));
  });
});

start();
})();
