// Minimal iCalendar (RFC 5545) line helpers shared by send-imip.js.
// Copied from ../local-trigger/server.js so this folder is self-contained.
'use strict';

const pad = (n) => String(n).padStart(2, '0');

// Date -> UTC "basic" form, e.g. 20261207T130000Z
const utc = (d) =>
  `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;

// Escape TEXT values (backslash, semicolon, comma, newline).
const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

// Fold content lines at 75 octets (UTF-8 safe); continuation lines start with a space.
function fold(line) {
  const out = [];
  let cur = '';
  let curBytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    const limit = out.length === 0 ? 75 : 74;
    if (curBytes + b > limit) { out.push(cur); cur = ''; curBytes = 0; }
    cur += ch; curBytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}

module.exports = { pad, utc, esc, fold };
