# Instructions: run both PoCs step by step

This file covers everything you need to run the two experiments in this repo:

- **local-trigger**: serves `.ics` files over HTTP.
- **email-trigger**: sends real iMIP invite and cancel emails over SMTP.

For the background and the results, see [README.md](README.md).

---

## 0. Prerequisites

| Need | Check |
|---|---|
| Node.js 18 or newer | `node -v` |
| npm | `npm -v` |
| Python 3, only for `validate.py` | `python3 --version` |
| iOS Simulator (Xcode) and/or Android Emulator (Android Studio) | to open the links or check the calendar |
| **Two different email accounts** for the email trigger | a sender (Gmail) and a receiver (connected to the phone's calendar) |

```bash
git clone <this-repo-url>
cd calendar-cancel-usecase
```

---

## 1. Local trigger (`.ics` over HTTP)

### 1.1 Start the server
```bash
cd local-trigger
node server.js                  # or: npm start
# optional:
PORT=9000 node server.js        # use another port
DEMO_START=2026-12-10 node server.js   # pin the event dates
```
The terminal prints the URLs. **`node server.js` on its own shows nothing on the emulator.** It only starts a web server on your laptop, so you have to open the URL in a browser on the simulator or emulator.

### 1.2 Open it on the simulator or emulator
| Device | Open this in the browser |
|---|---|
| iOS Simulator, in Safari | `http://localhost:8787` |
| Android Emulator, in Chrome | `http://10.0.2.2:8787` |

Shortcuts from the laptop terminal:
```bash
xcrun simctl openurl booted "http://localhost:8787/ics/add?type=single"
adb shell am start -a android.intent.action.VIEW -d "http://10.0.2.2:8787/ics/add?type=single"
```

### 1.3 Endpoints
| URL | What it does |
|---|---|
| `/ics/add?type=single` | adds one class |
| `/ics/add?type=series` | adds a weekly series |
| `/ics/cancel?type=single` | cancels the single class |
| `/ics/cancel?type=series` | cancels the series |
| `/ics/cancel?type=occurrence&date=YYYY-MM-DD` | cancels one date in the series |
| `/health` | health check (`ok`) |

### 1.4 What you'll see
- **iOS:** "Add to calendar" works. A cancel opened from a file usually does **not** remove the event, because opening a file is a one-time import.
- **Android:** the `.ics` file downloads, and Google Calendar doesn't import it.

Stop the server with `Ctrl + C`.

---

## 2. Email trigger (real iMIP emails)

### 2.1 Install
```bash
cd email-trigger
npm install
```

### 2.2 Create a Gmail App Password for the **sender** account
Gmail SMTP doesn't accept your normal password. It needs an App Password.

1. Open [Google Account › Security](https://myaccount.google.com/security) and turn on **2-Step Verification**.
2. Open [App Passwords](https://myaccount.google.com/apppasswords).
3. Enter a name, for example `imip-demo`, and click **Create**.
4. Google shows a **16-character password** such as `abcd efgh ijkl mnop`. Copy it. That is your `SMTP_PASS`.
5. Never commit it. If it leaks, delete it from the same page.

> Outlook or Office 365 can also be the sender: `SMTP_HOST=smtp.office365.com`, `SMTP_PORT=587`. Your organisation has to allow SMTP AUTH for that.

### 2.3 Set the SMTP variables (pick option A or B)

**Option A: export them in the terminal.** They only last for that terminal session.
```bash
export SMTP_HOST=smtp.gmail.com          # server HOSTNAME, not an email address
export SMTP_PORT=465
export SMTP_USER='sender@gmail.com'      # sender Gmail
export SMTP_PASS='abcd efgh ijkl mnop'   # the 16-char App Password
export FROM='"Demo Club" <sender@gmail.com>'   # same address as SMTP_USER
export TO='receiver@example.com'         # a DIFFERENT mailbox, synced to the phone calendar but other than Sender
```

**Option B: a `.env` file.** You set it up once, and it is gitignored.
```bash
cp .env.example .env
# edit .env with your values, then load it into the terminal:
set -a; source .env; set +a
```

Check it:
```bash
echo $SMTP_HOST   # should print smtp.gmail.com
echo $TO          # should NOT be the same as SMTP_USER
```

### 2.4 Set up the receiver (do this once)
- Connect the `TO` mailbox to the phone calendar:
  - **iOS:** Settings › Apps › Calendar › Calendar Accounts › Add Account. On iOS 17 it's Settings › Calendar › Accounts.
  - **Android:** add the Google account to the Google Calendar app.
- To auto-add without Accept: open Google Calendar on the web › Settings › Event settings › **Add invitations to my calendar** and set it to **From everyone**. You can also save the sender in Contacts.

### 2.5 Commands
```bash
# Check without sending (prints the raw email):
node send-imip.js request --type single --dry-run

# Single class
node send-imip.js request --type single     # invite   (SEQUENCE 0)
node send-imip.js update  --type single     # moved 1h (SEQUENCE +1)
node send-imip.js cancel  --type single     # removed  (METHOD:CANCEL, same UID)

# Weekly series (x4)
node send-imip.js request --type series
node send-imip.js cancel-occurrence --date YYYY-MM-DD   # a wrong date lists the valid ones
node send-imip.js cancel  --type series

# Helpers
node send-imip.js status    # show the current SEQUENCE per UID
node send-imip.js reset     # forget local state (cancel first, see the warning below)
```

Validate a generated calendar file:
```bash
node send-imip.js request --type series --dry-run --ics-out /tmp/r.ics
python3 validate.py /tmp/r.ics
```

### 2.6 Step-by-step test
1. `request --type single`, then check that the event shows in the calendar. If it doesn't auto-add, Accept it.
2. `update --type single`, then check that the same event moved 1 hour.
3. `cancel --type single`, then check that the event was removed.
4. `request --type series`, then check that 4 weekly events appear.
5. `cancel-occurrence --date <date>`, then check that only that date disappears.
6. `cancel --type series`, then check that the rest disappear.

After each step on the iPhone, **pull to refresh**: open the Calendar app, tap **Calendars** at the bottom, pull the list down, and tap **Done**.

---

## 3. iPhone calendar sync tips
| Account on iPhone | Sync | Speed |
|---|---|---|
| iCloud | push | fast |
| Exchange / Outlook | push | fast |
| Google | **fetch** | 15 to 60+ minutes |

1. **Pull to refresh**: Calendar › Calendars › pull down.
2. Go to Settings › Apps › Calendar › Calendar Accounts › **Fetch New Data**, set Google to **Fetch** and pick **Every 15 Minutes**.
3. The Google Calendar or Outlook app uses push and updates almost instantly.
4. **Simulator:** if Google sign-in only offers "use your passkey" or a QR code, turn off **Skip password when possible** in Google Account › Security, or use a test Gmail without a passkey. You can also check on a real device or at calendar.google.com.

---

## 4. Troubleshooting
| Problem | Fix |
|---|---|
| `getaddrinfo ENOTFOUND <something>` | `SMTP_HOST` is wrong. It must be `smtp.gmail.com`, not an email address. |
| `Invalid login` / `535` | Use the **App Password**, not your normal password. Check that 2-Step Verification is on. |
| `SMTP_HOST env var is required` | The variables aren't set in this terminal. Re-run the exports or `set -a; source .env; set +a`. |
| An email arrives but nothing is added to the calendar | `FROM` and `TO` are the same account (it must be different), or Google's "Add invitations" setting needs Accept (set it to **From everyone**). |
| A cancel or update is ignored after `reset` | The phone still has a higher SEQUENCE. Delete the event on the phone, or cancel before you reset. |
| An Android emulator black screen with `node server.js` | That's expected. Open `http://10.0.2.2:8787` in Chrome on the emulator. |
| The iPhone is slow to update | Pull to refresh (see section 3). |

---

## 5. Safety
- `.env`, `.imip-state.json`, `node_modules` and `*.ics` are gitignored. **Never commit real passwords or email addresses.**
- Send test emails only to mailboxes you own.
