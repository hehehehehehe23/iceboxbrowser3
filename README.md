# IceStudy + IceBoxBrowser server

This project hosts the existing single-file IceStudy/IceBoxBrowser app with a small Node.js HTTP server.
It is a static app host, **not** a Scramjet proxy and not a way to get around school/workplace network rules.

## Run locally

Requirements: Node.js 20 or newer.

```bash
npm start
```

Open http://localhost:3000. Health check: http://localhost:3000/healthz.

## Deploy to Render

1. Create a new repository and upload the contents of this folder.
2. In Render, choose **New + → Blueprint** and select that repository (it detects `render.yaml`).
3. Wait for deployment, then open the service URL.

The server listens on Render's `PORT` environment variable and binds to `0.0.0.0`.

## Notes

- The original IceStudy/IceBoxBrowser HTML is served at `/`.
- No application-level website blacklist is added by this host.
- The host does not proxy external sites; browser/network restrictions still apply.
- Do not expose private credentials or admin secrets in client-side HTML.
