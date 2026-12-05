# Removing app-added events from a phone's calendar when a class is cancelled

A use case study with two runnable demos:

- **[`local-trigger/`](local-trigger/)**: the app opens an `.ics` file served over HTTP (add, then cancel).
- **[`email-trigger/`](email-trigger/)**: the server emails real iMIP invites (`REQUEST`, then `CANCEL`) to the member's mailbox.

> Step-by-step setup and commands: see [INSTRUCTIONS.md](INSTRUCTIONS.md).

## The problem

A fitness/booking app lets a member add a class to the phone's calendar. Later the class is cancelled,
either by the member in the app or **remotely by an admin**. The calendar event should disappear, ideally:

- **without the app storing calendar event IDs** on the device (no local mapping table, nothing to lose on reinstall or a new phone), and
- **without asking for full calendar permission** (read/write access to every event the user has).

## Standards background

| Standard | What it gives us |
|---|---|
| **iCalendar, [RFC 5545](https://www.rfc-editor.org/rfc/rfc5545)** | The `.ics` format. Every event has a `UID`, a globally unique, **stable primary key** for that event. `SEQUENCE` is a revision counter that goes up on every significant change. `STATUS:CANCELLED` marks a dead event. `RRULE` / `EXDATE` / `RECURRENCE-ID` describe series and single occurrences. |
| **iTIP, [RFC 5546](https://www.rfc-editor.org/rfc/rfc5546)** | Scheduling semantics on top of iCalendar: `METHOD:REQUEST` (invite / update) and `METHOD:CANCEL` (remove). A client applies a message to the event with the **same `UID`** if its `SEQUENCE` is higher than what it already has. A `CANCEL` with `RECURRENCE-ID` cancels one occurrence of a series. `METHOD:PUBLISH` is a plain one-way import with no scheduling meaning. |
| **iMIP, [RFC 6047](https://www.rfc-editor.org/rfc/rfc6047)** | How iTIP messages travel by **email** (`text/calendar; method=REQUEST|CANCEL` MIME part). This is what Outlook, Gmail and iCloud process automatically. |

So the server, not the app, owns the identity: derive the `UID` from stable server-side ids
(e.g. `{classId}-{occurrenceId}-single`), send `REQUEST` with `SEQUENCE:0` to add and `CANCEL`
with the same `UID` and a higher `SEQUENCE` to remove. The device never needs to remember anything.

## Comparison

| | Local trigger (`.ics` file opened on device) | Email trigger (iMIP `REQUEST`/`CANCEL`) | App-side logic (`expo-calendar`) |
|---|---|---|---|
| **Permissions** | None (OS shows its own import sheet) | None in the app | Calendar permission; finding/removing events needs **full access** (iOS 17 "write-only" can add but not read/delete) |
| **Remote (admin) cancel awareness** | No: only fires if the app is open and the user taps | **Yes**: server emails the cancel whenever it happens | No: the app only knows if it is running and gets told |
| **Device storage** | None | None (server owns UID + SEQUENCE) | Must store event IDs per booking (lost on reinstall/new device) |
| **Reliability of removal** | **Unreliable**: opening a cancel file is an *import*, not a scheduling message; iOS usually does not remove the earlier event | **Reliable**: Gmail/Google Calendar, Outlook/Exchange and iCloud remove the event by UID | Reliable only for events the app itself created on that device, while it has permission |
| **Android behaviour** | Chrome downloads the `.ics`; Google Calendar won't import it, nothing happens | Works via Gmail / Google Calendar (server-side), syncs to the phone | Works, same permission/storage trade-offs |
| **Effort** | Low | Medium (email sending, organizer address, SEQUENCE tracking on server) | Medium/high (permission UX, ID mapping, edge cases) |

## Conclusion

- **Email trigger is the reliable option.** Tested end to end: `REQUEST` adds the event, `CANCEL` (same UID, higher SEQUENCE) removes it, for single classes, series and single occurrences, including remote cancels.
- **Local `.ics` cancel is unreliable.** iOS imports the add, but a cancel file does not reliably remove it; Android does not import at all.
- **App-side `expo-calendar` logic can't see remote cancels** (admin cancels while the app is closed) and needs full calendar access plus stored event IDs.

## Limitations of the email trigger (iMIP)

iMIP is the most reliable option, but the last step happens in the member's mail and calendar apps, which we don't control:

| Limitation | What happens | Mitigation |
|---|---|---|
| Email not linked to the device calendar | If the booking email (e.g. Yahoo or a work address) isn't added to the phone's calendar, the invite stays in the inbox; the event is neither added nor removed | Ask members to use an email that is synced to their phone calendar |
| Auto-add settings | Gmail doesn't add invites from unknown senders until the member accepts, unless "Add invitations to my calendar" is set to "From everyone"; Outlook/Exchange admin policies can also block it | Use a consistent, recognisable sender; tell members to accept the first invite |
| Spam / Promotions folder | If the mail lands there, nothing reaches the calendar | Proper SPF/DKIM/DMARC on the sending domain |
| Sync delay | iOS fetches Google calendars periodically, so a cancel can show 15+ minutes late | Pull to refresh, "Fetch every 15 minutes", or the Google Calendar / Outlook apps (push) |
| Member-modified events | If the member copies the event to another calendar or edits it, `CANCEL` won't remove that copy | None; outside our control |
| Backend errors | If the `UID` changes, `SEQUENCE` isn't incremented, or the `ORGANIZER`/sender differs, the calendar won't match the `CANCEL` | Store a stable UID per booking/occurrence on the server, always bump `SEQUENCE`, use one organizer address |

No approach can guarantee 100% removal, because the member controls their own calendar. iMIP covers the most cases with no app permission and nothing stored on the device.

## iPhone calendar sync: use case & possible actions

The add/cancel on the server side (Google Calendar) is **instant**. The delay is on the iPhone:
the iOS Calendar app syncs Google accounts by **fetch, not push**, so a new or cancelled event can take
**15 to 60+ minutes** to appear or disappear.

| Account type in iOS Calendar | Sync | Typical delay |
|---|---|---|
| Google (CalDAV) | Fetch | 15 to 60+ min (depends on Fetch schedule) |
| Exchange / Outlook | Push | Seconds to a minute |
| iCloud | Push | Seconds to a minute |
| Google Calendar app / Outlook app | Push | Near instant |

Possible actions:

1. **Pull to refresh**: Calendar app > **Calendars** > pull the list down to force a sync.
2. **Fetch schedule**: Settings > Apps > Calendar > Calendar Accounts > **Fetch New Data**: set Google to **Fetch** and **Every 15 Minutes** (iOS 17: Settings > Calendar > Accounts).
3. **Use a push app**: the Google Calendar or Outlook app shows changes almost immediately.
4. **iOS Simulator**: add the Google account via Calendar Accounts. If sign-in forces a passkey or QR code, turn off **"Skip password when possible"** in Google Account > Security, or use a test account without a passkey. Otherwise verify on a real device or on [calendar.google.com](https://calendar.google.com).
5. **Auto-add without Accept**: in Google Calendar, Settings > Event settings > **"Add invitations to my calendar: From everyone"**, or add the sender to Contacts (known sender).

Product implication:

- A member may **briefly still see a cancelled class** on the iPhone until the next sync.
- The **app's own UI is the source of truth** for bookings, not the device calendar.
- Cancel confirmation copy can say something like: *"Your calendar will update shortly; this can take a few minutes."*

## Folder map

```
.
├── README.md              this file
├── LICENSE                MIT
├── local-trigger/         .ics files served over HTTP (zero dependencies)
│   ├── server.js          node server.js -> http://localhost:8787
│   ├── rn/CalendarInviteDemo.tsx   Expo/RN screen: Linking.openURL to the endpoints
│   ├── validate.py        checks the generated .ics (pip install icalendar)
│   ├── package.json
│   └── README.md
└── email-trigger/         real iMIP emails over SMTP (nodemailer)
    ├── send-imip.js       request | update | cancel | cancel-occurrence | status | reset
    ├── lib/ics.js         RFC 5545 line helpers (fold, escape, UTC dates)
    ├── validate.py
    ├── package.json
    ├── .env.example       placeholder SMTP settings
    └── README.md
```

## Recordings

### Local trigger
<!-- RECORDING: local-trigger -->
<!-- Example: ![Local trigger demo](docs/local-trigger.gif)  or  https://github.com/user-attachments/assets/<id> -->

### Email trigger
<!-- RECORDING: email-trigger -->
<!-- Example: ![Email trigger demo](docs/email-trigger.gif)  or  https://github.com/user-attachments/assets/<id> -->

> Tip: on GitHub you can drag an `.mp4`/`.mov` into the README editor; it becomes a `https://github.com/user-attachments/assets/...` link that plays inline.

## License

[MIT](LICENSE)
