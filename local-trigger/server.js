// Calendar demo: add a class to the device calendar via .ics, then remove it via a
// cancellation .ics (same UID, higher SEQUENCE). The app stores NOTHING on the device:
// the server owns the event identity (UID) end to end.
//
// Zero dependencies. Run: node server.js   (PORT / HOST env vars optional)
'use strict';
const http = require('node:http');
const os = require('node:os');

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';

// ---- Demo data: the UID is derived from stable server-side ids ({classId}-{occurrenceId}-single|series) ----
const GROUP_ID = '4321';
const INSTANCE_ID = '98765';
const UID_DOMAIN = ''; // optionally append '@your-domain' to make UIDs globally unique
const uidFor = (type) => `${GROUP_ID}-${INSTANCE_ID}-${type === 'single' ? 'single' : 'series'}${UID_DOMAIN}`;

const ORGANIZER = 'CN="Demo Club":mailto:noreply@demo-club.example';
const ATTENDEE = 'CN="Demo Member";ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=FALSE:mailto:member@demo-club.example';
const SERIES_COUNT = 6;

// Deterministic dates so "add" and "cancel" always line up, even across restarts on
// the same day: single class = tomorrow 13:00 UTC; series = weekly from tomorrow 14:00 UTC.
// Pin with DEMO_START=YYYY-MM-DD if you add today and cancel on another day.
function baseDay() {
  if (/^\d{4}-\d{2}-\d{2}$/.test(process.env.DEMO_START || '')) {
    const [y, m, dd] = process.env.DEMO_START.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, dd));
  }
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1));
}
function at(day, hour, addDays = 0) {
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + addDays, hour, 0, 0));
}
const singleStart = () => at(baseDay(), 13);
const seriesStart = () => at(baseDay(), 14);
const seriesOccurrences = () => Array.from({ length: SERIES_COUNT }, (_, i) => at(baseDay(), 14, i * 7));
const HOUR = 3600 * 1000;

// ---- iCalendar helpers (RFC 5545) ----
const pad = (n) => String(n).padStart(2, '0');
const utc = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
const ymd = (d) => utc(d).slice(0, 8);
const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

// Fold lines at 75 octets (UTF-8 safe), CRLF line endings.
function fold(line) {
  const out = [];
  let cur = '';
  let curBytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    const limit = out.length === 0 ? 75 : 74; // continuation lines start with a space
    if (curBytes + b > limit) { out.push(cur); cur = ''; curBytes = 0; }
    cur += ch; curBytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}
const calendar = (method, events) => [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//calendar-cancel-usecase//local-trigger demo//EN',
  'CALSCALE:GREGORIAN',
  `METHOD:${method}`,
  ...events.flat(),
  'END:VCALENDAR',
].map(fold).join('\r\n') + '\r\n';

function vevent({ uid, start, end, summary, sequence, status, rrule, exdates, recurrenceId, scheduling }) {
  const l = ['BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${utc(new Date())}`];
  if (recurrenceId) l.push(`RECURRENCE-ID:${utc(recurrenceId)}`);
  l.push(`DTSTART:${utc(start)}`, `DTEND:${utc(end)}`);
  if (rrule) l.push(`RRULE:${rrule}`);
  for (const x of exdates || []) l.push(`EXDATE:${utc(x)}`);
  l.push(
    `SUMMARY:${esc(summary)}`,
    `LOCATION:${esc('Demo Club, Studio A')}`,
    `DESCRIPTION:${esc(`Calendar demo event. UID=${uid}. Nothing is stored on the device; the server owns this UID.`)}`,
    `SEQUENCE:${sequence}`,
    `STATUS:${status}`,
    'TRANSP:OPAQUE',
  );
  if (scheduling) l.push(`ORGANIZER;${ORGANIZER}`, `ATTENDEE;${ATTENDEE}`);
  l.push('END:VEVENT');
  return l;
}

// ---- Builders ----
// method: PUBLISH (plain calendar file) or REQUEST (iTIP invite, has ORGANIZER/ATTENDEE)
function buildAdd(type, method) {
  const scheduling = method === 'REQUEST';
  if (type === 'single') {
    const s = singleStart();
    return calendar(method, [vevent({ uid: uidFor('single'), start: s, end: new Date(+s + HOUR), summary: 'Demo Yoga (single class)', sequence: 0, status: 'CONFIRMED', scheduling })]);
  }
  const s = seriesStart();
  return calendar(method, [vevent({ uid: uidFor('series'), start: s, end: new Date(+s + HOUR), summary: 'Demo Spin (weekly series)', sequence: 0, status: 'CONFIRMED', rrule: `FREQ=WEEKLY;COUNT=${SERIES_COUNT}`, scheduling })]);
}

// variant: "cancel"  -> METHOD:CANCEL iTIP message (RFC 5546 3.2.5), SEQUENCE+1, ORGANIZER/ATTENDEE
//          "publish" -> METHOD:PUBLISH re-publish with STATUS:CANCELLED (or EXDATE for one occurrence)
function buildCancel(type, variant, date) {
  if (type === 'single') {
    const s = singleStart();
    const ev = vevent({ uid: uidFor('single'), start: s, end: new Date(+s + HOUR), summary: 'Demo Yoga (single class) - CANCELLED', sequence: 1, status: 'CANCELLED', scheduling: variant === 'cancel' });
    return calendar(variant === 'cancel' ? 'CANCEL' : 'PUBLISH', [ev]);
  }
  const s = seriesStart();
  if (type === 'series') {
    const ev = vevent({ uid: uidFor('series'), start: s, end: new Date(+s + HOUR), summary: 'Demo Spin (weekly series) - CANCELLED', sequence: 1, status: 'CANCELLED', rrule: `FREQ=WEEKLY;COUNT=${SERIES_COUNT}`, scheduling: variant === 'cancel' });
    return calendar(variant === 'cancel' ? 'CANCEL' : 'PUBLISH', [ev]);
  }
  // occurrence
  const occ = seriesOccurrences().find((o) => ymd(o) === date);
  if (!occ) return null;
  if (variant === 'cancel') {
    // CANCEL of one instance: same UID + RECURRENCE-ID of that instance, no RRULE.
    return calendar('CANCEL', [vevent({ uid: uidFor('series'), recurrenceId: occ, start: occ, end: new Date(+occ + HOUR), summary: 'Demo Spin (weekly series) - occurrence CANCELLED', sequence: 1, status: 'CANCELLED', scheduling: true })]);
  }
  // PUBLISH: full series again with EXDATE for the cancelled instance
  return calendar('PUBLISH', [vevent({ uid: uidFor('series'), start: s, end: new Date(+s + HOUR), summary: 'Demo Spin (weekly series)', sequence: 1, status: 'CONFIRMED', rrule: `FREQ=WEEKLY;COUNT=${SERIES_COUNT}`, exdates: [occ] })]);
}

// ---- HTTP ----
function sendIcs(res, body, method, filename, query) {
  if (query.get('view') === '1') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(body);
  }
  res.writeHead(200, {
    'Content-Type': `text/calendar; charset=utf-8; method=${method}`,
    'Content-Disposition': `${query.get('download') === '1' ? 'attachment' : 'inline'}; filename="${filename}"`,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function page() {
  const occ = seriesOccurrences();
  const btn = (href, label, cls = '') => `<a class="btn ${cls}" href="${href}">${label}</a><a class="raw" href="${href}${href.includes('?') ? '&' : '?'}view=1">view .ics</a>`;
  const occOptions = occ.map((o, i) => `<option value="${ymd(o)}"${i === 1 ? ' selected' : ''}>${o.toUTCString().slice(0, 16)} ${pad(o.getUTCHours())}:00 UTC</option>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Calendar demo</title>
<style>body{font-family:-apple-system,system-ui,Roboto,sans-serif;margin:16px;max-width:560px;color:#222}h1{font-size:20px}h2{font-size:16px;margin-top:22px}
.btn{display:block;padding:12px;margin:8px 0 2px;border-radius:10px;background:#0a66c2;color:#fff;text-decoration:none;text-align:center;font-weight:600}
.btn.red{background:#c62828}.btn.alt{background:#6d4c41}.raw{font-size:12px;color:#666;display:block;text-align:right}
select,fieldset{width:100%;font-size:15px;margin:6px 0}small{color:#666}code{background:#f2f2f2;padding:1px 4px;border-radius:4px}</style></head><body>
<h1>Calendar demo: add / cancel via .ics</h1>
<small>No IDs are stored on the device. The server owns the UIDs: <code>${uidFor('single')}</code> and <code>${uidFor('series')}</code>. Times are in UTC; your calendar shows them in local time.</small>
<fieldset><legend>Add as</legend>
<label><input type="radio" name="m" value="publish" checked> PUBLISH (plain calendar file)</label><br>
<label><input type="radio" name="m" value="request"> REQUEST (iTIP invite with ORGANIZER/ATTENDEE)</label></fieldset>
<fieldset><legend>Cancel as</legend>
<label><input type="radio" name="v" value="cancel" checked> METHOD:CANCEL (iTIP cancellation)</label><br>
<label><input type="radio" name="v" value="publish"> PUBLISH + STATUS:CANCELLED / EXDATE</label></fieldset>
<h2>Add</h2>
<div id="add">${btn('/ics/add?type=single', 'Add single class')}${btn('/ics/add?type=series', 'Add series (weekly x' + SERIES_COUNT + ')')}</div>
<h2>Cancel</h2>
<div id="cancel">${btn('/ics/cancel?type=single', 'Cancel single class', 'red')}
<select id="occ">${occOptions}</select>
<span id="occwrap">${btn('/ics/cancel?type=occurrence&date=' + ymd(occ[1]), 'Cancel one occurrence of series', 'alt')}</span>
${btn('/ics/cancel?type=series', 'Cancel whole series', 'red')}</div>
<script>
function q(){return{m:document.querySelector('input[name=m]:checked').value,v:document.querySelector('input[name=v]:checked').value,d:document.getElementById('occ').value}}
document.addEventListener('click',function(e){var a=e.target.closest('a');if(!a)return;var u=new URL(a.href),s=q();
if(u.pathname==='/ics/add')u.searchParams.set('method',s.m);if(u.pathname==='/ics/cancel'){u.searchParams.set('variant',s.v);if(u.searchParams.get('type')==='occurrence')u.searchParams.set('date',s.d);}
a.href=u.toString();});
</script></body></html>`;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const q = url.searchParams;
  console.log(new Date().toISOString(), req.method, url.pathname + url.search, '-', req.headers['user-agent'] || '');
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  const bad = (msg) => { res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(msg + '\n'); };

  if (url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(page());
  }
  if (url.pathname === '/ics/add') {
    const type = q.get('type');
    if (!['single', 'series'].includes(type)) return bad('type must be single|series');
    const method = (q.get('method') || 'publish').toUpperCase();
    if (!['PUBLISH', 'REQUEST'].includes(method)) return bad('method must be publish|request');
    return sendIcs(res, buildAdd(type, method), method, `class-${type}.ics`, q);
  }
  if (url.pathname === '/ics/cancel') {
    const type = q.get('type');
    if (!['single', 'series', 'occurrence'].includes(type)) return bad('type must be single|series|occurrence');
    const variant = (q.get('variant') || 'cancel').toLowerCase();
    if (!['cancel', 'publish'].includes(variant)) return bad('variant must be cancel|publish');
    const date = q.get('date') || ymd(seriesOccurrences()[1]);
    const body = buildCancel(type, variant, date);
    if (!body) return bad(`date must be one of: ${seriesOccurrences().map(ymd).join(', ')}`);
    return sendIcs(res, body, variant === 'cancel' ? 'CANCEL' : 'PUBLISH', `class-${type}-cancel.ics`, q);
  }
  if (url.pathname === '/health') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok\n'); }
  res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found\n');
});

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
    console.log(`Calendar demo (ICS) on http://${HOST}:${PORT}`);
    console.log(`  iOS Simulator:    http://localhost:${PORT}`);
    console.log(`  Android Emulator: http://10.0.2.2:${PORT}`);
    for (const ip of ips) console.log(`  Real device (same Wi-Fi): http://${ip}:${PORT}`);
  });
}
module.exports = { buildAdd, buildCancel, seriesOccurrences, ymd, server, fold, utc, esc };
