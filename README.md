# IceStudy + IceBoxBrowser server

This repository hosts the existing IceStudy/IceBoxBrowser app, the guarded Wisp transport endpoint, and an opt-in live classroom service.

## Run locally

Requirements: Node.js 20 or newer and a PostgreSQL-compatible database. Prisma Postgres Free is the documented hosted option for this setup.

```bash
npm install
DATABASE_URL=postgres://... npm start
```

Open http://localhost:3000. Health check: /healthz. Classroom status: /api/classrooms/status.

## Enable live classrooms on Render with Prisma Postgres

1. Create a Prisma Postgres database using the Free plan, if available in your account.
2. In Prisma Console, open the database's **Connection Strings** and generate a pooled PostgreSQL connection string. Keep it secret; do not paste it into chat, source code, or GitHub.
3. Open the existing `icestudy-iceboxbrowser` Render Web Service → **Environment**. Add `DATABASE_URL` and paste the pooled connection string directly into the value field. Save changes and allow Render to redeploy.
4. Deploy this branch or merge its pull request into `main` if the existing Render service is configured to deploy from `main`.
5. Visit `/healthz`. It should report `classrooms.enabled: true` and `classrooms.database: "connected"`. A Render "Live" badge alone does not prove database connectivity.
6. On the first server start, Render logs a cryptographically random teacher access code. Copy it from the private Render service logs and add it as the `TEACHER_ACCESS_CODE` environment variable, then save and redeploy. This pins the code across restarts; do not share it with students. If you do not set the variable, a new code is generated on each server start.
7. Open IceStudy → Classes → **Live classes across devices**. Teachers choose the Teacher role at sign-in and enter the private code; the server verifies it. The same code unlocks the older local teacher controls and the live-class creation panel. Students only see student controls and can join live classes with an invite code; live class creation is also rejected server-side without the teacher code. The older browser-local demo features are not a substitute for authenticated school accounts and can be modified by someone with developer-tools access.

Prisma plan limits and availability can change; confirm the current Free-plan limits in Prisma Console. This app uses the PostgreSQL wire protocol through the Node.js `pg` package.

The service creates its tables automatically on first request after the database is connected. It stores classroom records, member access-token hashes, and messages in PostgreSQL. Raw access tokens stay in each browser's local storage. If a student clears site data or changes device, they need to join again with the invite code.

## Screen sharing

The teacher selects **Share my screen** once per class session and chooses a screen, window, or browser tab in the browser permission dialog. Once approved, students receive and play the stream automatically, including students who join while sharing is already active. Sharing is opt-in and can be stopped at any time. The included STUN configuration may not traverse every school or restrictive network; reliable connections in those environments may require a TURN relay service. No camera or microphone is requested.

## Important account/security limitation

This is a first live-classroom layer, not a replacement for real school identity management. Class membership is protected by unguessable per-device bearer tokens and the teacher role is assigned when a room is created, but the current IceStudy sign-in remains browser-local. A display name is therefore not a verified school identity. This layer does not yet provide password reset, roster imports, SSO, bans, moderation audit trails, or account recovery. Do not store sensitive student information. Anyone with an invite code can join under an available display name. An administrator can revoke a member by removing that membership row in PostgreSQL; an invite-code rotation/admin workflow is not yet included.

## Existing app preservation and Wisp

The original `public/index.html` is preserved. The live classroom UI is added by `public/classroom-live.js` through a small server-side script injection when the existing page is served. Wisp remains disabled unless `SCRAMJET_ENABLED=true`, checks same-origin WebSocket requests, blocks private/loopback destinations, and caps concurrent proxy sockets. Wisp is a transport, not the Scramjet browser engine or a malware scanner.

Scramjet packages are AGPL-3.0-only; comply with their licensing and source-distribution requirements for any distribution that includes them.


## Safe-browsing and threat-feed checks

IceStudy now includes a server-side URL reputation check and a small Safe Browsing panel injected into the existing homepage. The service refreshes two public community feeds every 30 minutes:

- URLhaus hostfile (malware distribution domains): https://urlhaus.abuse.ch/
- OpenPhish community feed (phishing URLs): https://openphish.com/

The endpoint `POST /api/security/check` accepts JSON `{"url":"https://example.com"}` and returns one of three verdicts: `blocked`, `not-listed`, or `unknown`. `GET /api/security/status` reports which feeds loaded, their update times, and errors. Checks are rate-limited per client address. Unsupported schemes, credential-bearing URLs, localhost, private and loopback destinations are rejected.

**Important limitations:** a `not-listed` result means only that no match was found in the feeds currently loaded by this service. It is not a guarantee that a site is safe. Newly created threats, malicious files, deceptive page content, and threats missed by the feeds may not be detected. The page script checks links in the IceStudy document; it cannot inspect or guarantee the safety of every request, download, script, or navigation inside third-party/cross-origin frames. This is not antivirus software and must not be described as making IceStudy malware-free. Keep endpoint security and school network filtering enabled.

This change does not bundle Scramjet or enable a censorship/restriction-bypass proxy. Existing Wisp transport behavior remains unchanged and disabled unless `SCRAMJET_ENABLED=true`.
