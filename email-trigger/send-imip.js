#!/usr/bin/env node
// Email trigger: send REAL iMIP (RFC 6047) calendar emails so a device calendar adds the
// event on REQUEST and removes it on CANCEL (same UID, higher SEQUENCE).
// Dev tool: keeps a tiny state file on the dev box (.imip-state.json), never on the device.
//
//   node send-imip.js request --type single|series
//   node send-imip.js update  --type single            (SEQUENCE+1, moved +1h)
//   node send-imip.js cancel  --type single|series
//   node send-imip.js cancel-occurrence --date YYYY-MM-DD
//   add --dry-run to print the raw MIME instead of sending (no SMTP needed, state not saved;
//   with --save-state the dry run advances state, to rehearse a whole sequence)
//   --ics-out FILE also writes the calendar part to FILE (handy for validate.py)
//   node send-imip.js status | reset
//
// Env: SMTP_HOST SMTP_PORT SMTP_USER SMTP_PASS FROM (organizer) TO (attendee)
//      optional: SMTP_SECURE=true|false (default: true when port 465), STATE_FILE
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const nodemailer = require('nodemailer');
const { fold, utc, esc } = require('./lib/ics.js'); // RFC 5545 line helpers

const STATE_FILE = process.env.STATE_FILE || path.join(__dirname, '.imip-state.json');
const UID = { single: '4321-98765-single@calendar-demo', series: '4321-98765-series@calendar-demo' };
const SERIES_COUNT = 4;
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

// ---------- args ----------
function parseArgs(argv) {
  const a = { cmd: argv[0], dryRun: false };
  for (let i = 1; i < argv.length; i++) {
    if (argv[i] === '--dry-run') a.dryRun = true;
    else if (argv[i] === '--type') a.type = argv[++i];
    else if (argv[i] === '--date') a.date = argv[++i];
    else if (argv[i] === '--ics-out') a.icsOut = argv[++i];
    else if (argv[i] === '--save-state') a.saveState = true;
    else throw new Error(`unknown arg ${argv[i]}`);
  }
  return a;
}
const usage = () => console.error(fs.readFileSync(__filename, 'utf8').split('\n').slice(4, 17).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));

// ---------- state (dev box only) ----------
const loadState = () => { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return {}; } };
const saveState = (s) => fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2) + '\n');

// Default times: single = 3 days from now 13:00 UTC (18:30 IST); series = weekly x4 from 4 days out 14:00 UTC.
function defaultStart(type) {
  const n = new Date();
  const days = type === 'single' ? 3 : 4;
  return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() + days, type === 'single' ? 13 : 14)).toISOString();
}
const occurrences = (startIso) => Array.from({ length: SERIES_COUNT }, (_, i) => new Date(+new Date(startIso) + i * 7 * DAY));

// ---------- ICS ----------
const mailtoAddr = (s) => { const m = /<([^>]+)>/.exec(s); return (m ? m[1] : s).trim(); };
const nameOf = (s) => { const m = /^\s*"?([^"<]+?)"?\s*</.exec(s); return m ? m[1] : null; };
const cn = (n) => (n ? `;CN="${n.replace(/"/g, '')}"` : '');

function buildIcs({ method, type, start, sequence, status, recurrenceId, organizer, attendee }) {
  const isSeries = type === 'series';
  const s = recurrenceId || new Date(start);
  const partstat = method === 'CANCEL' ? '' : ';PARTSTAT=NEEDS-ACTION;RSVP=TRUE';
  const summary = isSeries ? 'Demo Spin (weekly x4)' : 'Demo Yoga (single class)';
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//calendar-cancel-usecase//email-trigger demo//EN', 'CALSCALE:GREGORIAN', `METHOD:${method}`,
    'BEGIN:VEVENT',
    `UID:${UID[type]}`,
    `DTSTAMP:${utc(new Date())}`,
    ...(recurrenceId ? [`RECURRENCE-ID:${utc(recurrenceId)}`] : []),
    `DTSTART:${utc(s)}`,
    `DTEND:${utc(new Date(+s + HOUR))}`,
    ...(isSeries && !recurrenceId ? [`RRULE:FREQ=WEEKLY;COUNT=${SERIES_COUNT}`] : []),
    `SUMMARY:${esc(method === 'CANCEL' ? `Cancelled: ${summary}` : summary)}`,
    `LOCATION:${esc('Demo Club, Studio A')}`,
    `DESCRIPTION:${esc(`Calendar iMIP demo. UID=${UID[type]} SEQUENCE=${sequence}`)}`,
    `SEQUENCE:${sequence}`,
    `STATUS:${status}`,
    'TRANSP:OPAQUE',
    `ORGANIZER${cn(nameOf(organizer))}:mailto:${mailtoAddr(organizer)}`,
    `ATTENDEE${cn(nameOf(attendee))};CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT${partstat}:mailto:${mailtoAddr(attendee)}`,
    ...(method === 'CANCEL' ? [] : ['BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Reminder', 'TRIGGER:-PT30M', 'END:VALARM']),
    'END:VEVENT', 'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}

// ---------- main ----------
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const state = loadState();
  if (args.cmd === 'status') return console.log(JSON.stringify(state, null, 2));
  if (args.cmd === 'reset') { try { fs.unlinkSync(STATE_FILE); } catch {} return console.log('state reset'); }

  const organizer = process.env.FROM || (args.dryRun ? '"Demo Club" <organizer@example.com>' : null);
  const attendee = process.env.TO || (args.dryRun ? '"Demo Member" <attendee@example.com>' : null);
  if (!organizer || !attendee) throw new Error('FROM and TO env vars are required (or use --dry-run)');
  if (mailtoAddr(organizer).toLowerCase() === mailtoAddr(attendee).toLowerCase()) {
    console.warn('WARNING: FROM and TO are the same mailbox. Clients treat you as the organizer and will not process the invite. Use two accounts.');
  }

  let type = args.type;
  if (args.cmd === 'cancel-occurrence') type = 'series';
  if (!['single', 'series'].includes(type)) { usage(); throw new Error('--type single|series is required'); }
  const cur = state[type] || { sequence: -1, start: defaultStart(type) };
  const next = { ...cur };
  let method, status, recurrenceId, subjectPrefix;

  switch (args.cmd) {
    case 'request':
      method = 'REQUEST'; status = 'CONFIRMED'; subjectPrefix = 'Invitation';
      next.sequence = cur.sequence + 1; // first send = 0; re-sending a REQUEST bumps it
      next.cancelled = false;
      break;
    case 'update':
      if (type !== 'single') throw new Error('update supports --type single');
      if (cur.sequence < 0) throw new Error('send "request --type single" first');
      method = 'REQUEST'; status = 'CONFIRMED'; subjectPrefix = 'Updated invitation';
      next.sequence = cur.sequence + 1;
      next.start = new Date(+new Date(cur.start) + HOUR).toISOString(); // move 1h later
      break;
    case 'cancel':
      if (cur.sequence < 0) console.warn(`WARNING: no REQUEST recorded for ${type}; the receiver has nothing to cancel.`);
      method = 'CANCEL'; status = 'CANCELLED'; subjectPrefix = 'Cancelled';
      next.sequence = cur.sequence + 1; next.cancelled = true;
      break;
    case 'cancel-occurrence': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(args.date || '')) throw new Error('--date YYYY-MM-DD is required');
      const occ = occurrences(cur.start);
      recurrenceId = occ.find((o) => o.toISOString().slice(0, 10) === args.date);
      if (!recurrenceId) throw new Error(`--date must be one of: ${occ.map((o) => o.toISOString().slice(0, 10)).join(', ')}`);
      if (cur.sequence < 0) console.warn('WARNING: no REQUEST recorded for series; the receiver has nothing to cancel.');
      method = 'CANCEL'; status = 'CANCELLED'; subjectPrefix = `Cancelled (${args.date})`;
      next.sequence = cur.sequence + 1;
      next.cancelledOccurrences = [...new Set([...(cur.cancelledOccurrences || []), args.date])];
      break;
    }
    default: usage(); throw new Error(`unknown command ${args.cmd}`);
  }
  if (next.sequence < 0) next.sequence = 0;

  const ics = buildIcs({ method, type, start: next.start, sequence: next.sequence, status, recurrenceId, organizer, attendee });
  const when = (recurrenceId || new Date(next.start)).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const title = type === 'series' ? 'Demo Spin (weekly x4)' : 'Demo Yoga (single class)';
  const text = `${subjectPrefix}: ${title}\nWhen: ${when}${type === 'series' && !recurrenceId ? ', weekly x4' : ''}\nWhere: Demo Club, Studio A\nUID: ${UID[type]}  SEQUENCE: ${next.sequence}\n`;
  const html = `<p><b>${subjectPrefix}:</b> ${title}</p><p>When: ${when}${type === 'series' && !recurrenceId ? ', weekly x4' : ''}<br>Where: Demo Club, Studio A</p><p style="color:#888;font-size:12px">UID ${UID[type]} &middot; SEQUENCE ${next.sequence}</p>`;

  const message = {
    from: organizer,
    to: attendee,
    subject: `${subjectPrefix}: ${title} @ ${when}`,
    text,
    html,
    // nodemailer puts this in multipart/alternative as text/calendar; method=...; charset=UTF-8
    icalEvent: { method, filename: method === 'CANCEL' ? 'cancel.ics' : 'invite.ics', content: ics },
  };

  if (args.icsOut) fs.writeFileSync(args.icsOut, ics);
  if (args.dryRun) {
    const t = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });
    const info = await t.sendMail(message);
    process.stdout.write(info.message.toString());
    if (args.saveState) { state[type] = next; saveState(state); }
    console.error(`\n[dry-run] ${args.cmd} ${type} UID=${UID[type]} SEQUENCE=${next.sequence}; nothing sent, state ${args.saveState ? 'saved' : 'not saved'}.`);
    return;
  }

  for (const k of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS']) if (!process.env[k]) throw new Error(`${k} env var is required`);
  const port = Number(process.env.SMTP_PORT || 587);
  const t = nodemailer.createTransport({
    host: process.env.SMTP_HOST, port,
    secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  const info = await t.sendMail(message);
  state[type] = next; saveState(state);
  console.log(`sent ${args.cmd} ${type} UID=${UID[type]} SEQUENCE=${next.sequence} messageId=${info.messageId}`);
}

main().catch((e) => { console.error('error:', e.message); process.exit(1); });
