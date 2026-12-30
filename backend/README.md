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
} finally { Remove-Item Env:PGPASSWORD }
```

This initial API has no WhatsApp, booking or payment handlers. Do not point WAHA at it.
