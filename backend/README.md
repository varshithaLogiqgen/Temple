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
} finally { Remove-Item Env:PGPASSWORD }
```

This initial API has no WhatsApp, booking or payment handlers. Do not point WAHA at it.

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

POST /v1/auth/login accepts JSON with email and password. Send the returned token
as an Authorization Bearer header. Tokens expire in eight hours. Use HTTPS before
remote use. Login limits are per process (five attempts per email per minute).

- GET /v1/auth/me returns the current account.
- POST /v1/auth/logout revokes the current session.
- GET /v1/temples/:slug/access returns the effective role and permissions.
- GET /v1/temples/:slug/team lists the first 100 members for temple or global admins.

The API enforces staff scoping in the application. The database API role can read
staff tables but cannot directly update roles. The manage_temple function checks
session permissions for writes. Booking and payment permissions are reserved
for future endpoints.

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
