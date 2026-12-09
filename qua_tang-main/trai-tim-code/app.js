(function () {
  'use strict';

  var STORAGE_KEY = 'heartOfCode.config.v1';
  var TYPE_MS = 14000;
  var CODE_TEXT = [
    '# for_you.py - a little program, made for you',
    'import math, time', '', 'class Heart:',
    '    def __init__(self, owner):', '        self.owner = owner', '        self.beats = 0', '',
    '    def x(self, t):', '        return 16 * math.sin(t) ** 3', '',
    '    def y(self, t):', '        return (13 * math.cos(t) - 5 * math.cos(2 * t)',
    '                - 2 * math.cos(3 * t) - math.cos(4 * t))', '',
    '    def build(self):', '        for t in frange(0, 2 * math.pi, 0.01):',
    '            plot(self.x(t), self.y(t), color="pink")',
    '        return "Successfully compiled!"', '',
    'heart = Heart(owner="you")', 'heart.build()', '',
    'while True:', '    heart.beat()  # every time I think of you', '    time.sleep(0.8)'
  ].join('\n');

  var KEYWORDS = {
    import: 1, class: 1, def: 1, return: 1, for: 1, in: 1,
    while: 1, True: 1, False: 1, self: 1, from: 1, as: 1
  };

  var dom = {};
  var tokens = [];
  var totalChars = 0;
  var revealTimes = null;
  var config = null;
  var parsedDate = null;
  var formattedDate = '';
  var reducedMotion = false;

  var runId = 0;
  var rafId = 0;
  var timers = [];
  var anchorRafId = 0;
  var clockTimerId = 0;

  var charIndex = 0;
  var tokIdx = 0;
  var tokOffset = 0;
  var currentSpan = null;
  var startTime = 0;

  var lastPct = -1;
  var lastTransform = '';
  var lastStatus = '';
  var lastClock = '';
  var lastTimer = '';

  function callHeart(method, arg) {
    var fx = window.HeartFX;
    if (fx && typeof fx[method] === 'function') fx[method](arg);
  }

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function clearRunTimers() {
    for (var i = 0; i < timers.length; i++) clearTimeout(timers[i]);
    timers.length = 0;
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
  }

  function scheduleStep(activeRunId, fn, delay) {
    timers.push(setTimeout(function () { if (activeRunId === runId) fn(); }, delay));
  }

  /* Tokenize source once at startup; merge adjacent plain runs */
  function tokenizeCode(src) {
    var re = /(#[^\n]*)|("(?:\\.|[^"\\])*")|(\*\*|[+\-*/=(),:.])|\b(\d+(?:\.\d+)?)\b|\b([A-Za-z_]\w*)\b/g;
    var list = [], last = 0, prevKw = '', m;

    function push(cls, text) {
      if (!text) return;
      if (!cls && list.length && !list[list.length - 1].cls) list[list.length - 1].text += text;
      else list.push({ cls: cls, text: text });
    }

    while ((m = re.exec(src)) !== null) {
      if (m.index > last) push('', src.slice(last, m.index));
      var cls = '';
      if (m[1]) cls = 'tk-cm';
      else if (m[2]) cls = 'tk-str';
      else if (m[3]) cls = 'tk-op';
      else if (m[4]) cls = 'tk-num';
      else if (m[5]) {
        var id = m[5];
        if (KEYWORDS[id]) cls = 'tk-kw';
        else if (prevKw === 'class' || id === 'Heart' || id === 'math') cls = 'tk-cls';
        else if (src.charAt(re.lastIndex) === '(') cls = 'tk-fn';
      }
      push(cls, m[0]);
      prevKw = cls === 'tk-kw' ? m[5] : '';
      last = re.lastIndex;
    }
    if (last < src.length) push('', src.slice(last));
    return list;
  }

  /* Precompute normalized reveal timestamps ending at TYPE_MS */
  function buildRevealTimes(src) {
    var len = src.length, times = new Float32Array(len), t = 0;
    for (var i = 0; i < len; i++) {
      var step = 18 + (((i * 29) % 11) - 5);
      if (i > 0) {
        var prev = src.charAt(i - 1);
        if (prev === '\n') step += 170;
        else if (prev === ':' || prev === ',') step += 70;
      }
      t += step;
      times[i] = t;
    }
    var scale = t > 0 ? TYPE_MS / t : 1;
    for (var j = 0; j < len; j++) times[j] *= scale;
    return times;
  }

  function parseLocalDate(str) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((str || '').trim());
    if (!m) return null;
    var y = parseInt(m[1], 10), mo = parseInt(m[2], 10), d = parseInt(m[3], 10);
    var dt = new Date(y, mo - 1, d);
    return (dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d) ? dt : null;
  }

  function formatLongDate(dt) {
    if (!dt) return '';
    try {
      return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(dt);
    } catch (e) {
      return '';
    }
  }

  function loadEffectiveConfig() {
    var d = window.NOI_DUNG || {};
    var cfg = {
      tenTab: typeof d.tenTab === 'string' ? d.tenTab : 'The Heart of Code',
      fileName: typeof d.fileName === 'string' ? d.fileName : 'for_you.py',
      toName: typeof d.toName === 'string' ? d.toName : 'you',
      message: typeof d.message === 'string' ? d.message : '',
      date: typeof d.date === 'string' ? d.date : '',
      nhac: typeof d.nhac === 'string' ? d.nhac : 'nhac.mp3'
    };
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      var saved = raw ? JSON.parse(raw) : null;
      if (saved && typeof saved === 'object') {
        if (typeof saved.toName === 'string') cfg.toName = saved.toName;
        if (typeof saved.message === 'string') cfg.message = saved.message;
        if (typeof saved.date === 'string') cfg.date = saved.date;
      }
    } catch (e) {}
    config = cfg;
    parsedDate = parseLocalDate(cfg.date);
    formattedDate = formatLongDate(parsedDate);
  }

  function applyConfigToDOM() {
    document.title = config.tenTab;
    dom.fileName.textContent = config.fileName;
    dom.msgTo.textContent = config.toName ? 'For ' + config.toName : '';
    dom.msgBody.textContent = config.message;
    dom.msgDate.textContent = formattedDate;
    dom.msgDate.hidden = !formattedDate;
  }

  function fillSettingsInputs() {
    dom.cfgName.value = config.toName;
    dom.cfgMessage.value = config.message;
    dom.cfgDate.value = config.date;
  }

  function syncAnchorNow() {
    anchorRafId = 0;
    if (!dom.heartZone) return;
    var r = dom.heartZone.getBoundingClientRect();
    callHeart('setAnchor', { x: r.left, y: r.top, w: r.width, h: r.height });
  }

  function scheduleAnchorSync() {
    if (!anchorRafId) anchorRafId = requestAnimationFrame(syncAnchorNow);
  }

  function setState(state) {
    dom.app.setAttribute('data-state', state);
    scheduleAnchorSync();
  }

  function showMessage(visible) {
    dom.message.classList.toggle('show', visible);
    if (visible && dom.closeMsgBtn) {
      try { dom.closeMsgBtn.focus({ preventScroll: true }); }
      catch (e) { dom.closeMsgBtn.focus(); }
    }
  }

  function updateProgressUI(p, status) {
    var pct = Math.min(100, Math.max(0, Math.floor(p * 100)));
    var tf = 'scaleX(' + p + ')';
    if (pct !== lastPct) { lastPct = pct; dom.progressPct.textContent = pct + '%'; }
    if (tf !== lastTransform) { lastTransform = tf; dom.progressFill.style.transform = tf; }
    if (status !== lastStatus) { lastStatus = status; dom.statusText.textContent = status; }
  }

  /* Lazily create token spans and only update touched span text */
  function appendRevealedChars(count) {
    var remaining = count, newlineHit = false;
    while (remaining > 0 && tokIdx < tokens.length) {
      var tok = tokens[tokIdx];
      if (!currentSpan) {
        currentSpan = document.createElement('span');
        if (tok.cls) currentSpan.className = tok.cls;
        dom.codeText.appendChild(currentSpan);
        tokOffset = 0;
      }
      var avail = tok.text.length - tokOffset;
      var take = remaining < avail ? remaining : avail;
      if (tok.text.slice(tokOffset, tokOffset + take).indexOf('\n') !== -1) newlineHit = true;
      tokOffset += take;
      remaining -= take;
      currentSpan.textContent = tokOffset === tok.text.length ? tok.text : tok.text.slice(0, tokOffset);
      if (tokOffset === tok.text.length) { tokIdx++; tokOffset = 0; currentSpan = null; }
    }
    return newlineHit;
  }

  function revealAllInstantly() {
    var frag = document.createDocumentFragment();
    for (var i = 0; i < tokens.length; i++) {
      var span = document.createElement('span');
      if (tokens[i].cls) span.className = tokens[i].cls;
      span.textContent = tokens[i].text;
      frag.appendChild(span);
    }
    dom.codeText.appendChild(frag);
    dom.code.scrollTop = dom.code.scrollHeight;
    charIndex = totalChars;
  }

  function tickTyping(now) {
    var activeRunId = runId;
    var elapsed = now - startTime;
    var prev = charIndex;
    while (charIndex < totalChars && revealTimes[charIndex] <= elapsed) charIndex++;

    var newlineHit = charIndex > prev ? appendRevealedChars(charIndex - prev) : false;
    var p = totalChars > 0 ? charIndex / totalChars : 1;
    var status = p < 0.30 ? 'Compiling...' : (p < 1 ? 'Building the heart...' : 'Successfully compiled!');
    updateProgressUI(p, status);
    if (newlineHit) dom.code.scrollTop = dom.code.scrollHeight;
    callHeart('setProgress', p);

    if (charIndex < totalChars) {
      rafId = requestAnimationFrame(tickTyping);
    } else {
      rafId = 0;
      scheduleStep(activeRunId, function () {
        updateProgressUI(1, 'Successfully compiled!');
        callHeart('complete');
        setState('done');
        scheduleStep(activeRunId, function () { showMessage(true); }, 1600);
      }, 500);
    }
  }

  function startRun() {
    var activeRunId = ++runId;
    clearRunTimers();
    showMessage(false);
    dom.settings.hidden = true;
    dom.codeText.textContent = '';
    charIndex = tokIdx = tokOffset = 0;
    currentSpan = null;
    lastPct = -1;
    lastTransform = lastStatus = '';

    updateProgressUI(0, 'Ready');
    setState('running');
    callHeart('reset');

    if (reducedMotion) {
      revealAllInstantly();
      updateProgressUI(1, 'Successfully compiled!');
      callHeart('setProgress', 1);
      callHeart('complete');
      setState('done');
      scheduleStep(activeRunId, function () { showMessage(true); }, 600);
      return;
    }

    scheduleStep(activeRunId, function () {
      scheduleAnchorSync();
      startTime = performance.now();
      updateProgressUI(0, 'Compiling...');
      rafId = requestAnimationFrame(tickTyping);
    }, 700);
  }

  /* 1 Hz clock and relationship timer aligned to second boundaries */
  function updateClockAndTimer() {
    var now = new Date();
    var clockStr = pad2(now.getHours()) + ':' + pad2(now.getMinutes()) + ':' + pad2(now.getSeconds());
    if (clockStr !== lastClock) { lastClock = clockStr; dom.clock.textContent = clockStr; }

    var timerStr = '';
    if (parsedDate && formattedDate) {
      var diffMs = now.getTime() - parsedDate.getTime();
      var secs = Math.floor(Math.abs(diffMs) / 1000);
      var days = Math.floor(secs / 86400), rem = secs % 86400;
      var hms = pad2(Math.floor(rem / 3600)) + ':' + pad2(Math.floor((rem % 3600) / 60)) + ':' + pad2(rem % 60);
      timerStr = (diffMs >= 0 ? 'Since ' : 'Counting down to ') + formattedDate + ' \u00b7 ' + days + ' days ' + hms;
    }
    if (timerStr !== lastTimer) { lastTimer = timerStr; dom.timer.textContent = timerStr; }
  }

  function scheduleClockTick() {
    clearTimeout(clockTimerId);
    if (document.hidden) return;
    updateClockAndTimer();
    clockTimerId = setTimeout(scheduleClockTick, 1000 - (Date.now() % 1000));
  }

  function initMusic() {
    var raw = (config.nhac || '').trim(), list = [], idx = 0, bgm = dom.bgm;
    function add(v) { if (v && list.indexOf(v) === -1) list.push(v); }
    if (raw) {
      add(raw);
      if (!/\.(mp3|m4a|ogg|wav)$/i.test(raw)) add(raw + '.mp3');
    }
    if (raw) { add('nhac.mp3'); add('nhac.mp3.mp3'); }
    if (!list.length) { dom.musicBtn.style.display = 'none'; return; }

    bgm.volume = 0.3;
    bgm.src = list[0];
    bgm.addEventListener('error', function () {
      if (++idx < list.length) bgm.src = list[idx];
      else { dom.musicBtn.style.display = 'none'; dom.musicBtn.setAttribute('aria-pressed', 'false'); }
    });
    dom.musicBtn.addEventListener('click', function () {
      if (bgm.paused) {
        var p = bgm.play();
        if (p && typeof p.then === 'function') {
          p.then(
            function () { dom.musicBtn.setAttribute('aria-pressed', 'true'); },
            function () { dom.musicBtn.setAttribute('aria-pressed', 'false'); }
          );
        } else dom.musicBtn.setAttribute('aria-pressed', 'true');
      } else {
        bgm.pause();
        dom.musicBtn.setAttribute('aria-pressed', 'false');
      }
    });
  }

  function bindEvents() {
    dom.runBtn.addEventListener('click', startRun);
    dom.replayBtn.addEventListener('click', startRun);
    dom.closeMsgBtn.addEventListener('click', function () { showMessage(false); });
    dom.readBtn.addEventListener('click', function () {
      if (dom.app.getAttribute('data-state') === 'done') showMessage(!dom.message.classList.contains('show'));
    });
    dom.settingsBtn.addEventListener('click', function () {
      dom.settings.hidden = !dom.settings.hidden;
      if (!dom.settings.hidden) fillSettingsInputs();
    });
    dom.cfgClose.addEventListener('click', function () { dom.settings.hidden = true; });
    dom.settingsForm.addEventListener('submit', function (e) {
      e.preventDefault();
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
          toName: dom.cfgName.value, message: dom.cfgMessage.value, date: dom.cfgDate.value
        }));
      } catch (err) {
        var nd = window.NOI_DUNG || (window.NOI_DUNG = {});
        nd.toName = dom.cfgName.value; nd.message = dom.cfgMessage.value; nd.date = dom.cfgDate.value;
      }
      loadEffectiveConfig();
      applyConfigToDOM();
      updateClockAndTimer();
      dom.settings.hidden = true;
    });
    dom.cfgReset.addEventListener('click', function () {
      try { localStorage.removeItem(STORAGE_KEY); } catch (err) {}
      loadEffectiveConfig();
      applyConfigToDOM();
      fillSettingsInputs();
      updateClockAndTimer();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (!dom.settings.hidden) dom.settings.hidden = true;
        if (dom.message.classList.contains('show')) showMessage(false);
      }
    });
    window.addEventListener('resize', scheduleAnchorSync);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) clearTimeout(clockTimerId);
      else scheduleClockTick();
    });
  }

  function initReducedMotion() {
    // Cố ý bỏ qua cài đặt "tắt hiệu ứng" của Windows (nhiều máy tắt sẵn); chỉ bật chế độ tĩnh khi thêm ?calm=1 vào link.
    if (!window.matchMedia || !/[?&]calm=1/.test(location.search)) return;
    var mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    function update(ev) {
      reducedMotion = !!(ev ? ev.matches : mq.matches);
      callHeart('setReduced', reducedMotion);
    }
    update(mq);
    if (mq.addEventListener) mq.addEventListener('change', update);
    else if (mq.addListener) mq.addListener(update);
  }

  function init() {
    var ids = [
      'app', 'runBtn', 'fileName', 'code', 'codeText', 'caret', 'statusText',
      'progressPct', 'progressFill', 'heartZone', 'message', 'msgTo', 'msgBody',
      'msgDate', 'closeMsgBtn', 'clock', 'timer', 'musicBtn', 'replayBtn',
      'readBtn', 'settingsBtn', 'settings', 'settingsForm', 'cfgName',
      'cfgMessage', 'cfgDate', 'cfgSave', 'cfgReset', 'cfgClose', 'bgm', 'fx'
    ];
    for (var i = 0; i < ids.length; i++) dom[ids[i]] = document.getElementById(ids[i]);

    tokens = tokenizeCode(CODE_TEXT);
    totalChars = CODE_TEXT.length;
    revealTimes = buildRevealTimes(CODE_TEXT);
    loadEffectiveConfig();
    applyConfigToDOM();

    callHeart('init', dom.fx);
    syncAnchorNow();
    if ((window.NOI_DUNG || {}).choPhepSua === false && dom.settingsBtn) dom.settingsBtn.style.display = 'none';
    initReducedMotion();
    initMusic();
    bindEvents();
    scheduleClockTick();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
