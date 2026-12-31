/* 📩 온라인 상담 문의 알림 — 홀 예약실(index.html) · 출장 케이터링(catering.html) 공용
 *
 * 손님이 홍보 페이지(promo.html)에서 「이 견적으로 빠른 상담 신청」을 하면 구글 폼에 응답이 남고,
 * 그 응답이 예약장부 시트의 「설문지 응답 시트1」 탭으로 들어온다.
 * 이 스크립트는 Apps Script 웹앱의 ?action=inquiries 로 그 목록을 받아
 * 두 페이지 상단에 「📩 새 온라인 상담 문의 N건」 배너를 띄우고,
 * 배너를 누르면 목록에서 한 번에 견적서 칸으로 채워 준다.
 *
 * 확인한 문의는 바로 목록에서 숨기고 배너 건수에서 빼며, 필요하면 하단 「확인한 문의 N건 보기」로 다시 편다.
 *
 * 각 페이지는 자기 사정(토큰·API 주소·채우는 방법)을 아래 모양으로 넘겨 준다.
 *   window.__HaneulInquiry.init({
 *     ready:  function () { return !!ACCESS_PIN; },       // 잠금이 풀렸는지
 *     list:   function () { return fetch(apiUrl({action:'inquiries'})).then(r => r.json()); },
 *     mark:   function (ids, read) { return sheetPost('inquiryRead', { ids: ids, read: read }); },
 *     fill:   function (rec) { ... },                      // 이 페이지 견적서에 채우기
 *     myType: 'hall' | 'catering',                         // 이 페이지가 맡는 문의 종류
 *     crossUrl: function (rec) { return 'catering.html?inq=' + rec.id; },  // 반대쪽 페이지로
 *     crossLabel: '출장 견적서로 열기'
 *   });
 */
(function () {
  'use strict';

  var api = null;
  var list = [];
  var showTests = false;
  var showRead = false;        // 「확인한 문의 N건 보기」를 펼쳤는지
  var loadedOnce = false;
  var lastIds = null;
  var urlApplied = false;
  var timer = null;
  var pendingRead = {};        // id → 저장 요청 중인 read 상태 (서버 응답 전에도 화면이 되돌아가지 않게)
  var totalCount = null;       // 서버가 알려 준 전체 문의 수 (페이징 응답 total)
  var hasMore = false;         // 서버에 더 이전 문의가 남았는지
  var loadingMore = false;
  var baseTitle = document.title;
  var audioCtx = null;
  var swReg = null;

  // ── 새 상담 알림 (소리·진동·브라우저 알림) ──────────────
  function ensureAudio() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch (e) {}
  }
  function beep3() {
    ensureAudio();
    if (!audioCtx) return;
    try {
      [0, 0.35, 0.7].forEach(function (delay) {
        var o = audioCtx.createOscillator();
        var g = audioCtx.createGain();
        o.type = 'sine'; o.frequency.value = 880;
        g.gain.setValueAtTime(0.0001, audioCtx.currentTime + delay);
        g.gain.exponentialRampToValueAtTime(0.25, audioCtx.currentTime + delay + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + delay + 0.28);
        o.connect(g); g.connect(audioCtx.destination);
        o.start(audioCtx.currentTime + delay);
        o.stop(audioCtx.currentTime + delay + 0.3);
      });
    } catch (e) {}
  }
  function registerSW() {
    if (!('serviceWorker' in window.navigator)) return Promise.resolve(null);
    if (swReg) return Promise.resolve(swReg);
    return window.navigator.serviceWorker.register('sw.js').then(function (r) { swReg = r; return r; }, function () { return null; });
  }
  function notifyBrowser(added) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    var first = added[0] || {};
    var title = '📩 새 온라인 상담 문의 ' + added.length + '건';
    var body = (first.name || '이름 없음') + ' · ' + (first.type === 'catering' ? '출장 케이터링' : '홀 행사') + (first.phone ? ' · ' + first.phone : '');
    var opts = { body: body, tag: 'haneul-inquiry', renotify: true, vibrate: [200, 100, 200, 100, 200], data: { url: window.location.href } };
    registerSW().then(function (r) {
      if (r && r.showNotification) return r.showNotification(title, opts);
      try { new Notification(title, opts); } catch (e) {}
    }).catch(function () {});
  }
  function alertNew(added) {
    beep3();
    try { if (window.navigator.vibrate) window.navigator.vibrate([200, 100, 200, 100, 200]); } catch (e) {}
    notifyBrowser(added);
  }
  function updateTitle() {
    var n = unreadCount();
    document.title = n ? '(' + n + ') ' + baseTitle : baseTitle;
  }
  function alertBtnLabel() {
    if (!('Notification' in window)) return '🔔 이 브라우저는 알림 미지원';
    if (Notification.permission === 'granted') return '🔔 새 상담 알림 켜짐';
    if (Notification.permission === 'denied') return '🔔 알림 차단됨 (브라우저 설정에서 허용)';
    return '🔔 새 상담 알림 켜기';
  }
  function syncAlertBtns() {
    document.querySelectorAll('[data-inq-alert]').forEach(function (b) { b.textContent = alertBtnLabel(); });
  }
  function enableAlert() {
    ensureAudio(); beep3();
    try { if (window.navigator.vibrate) window.navigator.vibrate(120); } catch (e) {}
    registerSW();
    if (!('Notification' in window)) { if (api && api.toast) api.toast('이 브라우저는 알림을 지원하지 않습니다. 소리·진동은 됩니다.'); return; }
    if (Notification.permission === 'granted') { if (api && api.toast) api.toast('새 상담 알림이 켜져 있습니다.'); syncAlertBtns(); return; }
    Notification.requestPermission().then(function (perm) {
      syncAlertBtns();
      if (api && api.toast) api.toast(perm === 'granted' ? '새 상담 알림을 켰습니다.' : '알림이 허용되지 않았습니다. 브라우저 설정에서 허용해 주세요.');
    });
  }
  function makeAlertBtn(cls) {
    var b = document.createElement('button');
    b.type = 'button'; b.setAttribute('data-inq-alert', '');
    b.className = cls; b.textContent = alertBtnLabel();
    b.addEventListener('click', enableAlert);
    return b;
  }

  var BTN_TESTS_ON = 'rounded-lg px-2 py-1 text-[11px] font-semibold text-amber-700 hover:bg-slate-100';
  var BTN_TESTS_OFF = 'rounded-lg px-2 py-1 text-[11px] font-semibold text-slate-400 hover:bg-slate-100';
  var BTN_READS_ON = 'rounded-lg px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100';
  var BTN_READS_OFF = 'rounded-lg px-2 py-1 text-[11px] font-semibold text-slate-400 hover:bg-slate-100';

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function won(n) { n = Number(n) || 0; return n ? n.toLocaleString('ko-KR') + '원' : ''; }
  function nums(n) { n = Number(n) || 0; return n ? n.toLocaleString('ko-KR') + '명' : ''; }

  function todayISO() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function whenLabel(at) {
    var s = String(at || '');
    if (!s) return '';
    var today = todayISO();
    var d = s.slice(0, 10);
    var hm = s.slice(11, 16);
    if (d === today) return '오늘 ' + hm;
    return d.slice(5).replace('-', '/') + ' ' + hm;
  }
  function isTest(q) { return !!q.test; }
  function isNew(q) { return !q.test && !q.read; }
  function unreadCount() { return list.filter(isNew).length; }
  function testUnreadCount() { return list.filter(function (q) { return isTest(q) && !q.read; }).length; }
  function readCount() { return list.filter(function (q) { return !isTest(q) && !!q.read; }).length; }

  // 서버 목록을 받아도 아직 응답이 오지 않은 내 표시를 덮어쓰지 않는다
  function applyPending() {
    for (var i = 0; i < list.length; i++) {
      var q = list[i];
      if (Object.prototype.hasOwnProperty.call(pendingRead, q.id)) q.read = pendingRead[q.id];
    }
  }

  // ── 배너 ────────────────────────────────────────────────
  function renderBanner() {
    updateTitle();
    var el = $('inqBanner');
    if (!el) return;
    var n = unreadCount();
    var tn = testUnreadCount();
    if (!n) {
      var rn = readCount();
      if (!rn) {
        el.className = 'no-print hidden w-full';
        el.innerHTML = '';
        return;
      }
      // 새 문의는 없고 확인한 문의만 남았을 때 — 눈에 띄지 않는 작은 글씨로 지난 문의를 다시 볼 길만 남긴다
      el.className = 'no-print w-full';
      el.innerHTML =
        '<button type="button" data-inq-open data-inq-readonly class="mb-1 text-[10px] font-semibold text-slate-400 underline hover:text-slate-600">📩 지난 상담 문의 보기</button>';
      return;
    }
    el.className = 'no-print w-full';
    el.innerHTML =
      '<button type="button" data-inq-open class="mb-1 flex w-full items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-left text-xs font-bold text-amber-900 hover:bg-amber-100">' +
      '<span class="text-base leading-none">📩</span>' +
      '<span class="min-w-0 truncate">새 온라인 상담 문의 ' + n + '건</span>' +
      '<span class="ml-auto shrink-0 rounded-full bg-amber-600 px-2 py-0.5 text-[10px] font-bold text-white">눌러서 확인</span>' +
      '</button>' +
      (tn ? '<button type="button" data-inq-open class="mb-1 ml-1 text-[10px] font-semibold text-slate-400 underline">테스트 응답 ' + tn + '건</button>' : '');
  }

  // ── 목록 창 ─────────────────────────────────────────────
  function buildModal() {
    if ($('inqModal')) return;
    var m = document.createElement('div');
    m.id = 'inqModal';
    m.className = 'no-print fixed inset-0 z-[80] hidden items-center justify-center bg-slate-900/50 p-3';
    m.innerHTML =
      '<div class="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">' +
        '<div class="flex items-start gap-2 border-b border-slate-100 px-4 py-3">' +
          '<div class="min-w-0">' +
            '<h3 class="text-base font-bold text-slate-900">📩 온라인 상담 문의</h3>' +
            '<p class="mt-0.5 text-[11px] leading-relaxed text-slate-500">홍보 페이지에서 들어온 신청입니다. 「견적서에 채우기」를 눌러도 확인 완료로 바뀌지 않으며, 다 본 문의는 「확인 완료(숨김)」 버튼을 눌러야 목록에서 사라집니다.</p>' +
          '</div>' +
          '<button type="button" data-inq-close class="ml-auto shrink-0 rounded-lg px-2 py-1 text-sm text-slate-400 hover:bg-slate-100">✕</button>' +
        '</div>' +
        '<div id="inqListBody" class="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-3"></div>' +
        '<div class="flex items-center justify-between gap-2 border-t border-slate-100 px-3 py-2">' +
          '<div class="flex min-w-0 items-center gap-0.5">' +
            '<button type="button" data-inq-tests class="' + BTN_TESTS_OFF + '">테스트 응답 보기</button>' +
            '<button type="button" data-inq-reads class="hidden ' + BTN_READS_OFF + '">확인한 문의 보기</button>' +
            '<button type="button" data-inq-alert class="' + BTN_READS_OFF + '">🔔 새 상담 알림 켜기</button>' +
          '</div>' +
          '<button type="button" data-inq-close class="shrink-0 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white">닫기</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(m);
    m.addEventListener('click', function (e) {
      if (e.target === m || (e.target.closest && e.target.closest('[data-inq-close]'))) close();
    });
    var tests = m.querySelector('[data-inq-tests]');
    if (tests) tests.addEventListener('click', function () {
      showTests = !showTests;
      renderList();
    });
    var alertBtn = m.querySelector('[data-inq-alert]');
    if (alertBtn) alertBtn.addEventListener('click', enableAlert);
    syncAlertBtns();
    var reads = m.querySelector('[data-inq-reads]');
    if (reads) reads.addEventListener('click', function () {
      showRead = !showRead;
      renderList();
    });
    m.addEventListener('click', onListClick);
  }

  // 하단 「테스트 응답 보기」·「확인한 문의 N건 보기」 글자와 색을 현재 상태에 맞춘다
  function updateToggles() {
    var m = $('inqModal');
    if (!m) return;
    var t = m.querySelector('[data-inq-tests]');
    if (t) {
      t.textContent = showTests ? '테스트 응답 숨기기' : '테스트 응답 보기';
      t.className = showTests ? BTN_TESTS_ON : BTN_TESTS_OFF;
    }
    var r = m.querySelector('[data-inq-reads]');
    if (r) {
      var n = readCount();
      if (!n && !showRead) {
        r.classList.add('hidden');
      } else {
        r.classList.remove('hidden');
        r.textContent = showRead ? '확인한 문의 숨기기' : '확인한 문의 ' + n + '건 보기';
        r.className = (showRead ? BTN_READS_ON : BTN_READS_OFF);
      }
    }
  }

  function open(readFirst) {
    buildModal();
    showTests = false;
    showRead = !!readFirst;
    renderList();
    var m = $('inqModal');
    if (m) { m.classList.remove('hidden'); m.classList.add('flex'); }
    document.body.style.overflow = 'hidden';
    refresh();
  }
  function close() {
    var m = $('inqModal');
    if (!m) return;
    m.classList.add('hidden');
    m.classList.remove('flex');
    document.body.style.overflow = '';
  }

  // 홀 이름 표기 통일(2026-12-23): 옛 값(골드·그린·퍼플·골드+그린 통합)도 새 이름으로 보여 준다
  function hallName(h) {
    var s = String(h == null ? '' : h).trim();
    if (!s) return '';
    if (s.indexOf('통합') >= 0 || (s.indexOf('골드') >= 0 && s.indexOf('그린') >= 0)) return '골드엔젤+그린로즈 통합홀';
    if (s.indexOf('퍼플') >= 0) return '바이올렛홀';
    if (s.indexOf('골드') >= 0) return '골드엔젤홀';
    if (s.indexOf('그린') >= 0) return '그린로즈홀';
    if (s.indexOf('바이올렛') >= 0 || s.indexOf('바이오렛') >= 0) return '바이올렛홀';
    if (s.indexOf('아리아') >= 0) return '아리아홀';
    return s + (/홀$/.test(s) ? '' : '홀');
  }

  function card(q) {
    var mine = api && api.myType === q.type;
    var kindLabel = q.type === 'catering' ? '출장 케이터링' : '홀(연회장) 행사';
    var badge = mine
      ? 'bg-rose-50 text-rose-700'
      : 'bg-slate-100 text-slate-600';
    var bits = [];
    if (q.date) bits.push(esc(q.date));
    if (q.guests) bits.push(nums(q.guests));
    if (q.hall) bits.push(esc(hallName(q.hall)));
    if (q.menu) bits.push(esc(q.menu));
    if (q.amount) bits.push('<b class="text-slate-900">' + won(q.amount) + '</b>');
    var msg = String(q.msg || '').trim();
    return '' +
      '<div class="rounded-xl border ' + (q.read ? 'border-slate-200 bg-slate-50/60' : 'border-amber-200 bg-white') + ' p-3" data-id="' + esc(q.id) + '">' +
        '<div class="flex flex-wrap items-center gap-1.5">' +
          '<span class="rounded-full px-2 py-0.5 text-[10px] font-bold ' + badge + '">' + kindLabel + '</span>' +
          '<b class="text-sm text-slate-900">' + esc(q.name || '이름 없음') + '</b>' +
          '<span class="text-[11px] text-slate-500">' + esc(whenLabel(q.at)) + '</span>' +
          (q.test ? '<span class="rounded-full bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">테스트</span>' : '') +
          (q.read ? '<span class="ml-auto text-[10px] font-semibold text-slate-400">확인함</span>'
                  : '<span class="ml-auto rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white">NEW</span>') +
        '</div>' +
        '<a href="tel:' + esc(String(q.phone || '').replace(/[^\d+]/g, '')) + '" class="mt-1 inline-block text-xs font-semibold text-emerald-700 underline">' + esc(q.phone || '연락처 없음') + '</a>' +
        (bits.length ? '<p class="mt-1 text-[11px] leading-relaxed text-slate-600">' + bits.join(' · ') + '</p>' : '') +
        (msg ? '<p class="mt-1 whitespace-pre-wrap rounded-lg bg-slate-50 px-2 py-1 text-[11px] leading-relaxed text-slate-700">' + esc(msg) + '</p>' : '') +
        '<div class="mt-2 flex flex-wrap gap-1.5">' +
          (mine
            ? '<button type="button" data-fill class="rounded-lg bg-amber-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-amber-700">1. 견적서에 채우기</button>'
            : '<button type="button" data-cross class="rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-slate-800">' + esc((api && api.crossLabel) || '다른 페이지에서 채우기') + '</button>') +
          (mine ? '' : '<button type="button" data-fill class="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700">그래도 여기서 채우기</button>') +
          '<button type="button" data-read class="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50">' + (q.read ? '확인 취소' : '확인 완료(숨김)') + '</button>' +
        '</div>' +
      '</div>';
  }

  function renderList() {
    var body = $('inqListBody');
    if (!body) return;
    updateToggles();
    // 기본은 확인하지 않은 문의만 — 확인한 문의는 목록에서 바로 사라진다
    var items = list.filter(function (q) {
      if (!showTests && isTest(q)) return false;
      if (!showRead && q.read) return false;
      return true;
    });
    items.sort(function (a, b) {
      if (!!a.read !== !!b.read) return a.read ? 1 : -1;
      return String(b.at).localeCompare(String(a.at));
    });
    // 지금 화면에 올라온 건수 안내 — 200건까지만 읽어 오므로 몇 건이 표시 중인지 밝힌다
    var infoText = (totalCount !== null && totalCount > list.length)
      ? ('전체 ' + totalCount + '건 중 최근 ' + list.length + '건 표시')
      : ('최근 ' + list.length + '건 표시');
    var noteHtml = list.length ? '<p class="pb-1 text-[11px] text-slate-500" data-inq-count>' + esc(infoText) + '</p>' : '';
    var moreHtml = hasMore
      ? '<button type="button" data-more class="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">' + (loadingMore ? '불러오는 중…' : '이전 문의 더 보기') + '</button>'
      : '';
    if (!items.length) {
      var n = readCount();
      body.innerHTML = noteHtml + '<p class="py-10 text-center text-xs leading-relaxed text-slate-400">새 상담 문의가 없습니다.<br>손님이 홍보 페이지에서 상담을 신청하면 여기에 바로 뜹니다.' +
        (n && !showRead ? '<br><span class="text-slate-500">확인한 문의 ' + n + '건은 아래 「확인한 문의 ' + n + '건 보기」에서 다시 볼 수 있습니다.</span>' : '') +
        '</p>' + moreHtml;
      return;
    }
    body.innerHTML = noteHtml + items.map(card).join('') + moreHtml;
  }

  // 「이전 문의 더 보기」 — 서버에 남은 다음 페이지(offset)를 이어 붙인다
  function loadMore() {
    if (!api || !api.list || loadingMore || !hasMore) return;
    loadingMore = true;
    renderList();
    Promise.resolve(api.list({ offset: list.length, limit: 200 })).then(function (d) {
      loadingMore = false;
      if (!d || !d.ok || !Array.isArray(d.inquiries)) { renderList(); return; }
      var seen = {};
      for (var i = 0; i < list.length; i++) seen[list[i].id] = true;
      for (var j = 0; j < d.inquiries.length; j++) {
        var q = d.inquiries[j];
        if (!seen[q.id]) { list.push(q); seen[q.id] = true; }
      }
      if (typeof d.total === 'number') totalCount = d.total;
      hasMore = !!d.hasMore;
      applyPending();
      renderBanner();
      renderList();
    }, function () {
      loadingMore = false;
      renderList();
      if (api.toast) api.toast('이전 문의를 불러오지 못했습니다. 잠시 뒤 다시 눌러 주세요.');
    });
  }

  function findRec(id) {
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function onListClick(e) {
    var btn = e.target.closest ? e.target.closest('button') : null;
    if (!btn) return;
    if (btn.hasAttribute('data-more')) { e.preventDefault(); loadMore(); return; }
    var wrap = btn.closest('[data-id]');
    var rec = wrap ? findRec(wrap.getAttribute('data-id')) : null;
    if (!rec) return;
    if (btn.hasAttribute('data-fill')) { e.preventDefault(); fill(rec); return; }
    if (btn.hasAttribute('data-cross')) {
      e.preventDefault();
      // 반대쪽 페이지로 이동만 한다 — 확인 완료는 「확인 완료(숨김)」 버튼으로만 표시한다 (2026-12-31)
      if (api && api.crossUrl) window.location.href = api.crossUrl(rec);
      return;
    }
    if (btn.hasAttribute('data-read')) { e.preventDefault(); mark(rec, !rec.read); }
  }

  function fill(rec) {
    if (!api || !api.fill) return;
    try {
      var ok = api.fill(rec);
      if (ok === false) return;
      close();
      // 견적서에 채우기만으로는 확인 완료로 바꾸지 않는다 — 「확인 완료(숨김)」 버튼을 눌러야 처리된다 (2026-12-31)
      if (api.afterFill) api.afterFill(rec);
    } catch (err) {
      if (api.toast) api.toast('견적서를 채우지 못했습니다: ' + err.message);
    }
  }

  // read 상태를 화면에 먼저 반영하고(낙관적 업데이트) 서버에 저장한다. 실패하면 되돌린다.
  function mark(rec, read, silent) {
    if (!api || !api.mark) return;
    read = !!read;
    var before = !!rec.read;
    if (before === read) return;
    rec.read = read;
    pendingRead[rec.id] = read;
    renderBanner();
    renderList();
    if (read && !silent && api.toast) api.toast('확인한 문의로 표시해 목록에서 숨겼습니다.');
    Promise.resolve(api.mark([rec.id], read)).then(function (d) {
      delete pendingRead[rec.id];
      if (d && d.ok && Array.isArray(d.inquiries)) {
        list = d.inquiries;
      } else {
        var cur = findRec(rec.id);
        if (cur) cur.read = read;
      }
      applyPending();
      renderBanner();
      renderList();
      if (!read && !silent && api.toast) api.toast('확인을 취소했습니다. 새 문의로 다시 표시됩니다.');
    }, function () {
      delete pendingRead[rec.id];
      var cur = findRec(rec.id);
      if (cur) cur.read = before;
      renderBanner();
      renderList();
      if (api.toast) api.toast('확인 표시를 저장하지 못했습니다. 잠시 뒤 다시 눌러 주세요.');
    });
  }

  // ── 불러오기 ─────────────────────────────────────────────
  function refresh() {
    if (!api || !api.ready || !api.ready()) return Promise.resolve();
    return Promise.resolve(api.list({ offset: 0, limit: 200 })).then(function (d) {
      if (!d || !d.ok || !Array.isArray(d.inquiries)) return;
      var fresh = d.inquiries;
      totalCount = (typeof d.total === 'number') ? d.total : null;
      hasMore = !!d.hasMore;
      if (loadedOnce && lastIds) {
        var known = {};
        lastIds.forEach(function (id) { known[id] = true; });
        var added = fresh.filter(function (q) { return !isTest(q) && !q.read && !known[q.id]; });
        if (added.length) {
          if (api.toast) api.toast('📩 새 온라인 상담 문의 ' + added.length + '건이 들어왔습니다.');
          alertNew(added);
        }
      }
      list = fresh;
      lastIds = fresh.map(function (q) { return q.id; });
      loadedOnce = true;
      applyPending();
      renderBanner();
      if ($('inqModal') && !$('inqModal').classList.contains('hidden')) renderList();
      applyUrlInquiry();
    }, function () {});
  }

  // ?inq=<응답ID> 로 넘어왔으면 그 문의를 바로 채운다 (페이지 사이 이동용)
  function applyUrlInquiry() {
    if (urlApplied) return;
    var id = '';
    try {
      var p = new URLSearchParams(window.location.search || '');
      id = p.get('inq') || '';
    } catch (e) { return; }
    if (!id) { urlApplied = true; return; }
    var rec = findRec(id);
    if (!rec) return;
    urlApplied = true;
    try {
      var u = new URL(window.location.href);
      u.searchParams.delete('inq');
      window.history.replaceState(null, '', u.pathname + (u.search ? u.search : '') + u.hash);
    } catch (e) {}
    if (api && api.myType === rec.type) {
      fill(rec);
    } else {
      // 반대쪽 페이지로 온 경우: 이 페이지에서도 채울 수 있게 안내만
      if (api && api.toast) api.toast('이 문의는 ' + (rec.type === 'catering' ? '출장 케이터링' : '홀 예약실') + ' 페이지에서 채우는 것이 좋습니다. 「그래도 여기서 채우기」를 눌러도 됩니다.');
      open();
      var wrap = $('inqListBody') && $('inqListBody').querySelector('[data-id="' + rec.id + '"]');
      if (wrap && wrap.scrollIntoView) wrap.scrollIntoView({ block: 'center' });
    }
  }

  function init(options) {
    api = options || {};
    function boot() {
      buildModal();
      var headerInner = document.querySelector('header > div');
      if (headerInner && !$('inqBanner')) {
        var bar = document.createElement('div');
        bar.id = 'inqBanner';
        bar.className = 'no-print hidden w-full';
        headerInner.insertBefore(bar, headerInner.firstChild);
        bar.addEventListener('click', function (e) {
          var btn = e.target.closest ? e.target.closest('[data-inq-open]') : null;
          if (btn) open(btn.hasAttribute('data-inq-readonly'));
        });
      }
      // 잠금이 풀린 뒤에 읽는다 (토큰이 없으면 서버가 거절한다)
      var waited = 0;
      var wait = setInterval(function () {
        waited += 1000;
        if (api.ready && api.ready()) {
          clearInterval(wait);
          refresh();
          if (!timer) timer = setInterval(function () { refresh(); }, 60000); // 숨은 탭에서도 확인해 알림이 울리게
        } else if (waited > 120000) {
          clearInterval(wait);
        }
      }, 1000);
      document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh(); });
      document.addEventListener('click', ensureAudio);
      // 상담문의 관리표(index.html)에 알림 켜기 버튼을 새로고침 옆에 붙인다
      var boardRefresh = $('inqBoardRefresh');
      if (boardRefresh && !document.querySelector('#tabInquiryBoard [data-inq-alert]')) {
        boardRefresh.parentNode.insertBefore(
          makeAlertBtn('rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100'),
          boardRefresh);
      }
      if ('Notification' in window && Notification.permission === 'granted') registerSW();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
  }

  window.__HaneulInquiry = { init: init, refresh: refresh, open: open, close: close, count: unreadCount, list: function () { return list; }, enableAlert: enableAlert };
})();
