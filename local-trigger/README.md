# Local trigger: add / cancel via `.ics` files over HTTP

The app (or a browser) opens an `.ics` URL and the OS hands it to the calendar.
Add = `PUBLISH` or `REQUEST` with `SEQUENCE:0`. Cancel = same `UID`, `SEQUENCE:1`,
`METHOD:CANCEL` (or a re-`PUBLISH` with `STATUS:CANCELLED` / `EXDATE`).
Nothing is stored on the device: the server owns the UIDs.

**Result in one line:** iOS imports the add, but opening a cancel file does **not** reliably remove the event,
and Android does not import the file at all. See the [email trigger](../email-trigger/) for the reliable path.

## Files

| File | What it is |
|---|---|
| `server.js` | Zero-dependency Node server (`node:http`), port 8787, binds `0.0.0.0` |
| `rn/CalendarInviteDemo.tsx` | Expo / React Native screen that calls `Linking.openURL` on the endpoints (no `expo-calendar`, no storage) |
| `validate.py` | Checks the generated `.ics` (CRLF, 75-octet folding, required properties, CANCEL rules). Needs `pip install icalendar` |

## Run

```bash
node server.js                         # Node 18+, prints the URLs
PORT=9000 node server.js               # optional port
DEMO_START=2026-12-10 node server.js   # optional: pin dates if you add today and cancel another day
```

> `node server.js` only starts a web server on your laptop. **On its own it shows nothing on the
> emulator/simulator** (a black emulator screen is expected). Open the URL in the device's browser:

- **iOS Simulator:** open **Safari** > `http://localhost:8787` (the Simulator shares the Mac's localhost).
  Tap **Add single class** > **Add to Calendar**, check Calendar, then tap **Cancel single class**.
  From the terminal: `xcrun simctl openurl booted "http://localhost:8787/ics/add?type=single"`.
- **Android emulator:** open **Chrome** > `http://10.0.2.2:8787` (`10.0.2.2` = the host's loopback).
  Or `adb shell am start -a android.intent.action.VIEW -d "http://10.0.2.2:8787/ics/add?type=single"`.
- **Real device on the same Wi-Fi:** use the LAN URL that `server.js` prints.
- **From an RN app:** drop `rn/CalendarInviteDemo.tsx` into any Expo screen (use a debug build; release builds may block cleartext `http://` on Android).

Event times (UTC, derived from "tomorrow"): single class 13:00, 1 h, UID `4321-98765-single`;
weekly series x6 from 14:00, UID `4321-98765-series`.

## Endpoints

| Endpoint | Output |
|---|---|
| `GET /` | Mobile page with all buttons and "Add as" / "Cancel as" toggles |
| `GET /ics/add?type=single\|series[&method=publish\|request]` | `PUBLISH` (default) or `REQUEST` (with ORGANIZER/ATTENDEE), `SEQUENCE:0`, `STATUS:CONFIRMED` |
| `GET /ics/cancel?type=single\|series[&variant=cancel]` | `METHOD:CANCEL`, same UID, `SEQUENCE:1`, `STATUS:CANCELLED` |
| `GET /ics/cancel?type=occurrence&date=YYYYMMDD[&variant=cancel]` | `METHOD:CANCEL` with the occurrence's `RECURRENCE-ID` |
| `GET /ics/cancel?...&variant=publish` | `METHOD:PUBLISH` with `STATUS:CANCELLED`, or the full series with `EXDATE` for one occurrence |
| add `&view=1` | Same body as `text/plain`, readable in a browser |
| add `&download=1` | `Content-Disposition: attachment` instead of `inline` |
| `GET /health` | `ok` |

Validate the output:

```bash
curl -s "http://localhost:8787/ics/add?type=single" -o add.ics
curl -s "http://localhost:8787/ics/cancel?type=single" -o cancel.ics
pip install icalendar && python3 validate.py add.ics cancel.ics
```

## Observed behaviour

| Scenario | iOS (Safari > Calendar) | Android (Chrome) |
|---|---|---|
| Add (`PUBLISH` / `REQUEST`) | Preview sheet, **Add to Calendar** imports it | `.ics` is **downloaded**; Google Calendar won't import it |
| Cancel (`METHOD:CANCEL`) | Does **not** reliably remove the earlier event (treated as an import) | Nothing happens |
| Cancel (`PUBLISH` + `STATUS:CANCELLED` / `EXDATE`) | Not dependable; may not remove or update the earlier event | Nothing happens |
| Remote cancel by an admin | Impossible: requires the user to open a link | Impossible |

Takeaway: a file opened on the device is an **import**, not an iTIP scheduling message, so neither
platform guarantees removal. Reliable removal needs emailed iMIP (see [`../email-trigger`](../email-trigger/)).

## Recording

<!-- RECORDING: local-trigger -->
<!-- Example: ![Local trigger demo](../docs/local-trigger.gif)  or  https://github.com/user-attachments/assets/<id> -->
