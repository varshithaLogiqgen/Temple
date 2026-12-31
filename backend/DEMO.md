# DevaDarshan demo runbook

This demo uses the local PostgreSQL database, WAHA session and mock payment records. It does not transfer money. The public WhatsApp number and API keys should remain private.

## Start the demo

1. Start Docker Desktop and WAHA from the root folder with `docker compose --project-directory waha -f waha/compose.yaml up -d`.
2. Start PostgreSQL from `backend` with `node db.cjs start`.
3. Start the API in a second terminal with `npm.cmd start`.
4. Start the WhatsApp listener in a third terminal with `node --env-file=.env --env-file=.local/bridge.env whatsapp/server.cjs`.
5. Start Ollama if natural-language replies are enabled. Keep the local model available at `127.0.0.1:11434`.
6. Check the WAHA `temple` session is WORKING. Pair it if WAHA requests a QR scan.

The sample catalogue and staff profiles are demonstration values. Replace or clear them before showing operational details as authoritative. Use test numbers and fabricated devotee details only.

## Demo checks

- Send Hi, choose each language and visit each menu.
- Ask about timings, a known pooja price, a poojari service and an unknown topic.
- Send an invalid option. Confirm the bot explains the valid choices.
- Send STAFF to pause replies. From the linked temple number send #manual and #auto to test staff override.
- Exercise online-payment success, failure, duplicate notification and refund in the isolated payment integration test. The current live WhatsApp flow does not charge a card.
- Review booking and payment receipts with authorized staff accounts.

## Before real payments

Create a Razorpay merchant account and obtain separate test credentials. Configure a test checkout with server-created orders, verify checkout signatures on the backend, and verify webhook signatures against the unmodified raw request body. Reconcile payment state idempotently before confirming a booking. Test failures, retries, late notifications, cancellations and refunds in Razorpay test mode. Keep live credentials disabled until the merchant account and production callback URL are ready.

## Before production deployment

Use an always-on Linux host with HTTPS, private environment variables, a managed PostgreSQL database with encrypted backups, an explicit database migration step, monitoring, log redaction and a tested recovery procedure. Restrict WAHA and the database to private networks. Run WAHA, API and listener as separate services with health checks and restart policies. Set CORS and rate limits for the deployed domain. Review privacy notices, retention and staff access before collecting real devotee information.
