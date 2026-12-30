# Connect PDC client meetings to Google Calendar

You can schedule appointments in **Operations → Meetings** without a Google account. Google sync is optional. It sends appointments you select in PDC to your calendar. Changes in Google Calendar do not update PDC.

## Add a single appointment without setup

Open a saved, pending booking and select **Add to Google Calendar**. Choose your calendar, check the appointment and save it in Google. The [one-time draft](https://developers.google.com/workspace/calendar/api/concepts/inviting-attendees-to-events) uses a generic title and saved times. It omits the client's name. **Download .ics** provides an alternative file for manual import and includes the client name. Neither manual copy tracks subsequent changes. Avoid adding the same booking manually and by sync.

## One-time setup for the server administrator

1. In [Google Cloud](https://console.cloud.google.com/), enable the Google Calendar API, configure your consent screen and create an OAuth client of type **Web application**. If the app is in testing, include each person who will connect a calendar among the test users.
2. Register the exact callback for the site you use. For the local dashboard at `http://127.0.0.1:3000`, use `http://127.0.0.1:3000/api/calendar/callback`. For a hosted installation, use the site's HTTPS origin followed by `/api/calendar/callback`. Open the dashboard on that same host when connecting. See [Google's OAuth guide for web applications](https://developers.google.com/identity/protocols/oauth2/web-server).
3. Set these variables in the private server environment and restart the server. If the Sales calendar already works on this server, keep the existing configuration.

| Variable | Value |
| --- | --- |
| `GOOGLE_CLIENT_ID` | OAuth web client ID |
| `GOOGLE_CLIENT_SECRET` | Secret for the web client |
| `GOOGLE_REDIRECT_URI` | Exact registered callback |
| `GOOGLE_CALENDAR_ENCRYPTION_KEY` | A persistent base64-encoded 32-byte key. Generate it once with `openssl rand -base64 32`. |

Keep secrets out of chat, browser code and source control. Store the encryption key securely across deployments. The server needs it to read existing encrypted Google tokens.

## Connect your calendar

1. Sign in with a PDC account that has **Meetings** access. Admin can enable this in **Team → Permissions** for a coach, nutritionist or operations manager.
2. Open **Operations → Meetings** and connect your Google account. Approve the calendar permissions, then choose a [calendar you can edit](https://developers.google.com/workspace/calendar/api/v3/reference/calendarList/list). Add a separate connection for another Google account or calendar. A single login can use its own calendars across its permitted workspaces.
3. Choose that calendar when scheduling a meeting. Check the sync status in PDC. If access expires, reconnect the original account, then retry the failed change. A connection with linked client meetings or pending changes cannot be switched to a different calendar.

The client meeting sync sends the title (meeting number and client name) and times to Google, marks the event private and adds no guests. Choose a calendar suitable for client names. Coaching notes, client phone numbers and health records stay in PDC. PDC uses a stable [Google event ID](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert) to update the same event on rescheduling or retry.
