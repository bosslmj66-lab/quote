/**
 * 하늘정원더파티 예약장부 — 견적서 웹앱 연동용 Google Apps Script
 * 사용법: 배포 -> 새 배포 -> 웹 앱 / 실행: 나 / 액세스: 모든 사용자
 * 배포 주소(/exec)를 index.html 의 SHEET_API_URL 에 넣으면 공유 장부가 됩니다.
 *
 * 2026-12-11 추가: 직원용 비밀번호(token) 잠금
 *   - 예약실·출장 케이터링 웹앱은 요청마다 token(직원 비밀번호)을 보내야 한다.
 *   - token 이 없거나 틀리면 {ok:false, error:'unauthorized'} 만 돌려주고 시트는 읽지 않는다.
 *   - 비교는 SHA-256(소금 + token) 해시로만 하므로 소스에 비밀번호 평문이 남지 않는다.
 *   - 예외: 매일 브리핑을 넣는 외부 자동화의 saveBriefing 만 token 없이 허용(장부에는 접근 불가).
 *
 * 2026-12-10 추가: 웹앱의 보관 폴더·메뉴판 백업용 「보관함_백업」 탭
 *   - GET  ?action=archive → 저장된 백업 전체 {ok, archive:{키:값}, savedAt}
 *   - POST {action:'saveArchive', items:{키:값,...}} → 보낸 키만 덮어쓰기(다른 키 보존)
 *   - 셀 한도(5만 자) 때문에 4만 자씩 '키#1','키#2' 로 나눠 저장하고 읽을 때 합친다
 *
 * 2026-12-08 추가: 계약서·주간 행사표용 '예상인원' · '서비스·추가사항' 열(15·16번째) 추가
 *   - 기존 14열 데이터는 그대로 두고 머리글만 넓혀 쓰므로 안전하다
 *
 * 2026-12-07 추가: 📊 리뷰·브리핑 탭용 브리핑 저장/읽기
 *   - 시트 `브리핑` 에 섹션별 JSON 을 저장한다(workflows 가 매일 09:00/09:05 에 POST)
 *   - GET  ?action=briefing  → 저장된 브리핑 전체
 *   - POST {action:'saveBriefing', section:'calendar'|'daily', data:{...}}
 */
var SHEET_NAME = '예약장부';
var HEADERS = ['관리ID', '등록일시', '행사날짜', '시간(부)', '단독홀', '행사종류', '고객명', '연락처', '보증인원', '상차림', '상태', '메모', '최종견적(원)', '수정일시', '예상인원', '서비스·추가사항'];

var ARCHIVE_SHEET = '보관함_백업';
var ARCHIVE_HEADERS = ['키', '내용', '수정일시'];
var ARCHIVE_CHUNK = 40000;   // 셀 한도(50,000자) 안쪽으로 나눠 저장
var ARCHIVE_MAX = 900000;    // 한 번에 받는 백업 총 길이 상한

var BRIEFING_SHEET = '브리핑';
var BRIEFING_HEADERS = ['섹션', '내용', '수정일시'];
var BRIEFING_SECTIONS = ['calendar', 'daily'];

// ── 직원용 비밀번호(token) 잠금 ─────────────────────────────────
// token 은 SHA-256(ACCESS_SALT + token) 로만 비교한다. 평문은 여기에 두지 않는다.
var ACCESS_SALT = 'haneul-access-e970531fcf42';
var ACCESS_HASH = '58d84d815187983f034a4608c728de147dcbab08868e9616adf934397edf04d3';

function tokenOk_(t) {
  try {
    var v = String(t == null ? '' : t).trim();
    if (!v) return false;
    var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, ACCESS_SALT + v, Utilities.Charset.UTF_8);
    var hex = '';
    for (var i = 0; i < raw.length; i++) {
      var b = (raw[i] + 256) % 256;
      hex += (b < 16 ? '0' : '') + b.toString(16);
    }
    return hex === ACCESS_HASH;
  } catch (e) {
    return false;
  }
}

function unauthorized_() {
  return out_({ ok: false, error: 'unauthorized' });
}

function sheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  try {
    if (ss.getSpreadsheetTimeZone() !== 'Asia/Seoul') ss.setSpreadsheetTimeZone('Asia/Seoul');
  } catch (e) {}
  var sh = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
  var cur = sh.getRange(1, 1, 1, HEADERS.length).getValues()[0];
  var same = true;
  for (var i = 0; i < HEADERS.length; i++) {
    if (String(cur[i]).trim() !== HEADERS[i]) { same = false; break; }
  }
  if (!same) {
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function briefingSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(BRIEFING_SHEET);
  if (!sh) {
    sh = ss.insertSheet(BRIEFING_SHEET);
    sh.getRange(1, 1, 1, BRIEFING_HEADERS.length).setValues([BRIEFING_HEADERS]);
    sh.setFrozenRows(1);
  } else if (String(sh.getRange(1, 1).getValue()) !== BRIEFING_HEADERS[0]) {
    sh.getRange(1, 1, 1, BRIEFING_HEADERS.length).setValues([BRIEFING_HEADERS]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// ── 보관함 백업 (보관 폴더·메뉴판 JSON) ────────────────────────────
function archiveSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(ARCHIVE_SHEET);
  if (!sh) {
    sh = ss.insertSheet(ARCHIVE_SHEET);
    sh.getRange(1, 1, 1, ARCHIVE_HEADERS.length).setValues([ARCHIVE_HEADERS]);
    sh.setFrozenRows(1);
  } else if (String(sh.getRange(1, 1).getValue()) !== ARCHIVE_HEADERS[0]) {
    sh.getRange(1, 1, 1, ARCHIVE_HEADERS.length).setValues([ARCHIVE_HEADERS]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function archiveRead_() {
  var sh = archiveSheet_();
  var last = sh.getLastRow();
  var out = {};
  var latest = '';
  if (last < 2) return { archive: out, savedAt: latest };
  var data = sh.getRange(2, 1, last - 1, ARCHIVE_HEADERS.length).getValues();
  var chunks = {};
  for (var i = 0; i < data.length; i++) {
    var rawKey = String(data[i][0] || '').trim();
    if (!rawKey) continue;
    var m = /^(.*)#(\d+)$/.exec(rawKey);
    var base = m ? m[1] : rawKey;
    var order = m ? Number(m[2]) : 1;
    if (!chunks[base]) chunks[base] = {};
    chunks[base][order] = String(data[i][1] || '');
    var ts = fmtTs_(data[i][2]);
    if (ts && ts > latest) latest = ts;
  }
  for (var key in chunks) {
    if (!Object.prototype.hasOwnProperty.call(chunks, key)) continue;
    var orders = Object.keys(chunks[key]).map(Number).sort(function (a, b) { return a - b; });
    var parts = [];
    for (var k = 0; k < orders.length; k++) parts.push(chunks[key][orders[k]]);
    try {
      out[key] = JSON.parse(parts.join(''));
    } catch (e) {
      out[key] = null;
    }
  }
  return { archive: out, savedAt: latest };
}

function saveArchive_(items) {
  var sh = archiveSheet_();
  var now = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
  var keep = {};
  var rows = [];
  var total = 0;
  for (var key in items) {
    if (!Object.prototype.hasOwnProperty.call(items, key)) continue;
    var name = String(key).trim();
    if (!name) continue;
    var json = JSON.stringify(items[key]);
    total += json.length;
    if (total > ARCHIVE_MAX) throw new Error('archive too large (' + total + '자)');
    keep[name] = true;
    var n = Math.max(1, Math.ceil(json.length / ARCHIVE_CHUNK));
    for (var c = 0; c < n; c++) {
      rows.push([n > 1 ? (name + '#' + (c + 1)) : name, json.substr(c * ARCHIVE_CHUNK, ARCHIVE_CHUNK), now]);
    }
  }
  var last = sh.getLastRow();
  var kept = [];
  if (last >= 2) {
    var old = sh.getRange(2, 1, last - 1, ARCHIVE_HEADERS.length).getValues();
    for (var i = 0; i < old.length; i++) {
      var rk = String(old[i][0] || '').trim();
      if (!rk) continue;
      var base = rk.replace(/#\d+$/, '');
      if (keep[base]) continue;
      kept.push([old[i][0], old[i][1], old[i][2]]);
    }
    sh.getRange(2, 1, last - 1, ARCHIVE_HEADERS.length).clearContent();
  }
  var all = kept.concat(rows);
  if (all.length) sh.getRange(2, 1, all.length, ARCHIVE_HEADERS.length).setValues(all);
  return { keys: Object.keys(keep), savedAt: now };
}

function fmt_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Seoul', 'yyyy-MM-dd');
  return v === null || v === undefined ? '' : String(v);
}

function fmtTs_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Seoul', 'yyyy-MM-dd HH:mm');
  return v === null || v === undefined ? '' : String(v);
}

function rows_(sh) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  var data = sh.getRange(2, 1, last - 1, HEADERS.length).getValues();
  var list = [];
  for (var i = 0; i < data.length; i++) {
    var r = data[i];
    var rowId = String(r[0]).trim();
    if (!rowId && String(r.join('')).trim() === '') continue;
    list.push({
      id: rowId || ('sheet_' + (i + 2)),
      createdAt: fmtTs_(r[1]),
      date: fmt_(r[2]),
      slot: String(r[3] || ''),
      hall: String(r[4] || ''),
      type: String(r[5] || ''),
      customer: String(r[6] || ''),
      phone: String(r[7] || ''),
      guests: Number(r[8]) || 0,
      deco: String(r[9] || ''),
      status: String(r[10] || ''),
      memo: String(r[11] || ''),
      estimate: Number(r[12]) || 0,
      updatedAt: fmtTs_(r[13]),
      expectedGuests: Number(r[14]) || 0,
      service: String(r[15] || '')
    });
  }
  return list;
}

// ── 브리핑 저장/읽기 ──────────────────────────────────────────────
function briefingRow_(sh, section) {
  var last = sh.getLastRow();
  if (last < 2) return 0;
  var keys = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < keys.length; i++) {
    if (String(keys[i][0]).trim() === section) return i + 2;
  }
  return 0;
}

function saveBriefing_(section, data) {
  var name = String(section || '').trim();
  if (BRIEFING_SECTIONS.indexOf(name) < 0) throw new Error('unknown section: ' + name);
  var json = JSON.stringify(data || {});
  if (json.length > 45000) json = JSON.stringify({ error: 'briefing too large', size: json.length });
  var sh = briefingSheet_();
  var now = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
  var row = briefingRow_(sh, name);
  var values = [[name, json, now]];
  if (row) sh.getRange(row, 1, 1, BRIEFING_HEADERS.length).setValues(values);
  else sh.getRange(sh.getLastRow() + 1, 1, 1, BRIEFING_HEADERS.length).setValues(values);
  return now;
}

function readBriefing_() {
  var sh = briefingSheet_();
  var last = sh.getLastRow();
  var merged = {};
  var latest = '';
  if (last >= 2) {
    var data = sh.getRange(2, 1, last - 1, BRIEFING_HEADERS.length).getValues();
    for (var i = 0; i < data.length; i++) {
      var section = String(data[i][0]).trim();
      if (BRIEFING_SECTIONS.indexOf(section) < 0) continue;
      var parsed = null;
      try {
        parsed = JSON.parse(String(data[i][1] || '{}'));
      } catch (e) {
        parsed = null;
      }
      if (!parsed || typeof parsed !== 'object') continue;
      for (var key in parsed) {
        if (Object.prototype.hasOwnProperty.call(parsed, key)) merged[key] = parsed[key];
      }
      var ts = fmtTs_(data[i][2]);
      if (ts && ts > latest) latest = ts;
      merged[section] = merged[section] || {};
      merged[section].savedAt = ts;
    }
  }
  return { sections: merged, savedAt: latest };
}

function doGet(e) {
  try {
    var params = (e && e.parameter) || {};
    var action = String(params.action || '');
    var token = params.token || '';
    if (action === 'auth') {
      return tokenOk_(token) ? out_({ ok: true, auth: true, serverTime: new Date().toISOString() }) : unauthorized_();
    }
    if (!tokenOk_(token)) return unauthorized_();
    if (action === 'briefing') {
      var brief = readBriefing_();
      return out_({ ok: true, briefing: brief.sections, savedAt: brief.savedAt, serverTime: new Date().toISOString() });
    }
    if (action === 'archive') {
      var arch = archiveRead_();
      return out_({ ok: true, archive: arch.archive, savedAt: arch.savedAt, serverTime: new Date().toISOString() });
    }
    return out_({ ok: true, bookings: rows_(sheet_()), serverTime: new Date().toISOString() });
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var action = String(body.action || '');
    var token = body.token || ((e && e.parameter && e.parameter.token) || '');
    if (action === 'auth') {
      return tokenOk_(token) ? out_({ ok: true, auth: true, serverTime: new Date().toISOString() }) : unauthorized_();
    }
    // 매일 브리핑을 넣는 외부 자동화만 token 없이 허용(장부에는 접근하지 않는다)
    if (action !== 'saveBriefing' && !tokenOk_(token)) return unauthorized_();
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      if (action === 'saveBriefing') {
        var savedAt = saveBriefing_(body.section, body.data);
        return out_({ ok: true, section: String(body.section || ''), savedAt: savedAt });
      }
      if (action === 'saveArchive') {
        var archSaved = saveArchive_(body.items || {});
        return out_({ ok: true, keys: archSaved.keys, savedAt: archSaved.savedAt });
      }
      var sh = sheet_();
      if (action === 'delete') del_(sh, String(body.id || ''));
      else if (action === 'sync') sync_(sh, body.bookings || []);
      else if (action === 'upsert' && body.booking) up_(sh, body.booking);
      else return out_({ ok: false, error: 'unknown action: ' + action });
      return out_({ ok: true, bookings: rows_(sh), serverTime: new Date().toISOString() });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  }
}

function find_(sh, id) {
  if (!id) return 0;
  var m = /^sheet_(\d+)$/.exec(id);
  if (m) return Number(m[1]);
  var last = sh.getLastRow();
  if (last < 2) return 0;
  var ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]).trim() === id) return i + 2;
  }
  return 0;
}

function up_(sh, b) {
  var id = String(b.id || ('bk_' + Date.now()));
  var now = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
  var row = find_(sh, id);
  var isSheetId = id.indexOf('sheet_') === 0;
  var created = (row && !isSheetId) ? fmtTs_(sh.getRange(row, 2).getValue()) : (b.createdAt || now);
  var values = [[
    isSheetId ? ('bk_' + Date.now()) : id, created, b.date || '', b.slot || '', b.hall || '', b.type || '',
    b.customer || '', b.phone || '', Number(b.guests) || 0, b.deco || '',
    b.status || '', b.memo || '', Number(b.estimate) || 0, now,
    Number(b.expectedGuests) || 0, b.service || ''
  ]];
  if (row) sh.getRange(row, 1, 1, HEADERS.length).setValues(values);
  else sh.getRange(sh.getLastRow() + 1, 1, 1, HEADERS.length).setValues(values);
}

function del_(sh, id) {
  var row = find_(sh, id);
  if (row) sh.deleteRow(row);
}

function sync_(sh, list) {
  var now = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
  var rows = [];
  for (var i = 0; i < list.length; i++) {
    var b = list[i];
    rows.push([
      String(b.id || ''), b.createdAt || now, b.date || '', b.slot || '', b.hall || '',
      b.type || '', b.customer || '', b.phone || '', Number(b.guests) || 0, b.deco || '',
      b.status || '', b.memo || '', Number(b.estimate) || 0, b.updatedAt || now,
      Number(b.expectedGuests) || 0, b.service || ''
    ]);
  }
  var last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, HEADERS.length).clearContent();
  if (rows.length) sh.getRange(2, 1, rows.length, HEADERS.length).setValues(rows);
}
