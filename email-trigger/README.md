# Email trigger: add / cancel via real iMIP emails

`send-imip.js` sends real calendar emails ([iMIP, RFC 6047](https://www.rfc-editor.org/rfc/rfc6047)) over SMTP:
`REQUEST` adds the event, `CANCEL` with the **same `UID`** and a **higher `SEQUENCE`** removes it.
The receiver's mail/calendar provider (Google Calendar, Outlook/Exchange, iCloud) processes the message
on the server and the phone syncs the result. The app stores nothing and needs no calendar permission,
and an **admin cancel works even when the app is closed**.

**Result:** works end to end (add, update, cancel, series, cancel one occurrence).

## Setup

Requirements: Node 18+, two **different** mailboxes.

1. `npm install`
2. **Sender (organizer):** a Gmail account with 2-Step Verification on. Create an **App Password** at
   [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords) and use it as `SMTP_PASS`
   (not your normal password).
3. **Receiver (attendee):** a different mailbox that is connected to the phone's calendar
   (another Gmail, a work Outlook, iCloud...).
4. Configure:

```bash
cp .env.example .env      # fill in, never commit .env
set -a; source .env; set +a
```

| Variable | Value |
|---|---|
| `SMTP_HOST` | `smtp.gmail.com` (a **hostname**, not an email address) |
| `SMTP_PORT` | `465` (TLS) or `587` (STARTTLS) |
| `SMTP_USER` | the sender Gmail address |
| `SMTP_PASS` | the sender's 16-character App Password |
| `FROM` | same account as `SMTP_USER`, e.g. `Demo Club <sender@example.com>` |
| `TO` | a **different** mailbox than `FROM` |
| `SMTP_SECURE` | optional `true`/`false` (default: `true` on port 465) |
| `STATE_FILE` | optional path for the SEQUENCE state file |

## Commands

```bash
node send-imip.js request --type single            # invite, SEQUENCE 0
node send-imip.js update  --type single            # SEQUENCE+1, moved 1 h later
node send-imip.js cancel  --type single            # METHOD:CANCEL, same UID, SEQUENCE+1
node send-imip.js request --type series            # weekly x4
node send-imip.js cancel-occurrence --date YYYY-MM-DD   # cancel one occurrence (RECURRENCE-ID); a wrong date lists valid ones
node send-imip.js cancel  --type series            # cancel the whole series
node send-imip.js status                           # show local SEQUENCE state
node send-imip.js reset                            # forget local state
```

Flags: `--dry-run` prints the raw MIME instead of sending (no SMTP needed, state not saved);
`--save-state` with `--dry-run` advances state to rehearse a sequence; `--ics-out FILE` also writes
the calendar part (check it with `python3 validate.py FILE`, needs `pip install icalendar`).

UIDs are fixed (`4321-98765-single@calendar-demo`, `4321-98765-series@calendar-demo`). The script keeps
`SEQUENCE` in `.imip-state.json` on **your laptop only** (gitignored); nothing is stored on the phone.

## Step-by-step test

1. `node send-imip.js request --type single --dry-run` to check the message without sending.
2. `node send-imip.js request --type single`, then check the receiver's calendar (phone or web): event appears (or Accept it, see results).
3. `node send-imip.js update --type single`, then check: the same event moves 1 h later.
4. `node send-imip.js cancel --type single`, then check: the event is removed.
5. `node send-imip.js request --type series`, then check: 4 weekly events.
6. `node send-imip.js cancel-occurrence --date <one of the dates>`, then check: only that one disappears.
7. `node send-imip.js cancel --type series`, then check: the rest disappear.

## Results observed

- **Works end to end**: REQUEST adds, update moves, CANCEL removes; series and single-occurrence cancel work.
- **Gmail auto-add**: the invite is added without any tap only when Google Calendar's
  *Settings > Event settings > "Add invitations to my calendar"* is **"From everyone"**, or the sender is a
  **known sender** (in Contacts). Otherwise the email arrives and you must **Accept** first.
- **Cancel removes the event** automatically once it is in the calendar.
- **iOS Simulator**: adding the Google account may force a **passkey / QR code** sign-in. Turn off
  **"Skip password when possible"** in Google Account > Security, or use a test account without a passkey.
- **iOS sync is slow for Google**: iOS fetches Google calendars (no push). Pull to refresh or set Fetch to
  every 15 minutes. The Google Calendar app and Outlook use push and update almost instantly.

## iPhone calendar sync: use case & possible actions

The add/cancel happens **instantly on the server** (Google Calendar). The iOS Calendar app syncs Google
accounts by **fetch, not push**, so the phone can lag by **15 to 60+ minutes**.

| Account type in iOS Calendar | Sync | Typical delay |
|---|---|---|
| Google (CalDAV) | Fetch | 15 to 60+ min |
| Exchange / Outlook | Push | Seconds to a minute |
| iCloud | Push | Seconds to a minute |
| Google Calendar app / Outlook app | Push | Near instant |

Possible actions:

1. **Pull to refresh**: Calendar app > **Calendars** > pull the list down.
2. **Fetch schedule**: Settings > Apps > Calendar > Calendar Accounts > **Fetch New Data**: Google = **Fetch**, schedule **Every 15 Minutes** (iOS 17: Settings > Calendar > Accounts).
3. **Use a push app**: Google Calendar or Outlook app.
4. **Simulator**: add the Google account via Calendar Accounts; if sign-in forces a passkey or QR, turn off **"Skip password when possible"** in Google Account security or use a test account without a passkey; otherwise verify on a real device or [calendar.google.com](https://calendar.google.com).
5. **Auto-add without Accept**: Google Calendar **"Add invitations to my calendar: From everyone"**, or make the sender a known contact.

Product implication:

- The member may **briefly still see a cancelled class** on the iPhone until the next sync.
- The **app's own UI is the source of truth** for bookings.
- Cancel confirmation copy can mention: *"Your calendar will update shortly; this can take a few minutes."*

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `getaddrinfo ENOTFOUND you@example.com` | `SMTP_HOST` holds an email address. Set `SMTP_HOST=smtp.gmail.com` (`echo $SMTP_HOST` to check). |
| `Invalid login` / `535` | Use a Google **App Password**, not the account password; 2-Step Verification must be on. |
| Email arrives but nothing changes in the calendar | `FROM` and `TO` are the same mailbox: you are the organizer, so the invite is ignored (the script warns). Use a different `TO`. Or Gmail is waiting for **Accept** (see auto-add setting). |
| Cancel/update ignored | The receiver only applies a message with a **higher `SEQUENCE`** for the same UID. If you ran `reset`, the SEQUENCE restarts at 0 and the old event may ignore new messages: always `cancel` **before** `reset`, or delete the old event by hand. |
| Event shows on web but not on iPhone | Fetch-based sync; see the sync section above. |

## Screenshots

<img width="2172" height="724" alt="Terminal prompts with updated username" src="https://github.com/user-attachments/assets/53dc474f-d974-45ee-bca0-8b6be7231aab" />
<img width="2172" height="724" alt="Terminal prompts updated to nitinBhatia" src="https://github.com/user-attachments/assets/525f325e-74d9-43e3-8664-a3252a27f285" />

On android close the calendar app and reopen to resync, and on iOS use calendar button at bottom and on next screen and then pull to refresh

<img width="1206" height="2622" alt="Screenshot iPhone 18 Pro 05-12-2026 at 7 43 28 PM" src="https://github.com/user-attachments/assets/7085df3f-00e3-46b9-8934-0c0cb51e1ca6" />



