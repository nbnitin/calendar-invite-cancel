"""Validate the demo's .ics output. Usage: python validate.py file1.ics [file2.ics ...]
Needs: pip install icalendar"""
import sys
from icalendar import Calendar
ok = True
for path in sys.argv[1:]:
    raw = open(path, 'rb').read()
    errs = []
    lines = raw.split(b'\r\n')
    if not raw.endswith(b'\r\n'): errs.append('does not end with CRLF')
    if b'\n' in raw.replace(b'\r\n', b''): errs.append('bare LF found')
    if any(len(l) > 75 for l in lines): errs.append('line > 75 octets')
    cal = Calendar.from_ical(raw)
    for k in ('VERSION', 'PRODID', 'METHOD'):
        if k not in cal: errs.append(f'missing {k}')
    method = str(cal.get('METHOD'))
    for ev in cal.walk('VEVENT'):
        for k in ('UID', 'DTSTAMP', 'DTSTART', 'SEQUENCE', 'STATUS'):
            if k not in ev: errs.append(f'VEVENT missing {k}')
        if method in ('CANCEL', 'REQUEST'):
            for k in ('ORGANIZER', 'ATTENDEE'):
                if k not in ev: errs.append(f'{method} needs {k}')
        if method == 'CANCEL':
            if int(ev['SEQUENCE']) < 1: errs.append('CANCEL should bump SEQUENCE')
            if str(ev['STATUS']) != 'CANCELLED': errs.append('CANCEL should have STATUS:CANCELLED')
        if hasattr(ev, 'errors') and ev.errors: errs.append(f'parse errors {ev.errors}')
        summary = f"{method:8} UID={ev['UID']} SEQ={ev['SEQUENCE']} STATUS={ev['STATUS']}"
        if 'RECURRENCE-ID' in ev: summary += f" RECURRENCE-ID={ev['RECURRENCE-ID'].dt:%Y-%m-%d %H:%MZ}"
        if 'RRULE' in ev: summary += f" RRULE={ev['RRULE'].to_ical().decode()}"
        if 'EXDATE' in ev:
            ex = ev['EXDATE'] if isinstance(ev['EXDATE'], list) else [ev['EXDATE']]
            summary += ' EXDATE=' + ','.join(f'{d.dt:%Y-%m-%d}' for e in ex for d in e.dts)
    print(('OK  ' if not errs else 'FAIL') + f' {path.split("/")[-1]}: {summary}' + ('' if not errs else f'  -> {errs}'))
    ok &= not errs
sys.exit(0 if ok else 1)
