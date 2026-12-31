# PDC Client Dashboard

Run the dashboard with the Node.js server or deploy its Dockerfile in Coolify. See the Sales CRM deployment section below. GitHub Pages and opening index.html directly cannot run the authenticated CRM.

## Team logins and page permissions

1. As an admin, open **Operations → Team → + Add team member**. Give each person a unique email and initial password, select a role and review the checked pages. Choose **Create account**.
2. For a coach, select **Assign clients**, check the clients and choose **Save assignments**. Uncheck a client to remove access. Moving a client takes them out of the previous coach's view. Assignments leave paused and stopped plans on hold.
3. Use **Permissions** to change the role or pages later. Saving a change ends that member's sessions. They must sign in again. **Reset password** and **Disable** also end sessions.
4. Use **Copy login link** beside the role to copy the matching sign-in page. The general login detects the role from the account. A role link still requires the matching account and password. A link beginning with `127.0.0.1` works only on the server computer. Other devices need a reachable HTTPS deployment.

| Login | Available access |
| --- | --- |
| [Admin](http://127.0.0.1:3000/#login-admin) | Full access including Team. Admin permissions are fixed. |
| [Coach](http://127.0.0.1:3000/#login-coach) | Only explicitly assigned clients. Live is required and includes daily statuses, weight summaries and star ratings. The other eight monitoring options can be changed individually. |
| [Sales](http://127.0.0.1:3000/#login-salesperson) | Assigned leads and the salesperson's own activity. Choose CRM, Sales reports and Operations separately. |
| [Accounts](http://127.0.0.1:3000/#login-finance) | Choose Payments, Installments, Purchases and Commission separately. Coaching notes and meal photos stay private. |

New accounts start with the role defaults. **Meetings** is an additional, optional permission for coaches, nutritionists and operations managers. Existing page selections are retained. The server checks page access and client assignments on requests, including direct links, reports and downloads.

## Monthly PDC meetings

Open **Operations → Meetings** or select the meeting count in **Client Monitoring → Live** or **Overview**. Each plan includes one meeting per month. A three-month plan with one completed meeting shows **1/3 done**. Pending and missed appointments do not count as done. History, Live, Overview and Meetings use the same client records.

1. Select a client to see the entire plan. The first date comes from the client record. Suggested dates keep the original day of the month when possible and use the last day of shorter months.
2. Select a day in the calendar, choose **Schedule meeting**, confirm the monthly slot, time in India and duration, then save. A planned slot has no booked time. A pending slot with a time is **Booked**. PDC checks for overlapping pending bookings for that client or scheduler.
3. Open an entry in the list to reschedule it or change its status to **Done** or **Missed**. **Clear booking** removes the time and returns the meeting to the plan. Other slots retain their dates. Paused and stopped plans block scheduling. Remove any existing external Google event separately if needed.
4. Use **Google Calendar** for optional [one-way sync setup](docs/MEETINGS-GOOGLE.md). Without server configuration, open a saved booking and choose **Add to Google Calendar** for a one-time draft or **Download .ics** for a manual import. Linked calendar updates and manual copies are independent.

## Personal Client Monitoring V1.0

[ગુજરાતી માર્ગદર્શિકા](docs/CLIENT-MONITORING-GU.md) · [Local monitor](http://127.0.0.1:3000/#view-monitor)

Open **Operations → Client Monitoring**. The monitor reads the existing PDC client master. Admins create accounts in Team. Admins and operations managers can assign staff in **Profile & link**, record consent and issue a private check-in link. Local loopback links work only on the server computer. Use an authorized, reachable HTTPS origin for other devices. A link is a bearer credential. The client must reopen the original link after reloading the browser. Links expire at plan end or after 30 days. Replacing a link revokes the previous one.

- **Live → Client / plan** shows the plan length, current day, days left and start and end dates under each name. Both dates count. For 1 January through 31 March 2026, 5 January is **Day 5/90** with 85 days left. The count follows calendar dates in India, including weekends and 29 February.
- On today's date, admins and operations managers can choose **Pause / Stop** in Live or manage service in Progress or the client profile. Confirming either action freezes the day count, blocks check-ins, suspends coaching reminders and revokes both private links. Held clients stay red in Live and are excluded from active totals. History and payments remain available.
- Choose **Resume / Stop** for a paused client or **Resume service** for a stopped client. Resuming preserves the day number and extends the plan end by the number of days on hold. Issue new links as needed. Review any existing meeting dates because they remain on their original schedule. Older pauses without a recorded date start counting from the upgrade date.
- Staff may record meals manually or upload photos after consent. Clients upload through their own link. The portal scales images locally. The default aggregate photo quota is 1024 MiB. Set `MONITOR_PHOTO_LIMIT_MB` to adjust it. Deleting an unlinked client removes the associated monitoring history and photos.
- A server timer calculates pending tasks every minute. Configure IST deadlines and escalation in Settings. Earlier follow-ups begin on the first monitored day and can catch up 31 days after an outage. Staff notes on follow-ups stay out of client views.
- Browser push is optional and requires permission. Web Push delivery needs internet connectivity and browser support. Configure `VAPID_SUBJECT` with the operator's HTTPS contact URL or mailto URI for deployment. Keep the VAPID signing key in the private SQLite volume. Subscriptions receive generic text only.
- Daily and Monday-to-selected-date reports share calculations with Excel and PDF exports. Historical team views use current assignments and feedback frequency. The multilingual assistant uses an offline nearest-neighbour text classifier and a restricted set of read-only calculations. It sends no queries or health records to an external AI provider.
- In **Live**, **Starting weight** comes from the profile. Admins and managers can select the value to edit it. If absent, the first recorded weight in the plan is marked **First log**. Select **Current weight** to save a weekly weigh-in separately. **Last** shows the most recent earlier reading while the week's update is missing.
- **Star review** beside **Form** shows overall satisfaction for the selected week. Select it to read the full review and feedback. A dash means no form was received. **Not rated** means a submitted form has no satisfaction score.
- Open **Live monitor → Weekly review** or **Reports → Weekly**. The report counts meals for the selected day and weekly check-ins through that date. Choose a coach to filter the report and its downloads. Select a weight category or feedback count to open the clients in that group.
- Use **Weekly → Save weekly feedback** to record the form and any newly entered weight together. **Save weight** also works separately. The report compares each active client's weight with the previous calendar week and lists missing comparisons separately. Total and average reductions include only clients whose weight fell.
- **Overall satisfaction** uses a 1–5 scale. The percentage is the unrounded mean divided by five, displayed as a whole percent. Ratings of 1–3 are flagged for review. A legacy form without this rating still counts as received and is excluded from the mean. **Coach support** remains a separate measure.
- In **Weekly check-ins**, enter a weight directly and select **Save**. The row shows whether the current weight came from the client or a manual update. This does not complete a pending form or change any existing reviews.
- Use [Preview form](http://127.0.0.1:3000/weekly-form.html#preview) to try the client questionnaire without saving. For a real submission, an admin or operations manager chooses **Form link → Create form link** after recording consent, copies the link before closing, and shares it privately. Use a reachable HTTPS deployment to collect replies from other devices.
- Each form link is independent of the full check-in portal. It shows the client's name and current week, and accepts one response per week until it expires (up to 30 days or plan end). Anyone with the link can submit for this client. **Replace form link** invalidates the previous form link. **Revoke form link** stops future submissions. Pausing monitoring or withdrawing consent revokes both kinds of link.
- Weight, overall satisfaction and coach support are required on the dedicated form. The written review, feedback for the coach and habit questions are optional. One submission saves the weight and answers together. **View response** shows the answers. Later manual weight corrections leave feedback intact.
- New monitoring tables, images and private credentials are excluded from existing JSON exports. Back up the complete SQLite database using SQLite's online backup command, store the copy privately and test the restore. Never put the database or backups in the public static directory.

## Features

- Client name, phone, plan months, start date, end date, and next PDC meeting tracking
- Nutritionist assignment for Dr Luv Patel and Dt Nilesh Lakhani
- Active and old client buckets for running and expired plans
- Service amount, received amount, pending amount, and payment mode tracking
- Meeting reminder list for overdue and next 7 days
- Automatic monthly PDC meeting schedule for each plan
- Meeting history with Done, Missed, Pending, weight, goal, and notes
- Payment installment history with date, amount, mode, and note
- Renewal reminders before plan end date
- Interested client status with follow-up date reminders
- Google Sheet auto-sync through Google Apps Script Web App URL
- WhatsApp reminder message with pending amount and meeting date
- Browser notification button for today/tomorrow meetings
- Search, status filter, edit, delete, mark paid, print, import, and export
- Client and CRM data save to the shared server database; existing browser client data can be imported

## Backup

Use the `Export` button regularly. It downloads a JSON backup file. Use `Import` to restore the same file later.

## Reminder Note

Browser notifications work when the dashboard is open and notification permission is allowed. WhatsApp messages open in WhatsApp Web with the reminder text ready to send.

## Google Sheet Sync Setup

1. Create or open the Google Sheet you want to sync into.
2. Go to `Extensions` > `Apps Script`.
3. Paste the code from `google-apps-script.gs`.
4. If the script is not bound to the sheet, set `SPREADSHEET_ID` in `Project Settings` > `Script properties`.
5. Click `Deploy` > `New deployment`.
6. Select type `Web app`.
7. Set `Execute as` to `Me`.
8. Set `Who has access` to `Anyone`.
9. Deploy and copy the Web App URL.
10. Paste that URL in the dashboard's `Google Sheet` settings and click `Save URL`.

After this, saving a client, updating payments, editing meetings, and using `Sync All` will write rows to the Google Sheet automatically.
Use `Load Sheet` to pull the latest Google Sheet records back into the dashboard and merge them into the current view.

## Sales CRM (version 2)

The dashboard now runs a Node.js 24+ server with a shared SQLite database. Browser-only authentication has been replaced with server-verified accounts, hashed passwords, HttpOnly sessions and role permissions. CRM features include lead assignment, phone-and-service deduplication, call histories, follow-up queues, purchase approval, automatic PDC client creation, salesperson reports, CSV exports and an audit trail.

### Sales overview

When the CFL connection is configured, admins open Sales & CRM on the live LP dataset. CRM, Sales Reports and exports share the same read-only snapshot. Refresh CFL reloads it. PDC records opens the separate local workspace for adding leads, logging calls and recording purchases. Staff accounts retain their assigned PDC records.

Select **Monthly** in the CRM period menu and pick a month and year. The selection carries over to **Sales Reports**, where you can also change it. Past months include every day of the month. The current month runs through today in IST. **Complete Lead Status**, overdue follow-ups and the default lead list show the current state of leads created that month. The other CRM presets, including **This month**, retain the full current workload.

Select a figure to see the matching leads and use **Clear** to return to the list for the selected period. Calls and confirmed purchases use their own dates, so they may include older leads. Receipts include payments to date on those purchases. Multiple confirmed purchases by the same mobile number count as one converted client. Completed follow-ups display a dash in PDC because PDC only stores the next follow-up date.

Use **Jump to…** for the four reports below the overview or the PDC lead list.

Select any number in **Salesperson Performance**, **Product-Wise Business** or **Lead Source Report** to open the matching lead list. This includes the product totals. Each lead appears once. For calls, talk time and completed follow-ups, each lead shows its contribution for the chosen salesperson and period. Received amounts include leads with a positive receipt. Pending amounts include only leads with a balance. Zero opens an empty list. A dash means the metric is unavailable. **Back to report** returns to the selected number.

- **Complete Lead Status** assigns one status per lead. Pending means no contact attempt. Unanswered calls and invalid numbers appear in Not Connected. Deferred leads appear in Decision Pending. A proposal or a hot lead after contact indicates high interest. Purchases awaiting approval stay in Payment Pending until confirmed. Select a row to see the matching leads.
- **Salesperson Performance** compares current assigned leads, calls by the person who logged them and confirmed purchases by the recorded salesperson. Unassigned leads have their own column.
- **Product-Wise Business** groups new leads and confirmed purchases by service. Each buyer counts once per product and once across all products in the total.
- **Lead Source Report** groups new leads, conversions and receipts by acquisition source. A purchase retains its recorded source even if a lead changes later.

### Coolify deployment

Before switching production to this version:

1. In the **existing browser/profile** used for PDC, log in to the old dashboard and **Export** the existing clients. Keep that JSON backup. Do not clear browser storage.
2. Use the application's existing Dockerfile build and keep its internal port at **80**.
3. Add a **persistent named volume** mounted at **`/app/data`**. This is required: SQLite, accounts and sessions live there. Use one running application replica; SQLite is local to this volume.
4. Add runtime environment variables **`ADMIN_EMAIL`** (your admin email) and **`ADMIN_PASSWORD`** (a new password of at least 5 characters). Optional: `ADMIN_NAME`. The initial account is created only when the database is empty. Later password changes use My password or Team → Reset password.
5. Deploy this version, then log in with those new credentials. The previous password embedded in the website no longer applies.
6. From the original browser, click **Back up & import existing clients**. A backup is downloaded before migration. This copies browser client records without removing the original browser backup. Alternatively use the existing client JSON Import control. Imported records persist on the server after a successful save.
7. In **Team**, create each salesperson's account. Assign leads in **CRM**. Nutritionist accounts can use their own names; they appear in the assignment lists and can read only clients assigned to that name.

**Backup and rollback:** export CRM & clients in Team and back up the persistent `/app/data` volume using your server's volume-backup process. The JSON export contains business records but not password hashes or sessions. To roll back, redeploy the previous image and retain the database volume; the old application uses browser storage, so the predeployment export is required for restoring its client state. New CRM records are only available in this version.

### Workflows and reporting

- Salespeople see and update only their assigned leads. Admins see all records and manage users; nutritionists cannot access sales data.
- Calls are manually logged. The server records the signed-in caller and timestamp; dial links open the device's calling app. Automatic telephony/recording is not integrated.
- Salespeople record a pending purchase. An admin verifies it before it counts as a confirmed sale. PDC services create a PDC client; general services remain in CRM with their own payment tracking. A purchase can only be confirmed once.
- Received amounts changed through PDC payments update the related CRM purchase and reporting balance.
- Reports use Asia/Kolkata dates. Assigned leads use lead creation dates; attempts use call dates; confirmed buyers use purchase-confirmation dates. Distinct connected leads are separate from attempt counts. Conversion rates compare purchases with the relevant lead/call cohort within the selected period; current pending follow-ups and collection balances are labeled separately.
- Client writes check record revisions to avoid silently overwriting another admin's work. Lead forms check the last update timestamp. Refresh after a conflict.
- Legacy Google Sheet sync remains an explicit admin workflow. It is not the CRM database.

### Local development and verification

Install dependencies with `npm ci` under Node.js 24 or newer. Set `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and optionally `PORT` / `DATA_DIR`, then run `HOST=127.0.0.1 npm start` for a loopback-only server. Do not commit passwords or the data directory.

Run `npm test` for the lead/call/purchase flow, duplicate prevention, account restrictions, payment reporting, session revocation, origin protection, optimistic client updates, and IST/distinct-person report calculations.

### Adding salespeople and reviewing performance

Admins can click **+ Add salesperson** directly in CRM or Sales Reports, or use **Team → Add team member**. Enter a name, unique email and initial password. Each salesperson uses that email and password on the same dashboard login page; their assigned leads and personal reports are available after login. Admins can reset passwords or disable accounts in Team.

Assign leads in CRM, then use **Log call** to record each attempt and outcome. Sales Reports compares each salesperson's connected calls, unanswered calls, switched-off numbers, invalid numbers, connection rate, distinct connected leads, confirmed buyers and collections. Date and salesperson filters apply to the report and CSV export. Disabled salespeople remain available in report filters for historical analysis. Calls must be logged manually.


## Multi-service operations update

See [the workflow guide](docs/WORKFLOW-GUIDE.md) and [QA coverage report](docs/QA-REPORT.md).

- **Services:** create/edit/archive offerings, set default price and duration, and name a delivery leader. Choose PDC counselling only for services requiring a nutritionist and monthly meeting schedule; choose General service for other offerings.
- **CRM intake:** manually enter any source/campaign or import CSV (up to 500 rows / 1 MB per upload). The same phone can have different service opportunities. A duplicate within the same service rejects the import without partial writes.
- **Lead work:** assignment, calls, outcomes, stage, optional duration, discussion, reasons, follow-ups and activity notes. Historical calls retain their service/source attribution after lead edits.
- **Approvals:** review all pending purchases, confirm once, or cancel an incorrect pending purchase with a reason. Reassigning a pending purchase requires cancelling it first.
- **Collections:** PDC installments stay in the existing client payment workflow. General-service installments are entered from the confirmed lead detail and cannot exceed the balance. Retried payment requests with the same request ID are not applied twice.
- **Reports:** salesperson, service, source, lead effort and full call-log tables with date/service/source/salesperson filters and CSV export. Unique confirmed people are distinct from the count of service purchases. Activity-only work appears in Lead effort even when no call occurred in the period.
- **Team:** individual salesperson and nutritionist accounts, password reset, disable/enable. Salespeople see only assigned lead details and personal analytics; their historical totals remain after reassignment.

Existing SQLite records migrate on startup. Legacy service names are retained; legacy services use PDC behavior to preserve existing purchase/client links. The migration is idempotent. Back up the existing database volume before deploying. The existing Dockerfile and single persistent volume remain valid. No production deployment is performed by the tests.

### Browser regression checks

```sh
npm ci
npx playwright install chromium
npm run test:browser
```

For installed Google Chrome on macOS, use `PDC_BROWSER_CHANNEL=chrome npm run test:browser`. Tests create a temporary database and synthetic accounts, launch the app on a free local port, exercise three browser workflows, and remove the temporary database. Screenshots and test exports are saved in `qa/artifacts/` (ignored by Git). `npm test` runs the API/domain/migration suites without browser dependencies. CI runs both suites.

Incoming leads are supported through manual entry and CSV. Live Instagram/WhatsApp/ad-platform ingestion requires connecting those accounts separately. Calling is manually logged in the browser; the existing CallFlow connector can sync device events. Audio recording/transcription is not part of this dashboard.

## Sales operations

See [Operations guide](docs/OPERATIONS-GUIDE.md) for Excel import, automatic assignment, team leaders, targets, follow-up escalation, delivery, renewals, commission and connection setup. Runtime dependencies now install with `npm ci --omit=dev`; Docker installs these from the lockfile. External messaging and AI remain disconnected until configured.

### CFL LP reader

In the CFL PostgreSQL database that stores leads and CallFlow records in public.app_state, apply [docs/cfl-lp.sql](docs/cfl-lp.sql) as the table owner. Provision a dedicated login with CONNECT on the database, USAGE on public and SELECT on public.pdc_lp_feed only. Verify that the login cannot read app_state. Store its private network connection string in the PDC server secret CFL_LP_DATABASE_URL. Never use the CFL application owner login. Redeploy PDC after configuring the secret.

Admins can open CFL · LP only in CRM or Sales reports. Each open or Refresh reads one current snapshot. No CFL data is written to PDC tables. The view excludes multi-tag leads, ambiguous IDs and unmatched calls. The exclusive LP workshop scope is evaluated at read time, so removing LP also removes the associated call history from the view. The call count covers retained CallFlow and imported call records, not notes or payment data. Compare the same IST range against CFL before relying on live totals.

## Zoho Books

PDC installments can create Zoho Books invoice or estimate drafts. See the [Zoho Books setup guide](docs/ZOHO-BOOKS-SETUP.md).
