# DevaDarshan local backend

Run from D:\Temple\backend with Node 24 and PostgreSQL 18 tools on PATH.

The database has already been initialized. Keep .local (including PostgreSQL data and the owner password) and .env private. Both are excluded from Git. Never publish the backend directory. Back up the database before moving the project.

After Windows restarts, run `node db.cjs start` once. Stop only this cluster with `node db.cjs stop`. It listens on 127.0.0.1 port 55438. No Windows service is installed.

Run `npm.cmd ci` on a clean checkout, then `npm.cmd run build`, `npm.cmd test` and `npm.cmd start`. Stop the API using Ctrl+C.

Local endpoints on http://127.0.0.1:3105

- GET /health/live
- GET /health/ready checks the database
- GET /v1/temples/sri-venkateshwara returns the public temple name and slug

Only for a new installation in an empty environment, run the following PowerShell commands before testing. SQL is authoritative for grants and row security. Avoid Prisma db push.

```powershell
node db.cjs init
if ($LASTEXITCODE -ne 0) { throw 'Initialization failed' }
$env:PGPASSWORD = Get-Content .local/admin
try {
  psql -X -w -h 127.0.0.1 -p 55438 -U temple_owner -d devadarshan -v ON_ERROR_STOP=1 -f 001.sql
  if ($LASTEXITCODE -ne 0) { throw 'Directory migration failed' }
  psql -X -w -h 127.0.0.1 -p 55438 -U temple_owner -d devadarshan -v ON_ERROR_STOP=1 -f 002.sql
  if ($LASTEXITCODE -ne 0) { throw 'Staff migration failed' }
  psql -X -w -h 127.0.0.1 -p 55438 -U temple_owner -d devadarshan -v ON_ERROR_STOP=1 -f 003.sql
  if ($LASTEXITCODE -ne 0) { throw 'Temple migration failed' }
  psql -X -w -h 127.0.0.1 -p 55438 -U temple_owner -d devadarshan -v ON_ERROR_STOP=1 -f 004.sql
  if ($LASTEXITCODE -ne 0) { throw 'Pooja migration failed' }
  psql -X -w -h 127.0.0.1 -p 55438 -U temple_owner -d devadarshan -v ON_ERROR_STOP=1 -f 005.sql
  if ($LASTEXITCODE -ne 0) { throw 'Poojari migration failed' }
  psql -X -w -h 127.0.0.1 -p 55438 -U temple_owner -d devadarshan -v ON_ERROR_STOP=1 -f 006.sql
  if ($LASTEXITCODE -ne 0) { throw 'Booking migration failed' }
  psql -X -w -h 127.0.0.1 -p 55438 -U temple_owner -d devadarshan -v ON_ERROR_STOP=1 -f 007.sql
  if ($LASTEXITCODE -ne 0) { throw 'Payment migration failed' }
  psql -X -w -h 127.0.0.1 -p 55438 -U temple_owner -d devadarshan -v ON_ERROR_STOP=1 -f 008.sql
  if ($LASTEXITCODE -ne 0) { throw 'Chat migration failed' }
  psql -X -w -h 127.0.0.1 -p 55438 -U temple_owner -d devadarshan -v ON_ERROR_STOP=1 -f 009.sql
  if ($LASTEXITCODE -ne 0) { throw 'Staff link migration failed' }
  psql -X -w -h 127.0.0.1 -p 55438 -U temple_owner -d devadarshan -v ON_ERROR_STOP=1 -f 010.sql
  if ($LASTEXITCODE -ne 0) { throw 'WhatsApp temple setup migration failed' }
} finally { Remove-Item Env:PGPASSWORD }
```

WhatsApp runs as a separate opt-in process. Payment verification remains pending.

## Staff access

Apply only missing SQL files once in numeric order as the local owner.
Run tests only on this development instance. They create temporary published temples
and staff, then remove them. Keep owner credentials separate from a deployed API.

After building, use a private terminal to provision a new account. Replace the
example email. Save the generated password in a password manager.

```powershell
node staff.cjs admin@example.org TEMPLE_ADMIN sri-venkateshwara
```

Other temple roles are STAFF, ACCOUNTANT and POOJARI. SUPER_ADMIN omits the slug
and grants access across published temples. Existing accounts cannot be overwritten.
Super admins can assign temple administrators. Other roles and account disabling are maintained by the database owner.
To revoke access permanently disable the account and delete its sessions together.

## First temple-admin WhatsApp link

After applying 009.sql, issue a single-use code from the backend folder:

```powershell
node staff.cjs ADMIN_EMAIL link sri-venkateshwara
```

The code expires after ten minutes. The administrator sends `LINK 12345678`
from their own WhatsApp account to the temple number. The code is consumed once
and the chat identity is stored without storing the code or password. Issue a new
code if it expires. Once linked, send `TEMPLE` from that WhatsApp to manage the
temple name, enabled languages, address, timings, holidays, and contact phone.
Edits are checked against the linked administrator and saved with a revision check.

POST /v1/auth/login accepts JSON with email and password. Send the returned token
as an Authorization Bearer header. Tokens expire in eight hours. Use HTTPS before
remote use. Login limits are per process (five attempts per email per minute).

- GET /v1/auth/me returns the current account.
- POST /v1/auth/logout revokes the current session.
- GET /v1/temples/:slug/access returns the effective role and permissions.
- GET /v1/temples/:slug/team lists the first 100 members for temple or global admins.

The API enforces staff scoping in the application. The database API role can read
staff tables but cannot directly update roles. The manage_temple function checks
session permissions for writes. Direct access to the bookings table is denied to temple_api.

## Temple management

All routes below use /v1/temples as the prefix. Writes require bearer authentication.

- POST the collection with `{"slug":"example","name":"Example Temple"}` as a super admin. This immediately publishes the name and slug. Duplicate slugs return 409.
- GET /:slug/profile returns public information and its revision. Add ?lang=te, hi or en for localized text with English fallback. Add &date=2030-01-07 for that local day's schedule in Asia/Kolkata. An unconfigured schedule reports unknown.
- PUT /:slug/profile replaces the complete public profile as a temple admin or super admin. Send only revision and profile from the full GET. On 409 reload and reconcile changes. Never include private contact details.
- PUT /:slug/admin with `{"email":"staff@example.org","assigned":true}` grants a registered account temple admin access. Only super admins can do this. Set assigned to false to restore the prior role or remove the membership.

Example profile update with fictional hours. Monday is 1 and Sunday is 7.
Use ascending, non-overlapping same-day intervals for each weekday. Omitted
days are closed once hours are set. Holidays override all hours on that date.

```json
{
  "revision": 1,
  "profile": {
    "en": {"name":"Example Temple","address":"Example Street"},
    "te": {"name":"ఆలయం"},
    "hi": {"name":"मंदिर"},
    "hours": [{"day":1,"open":"06:00","close":"11:00"}],
    "holidays": [{"date":"2030-01-14","en":"Maintenance"}]
  }
}
```

## Pooja catalogue

Use the prefix `/v1/temples/:slug`. Only the temple's administrators and super
admins can create, edit or view inactive entries through the API.

- POST /poojas creates a code unique to this temple. Example data below is fictional.
- GET /admin/poojas returns editable entries including inactive ones.
- PUT /poojas/:code replaces an entry. Send revision, active and details from
  the admin list, leaving code in the path. A 409 means reload before retrying.
  Set active to false to retire an entry without deleting its record.
- GET /poojas and GET /poojas/:code return active entries. Both support
  ?lang=te, hi or en and optional date in YYYY-MM-DD. Missing fields fall
  back to English. Both admin and public lists use pages of 25. If next
  is non-null, pass its value as the after query parameter.

```json
{
  "code": "archana",
  "active": false,
  "details": {
    "en": {"name":"Archana","description":"Example service","materials":["Flowers"]},
    "te": {"name":"అర్చన","materials":["పూలు"]},
    "hi": {"name":"अर्चना","materials":["फूल"]},
    "pricePaise": 5000,
    "dailyLimit": 20,
    "durationMinutes": 30,
    "schedule": [{"day":1,"start":"06:00"},{"day":1,"start":"17:00"}],
    "festivals": [{"date":"2030-01-07","pricePaise":7500}]
  }
}
```

Use integer INR paise (5000 means ₹50). Enter non-overlapping starts in
ascending order per weekday, Monday 1 to Sunday 7. Use empty arrays for no
materials or no festival overrides. A festival price applies only to the exact
local date and never opens a closed temple. Without a date, the public API
returns the recurring schedule. With a date, it returns the effective price
and starts fitting fully inside temple hours in Asia/Kolkata. Missing hours
return unknown. These are schedule queries, including historical dates.
Use bookings/availability to check remaining capacity before reserving a place.

## Poojari profiles and home visits

Use the prefix `/v1/temples/:slug`. First provision a POOJARI staff account
for that temple with staff.cjs. A temple admin or super admin can then POST
to /poojaris. Each account has one profile per temple. Use a public code
and publish only details approved for public display. Example with fictional data:

```json
{
  "code": "example-priest",
  "email": "priest@example.org",
  "active": false,
  "profile": {
    "name": "Example Priest",
    "qualifications": ["Vedic studies"],
    "languages": ["te", "hi", "en"],
    "areas": ["hyderabad-central"],
    "payments": ["online", "offline"],
    "services": [
      {"code":"homam","name":"Homam","pricePaise":150000,"durationMinutes":90}
    ]
  },
  "calendar": {
    "hours": [{"day":1,"start":"07:00","end":"12:00"}],
    "leave": [{"from":"2030-01-14","to":"2030-01-16"}]
  }
}
```

- GET /admin/poojaris returns editable profiles and private calendars to
  administrators. Poojaris can see only their own record.
- PUT /poojaris/:code accepts revision, active and the full profile from
  an administrator. Set active to false to hide a profile.
- PUT /poojaris/:code/calendar accepts revision and the complete calendar
  from the profile owner or an administrator. Both writes use the same
  revision counter. On 409 reload before retrying.
- GET /poojaris and GET /poojaris/:code show active profiles of enabled
  poojari accounts. Filters include language, payment, area and service.
  Example query: `?language=te&area=hyderabad-central&service=homam&payment=offline&date=2030-01-07`.
  Both directory and admin lists use 25 rows per page. Pass next as after.

Home visits use an independent weekly calendar in Asia/Kolkata, Monday 1
through Sunday 7. Use sorted non-overlapping hours and inclusive leave ranges.
A date query includes working windows long enough for each service. Empty
windows indicate no scheduled availability. These windows exclude leave,
but only bookings/availability accounts for existing bookings and travel. Prices are integer INR paise.
Payment methods describe preferences only. The directory does not verify
qualifications, reserve time or collect payment.

## Booking engine

Use the prefix `/v1/temples/:slug/bookings`. Dates and starts are local to
Asia/Kolkata. Amounts are integer INR paise from the server catalogue.

POST /availability is public. For a pooja, submit an object like
`{"kind":"pooja","code":"archana","date":"2030-01-07","start":"06:00","payment":"online"}`.
For a home visit use the example details below without name, phone or address.
The response includes the quoted price, start and end instants and remaining
capacity. A 409 means unavailable. The quote takes no reservation.

Staff and admins POST to the collection with a new UUID per booking attempt.
Reuse that requestId and exactly the same details on retries. Example:

```json
{
  "requestId": "cc079827-f0bb-4ef4-87e1-32c02c6b94d0",
  "details": {
    "kind": "poojari", "code": "example-priest", "service": "homam",
    "date": "2030-01-07", "start": "07:00", "payment": "offline",
    "name": "Example devotee", "phone": "+919876543210",
    "area": "hyderabad-central", "address": "Example Street"
  }
}
```

For a temple pooja add name and phone to the pooja quote fields inside details.
Each reservation counts as one place against that pooja's daily limit across
all starts. Multiple places at a start are allowed until the daily limit is reached.
The reservation command serializes competing writes by pooja and date or
poojari account and checks prices and availability again inside the transaction.
Home visits require 30 minutes between visits, including across midnight.

- GET the collection with optional date and after (use next from the previous
  page). GET /:id includes history. Staff and admins see their temple's
  reservations. A poojari sees only visits assigned to their account.
- POST /:id/accept or /:id/reject as the assigned poojari. Requests hold the
  slot for up to 24 hours. Acceptance checks availability and terms again.
- Staff can POST /:id/cancel before the start or /:id/complete after a
  confirmed service ends. Send `{"revision":1}` with the current revision
  for each action. Conflicting updates return 409.
- POST /:id/reschedule as staff with revision, date and start. The new time
  uses current pricing. Home visits require acceptance again. Failure leaves
  the original reservation intact.

Offline visits confirm on acceptance. Free services require no payment.
Nonzero online charges enter payment_pending for 15 minutes, capped at the
service start. Only the local simulator can confirm online payments so far. Expiry is
calculated by PostgreSQL on reads and capacity checks without a background job.
Use the booking API for effective status. Contact details and addresses are
stored in PostgreSQL. Use fictitious data until deployment security, retention
and payment handling are configured.

## Local payment simulator

Use only an isolated test database. The API requires both NODE_ENV=development
or test and MOCK_PAYMENTS=true. Keep the simulator off on live systems and
exclude its payment_command function from production database permissions.
No money moves. Use fictitious records only.

Temple admins, super admins and accountants can POST to
/v1/temples/:slug/bookings/:id/payments/mock with the current booking revision.

```json
{"eventId":"3ab55073-7ee0-4b9e-809d-260061712c66","revision":1,"outcome":"mock_paid"}
```

Use the same event ID and body on retries. Each new event advances the booking
revision. The server takes the amount from the booking. mock_failed preserves the
original expiry. offline_paid records a simulated collection after acceptance.
refunded returns the full amount and cancels a confirmed future booking.
Paid bookings cannot be directly cancelled or moved. GET the same path without
/mock for receipt history. The event ID identifies the receipt.

## WhatsApp connector

The main API never starts the connector. Run `npm.cmd test` to exercise signed
webhooks and reservations using a loopback WAHA simulator. No WAHA credentials
are needed for tests. The existing Docker session is never managed by this code.

For a dedicated local WAHA session set WAHA_TRANSPORT=websocket. The connector
subscribes to message events on /ws and reconnects after disconnections.
This mode needs no webhook changes or inbound port forwarding. Keep WAHA on
loopback and avoid logging socket URLs because they contain the API key.
The separate local instance uses port 3002, session default and its own
Docker volume. Keep the original notification instance separate.

Start the API first. With connector settings in the ignored .local/bridge.env,
run `node --env-file=.env --env-file=.local/bridge.env whatsapp/server.cjs`
from backend. Keep the connector and database credentials out of Git.
Set WAHA_ENABLED
to true, WAHA_SESSION to the exact existing session name, WAHA_TEMPLE to
sri-venkateshwara, WAHA_URL to the local WAHA base URL, WAHA_API_KEY to its API key
and WAHA_SECRET to a separate random webhook HMAC key of at least 32 characters.
Optional BOT_EMAIL and BOT_PASSWORD must belong to a dedicated STAFF account
for this temple. Without credentials the connector cannot create bookings.
Only offline home visit requests are enabled for real sessions. Online holds
are tested only with the injected test backend. No money is collected.

For webhook mode only, omit WAHA_TRANSPORT. The connector listens on
127.0.0.1:3106/waha. Before connecting Docker, verify reachability from the
container or use a private reverse proxy restricted to WAHA. Never expose
the database or WAHA API. Configure only message events with SHA-512 HMAC
after reviewing the existing session configuration. Do not replace any
existing webhooks. The connector only calls POST /api/sendText on WAHA.

Hi, Hai, Hello, Namaste, Govinda or Temple starts a chat. On a shared number
these greetings can come from either application's customers. Quoted replies,
outgoing messages, groups and unrelated messages outside a chat are ignored.
### Reply controls

From backend run `npm run replies` to see the current setting. Changes take
effect for new messages without a restart.

- `npm run replies -- auto` uses catalogue lookups plus optional local Ollama
  semantic matching for unclear questions (nomic-embed-text:v1.5 at 127.0.0.1:11434).
  Only the topic is selected by the model. The API supplies prices and hours.
  When the model is unavailable, the normal menu and office fallback still work.
- `npm run replies -- menu` keeps rule-based answers and disables model calls.
- `npm run replies -- manual` silences automated replies across the temple session.

In a direct chat, staff can send **#manual** from the linked temple WhatsApp
account to stop automatic replies for that chat for 24 hours. Send **#auto**
to clear that pause early. These are visible messages in the conversation.
The connector subscribes to message.any for these two outbound commands.
Incoming customer messages cannot set or release an operator pause.
Subscription changes require a listener restart, not a WAHA restart.

Use M for the main menu, B for the previous step, L to change language or 0
to exit. Choose a listing by name or number. Type HELP for the office details
or STAFF to pause automatic replies and leave a message in WhatsApp. The pause
ends with Hi, Menu or session expiry. Staff must monitor the chat themselves.
Exiting does not cancel an
existing booking. Chat state can include names, phone numbers and addresses.
It expires after 15 minutes. Hashed event IDs expire after 24 hours. Cleanup
runs once per minute while the connector is running. Delivery is attempted
once to avoid duplicate replies on ambiguous timeouts. A failed delivery may
require staff to check booking history before a devotee tries again.
