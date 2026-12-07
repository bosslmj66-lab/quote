/**
 * 하늘정원더파티 예약장부 — 견적서 웹앱 연동용 Google Apps Script
 * 사용법: 배포 -> 새 배포 -> 웹 앱 / 실행: 나 / 액세스: 모든 사용자
 * 배포 주소(/exec)를 index.html 의 SHEET_API_URL 에 넣으면 공유 장부가 됩니다.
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

var BRIEFING_SHEET = '브리핑';
var BRIEFING_HEADERS = ['섹션', '내용', '수정일시'];
var BRIEFING_SECTIONS = ['calendar', 'daily'];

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
    if (String(params.action || '') === 'briefing') {
      var brief = readBriefing_();
      return out_({ ok: true, briefing: brief.sections, savedAt: brief.savedAt, serverTime: new Date().toISOString() });
    }
    return out_({ ok: true, bookings: rows_(sheet_()), serverTime: new Date().toISOString() });
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var action = String(body.action || '');
    if (action === 'saveBriefing') {
      var savedAt = saveBriefing_(body.section, body.data);
      return out_({ ok: true, section: String(body.section || ''), savedAt: savedAt });
    }
    var sh = sheet_();
    if (action === 'delete') del_(sh, String(body.id || ''));
    else if (action === 'sync') sync_(sh, body.bookings || []);
    else if (action === 'upsert' && body.booking) up_(sh, body.booking);
    else return out_({ ok: false, error: 'unknown action: ' + action });
    return out_({ ok: true, bookings: rows_(sh), serverTime: new Date().toISOString() });
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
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
