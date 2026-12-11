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
6. Open IceStudy → Classes → **Live classes across devices**. A teacher creates a class and shares the invite code. Students enter the code and a display name on their own devices.

Prisma plan limits and availability can change; confirm the current Free-plan limits in Prisma Console. This app uses the PostgreSQL wire protocol through the Node.js `pg` package.

The service creates its tables automatically on first request after the database is connected. It stores classroom records, member access-token hashes, and messages in PostgreSQL. Raw access tokens stay in each browser's local storage. If a student clears site data or changes device, they need to join again with the invite code.

## Screen sharing

The teacher can select **Share my screen** and choose a screen, window, or browser tab in the browser permission dialog. Students in the class receive the WebRTC stream. Sharing is opt-in and can be stopped at any time. The included STUN configuration may not traverse every school or restrictive network; reliable connections in those environments may require a TURN relay service. No camera or microphone is requested.

## Important account/security limitation

This is a first live-classroom layer, not a replacement for real school identity management. Class membership is protected by unguessable per-device bearer tokens and the teacher role is assigned when a room is created, but the current IceStudy sign-in remains browser-local. A display name is therefore not a verified school identity. This layer does not yet provide password reset, roster imports, SSO, bans, moderation audit trails, or account recovery. Do not store sensitive student information. Anyone with an invite code can join under an available display name. An administrator can revoke a member by removing that membership row in PostgreSQL; an invite-code rotation/admin workflow is not yet included.

## Existing app preservation and Wisp

The original `public/index.html` is preserved. The live classroom UI is added by `public/classroom-live.js` through a small server-side script injection when the existing page is served. Wisp remains disabled unless `SCRAMJET_ENABLED=true`, checks same-origin WebSocket requests, blocks private/loopback destinations, and caps concurrent proxy sockets. Wisp is a transport, not the Scramjet browser engine or a malware scanner.

Scramjet packages are AGPL-3.0-only; comply with their licensing and source-distribution requirements for any distribution that includes them.
