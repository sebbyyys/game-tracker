import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import type { OpenAPIHono } from "@hono/zod-openapi";
import type { AppEnv } from "../http/context.ts";
import { apiError } from "../http/errors.ts";
import { LOOKUP_TAG_DESCRIPTION } from "./lookup.ts";

const DESCRIPTION = `The JSON API behind the Game Tracker web app. Everything the UI can do is available here, so scripts and assistants (e.g. Hermes) can keep the tracker up to date.

## Authentication

Send the API token from the server's \`.env\` on every request:

\`\`\`
Authorization: Bearer <API_TOKEN>
\`\`\`

A read-only token (\`gtr_…\`, made in Settings) is sent the same way. It reads games, lists, notes, prices and stats with \`GET\` and \`HEAD\`, and is refused everything else (403), whatever \`AUTH_MODE\` is.

The web UI uses a session cookie (\`gt_session\`, from \`POST /api/auth/login\`) instead; cookie-authenticated writes must also send an \`x-gt-client\` header. With \`AUTH_MODE=none\` there is no sign-in, but writes still need either an \`x-gt-client\` header or the bearer token (this stops other websites from writing to the app). Changes made with the token are logged with source \`api\`.

## Durations

All durations are **whole minutes** (\`1430\` = 23h 50m). Inputs also accept strings such as \`"23h 50m"\`, \`"23h"\`, \`"50m"\`, \`"23:50"\` or \`"23.5"\` (hours). A bare number is always minutes.

Dates are \`yyyy-mm-dd\`.

## Errors

Every error has the same shape, with a plain-language message you can show to a person:

\`\`\`json
{ "error": { "code": "validation", "message": "Yearly goal must be at least 1." } }
\`\`\`

Codes: \`validation\` (400), \`unauthorized\` (401), \`forbidden\` (403), \`not_found\` (404), \`conflict\` (409), \`too_large\` (413), \`rate_limited\` (429), \`internal\` (500).

## Undo

Every change returns \`{ "result": …, "activityId": 123 }\`. \`POST /api/activity/{activityId}/undo\` reverts it. An undo is refused (409, with an explanation) when the change was already undone or when a later change touched the same data; undo the later change first. Imports and backup restores can't be undone and block undo of anything before them.

## Lookup workflow

Names waiting for HowLongToBeat times live in the lookup list: list \`GET /api/lookup?status=Pending\` → fill times with \`POST /api/lookup/{id}/fill\` → promote to the backlog with \`POST /api/lookup/{id}/promote\`. Titles already in the tracker are marked **Duplicate** instead of being added twice. See the Lookup section for details.`;

const TAGS = [
  { name: "Auth", description: "Sign in and out (web UI). API clients use the bearer token instead." },
  { name: "Tokens", description: "Read-only tokens for dashboards and scripts. Only a signed-in person can see, make or remove them." },
  { name: "Games" },
  { name: "Stats" },
  { name: "Achievements", description: "Per-game achievements and unlock progress. An achievement with rarity under 5% counts as rare." },
  { name: "Lookup", description: LOOKUP_TAG_DESCRIPTION },
  { name: "Settings", description: "Goals, pick-score weights and lists used by the calculations." },
  { name: "Activity", description: "The change log and undo." },
  { name: "Hermes", description: "Spoken-style commands for the assistant." },
  { name: "Data", description: "Backups, restore and imports from the spreadsheet." },
];

/** Scalar configuration: everything offline, no fonts/CDN, no telemetry, no hosted client or AI features. */
const SCALAR_CONFIG = {
  withDefaultFonts: false,
  hideClientButton: true,
  telemetry: false,
  showDeveloperTools: "never",
  agent: { disabled: true },
  mcp: { disabled: true },
  documentDownloadType: "json",
  persistAuth: false,
  defaultOpenFirstTag: true,
  operationTitleSource: "summary",
};

const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#39;").replace(/</g, "&lt;");

/** Paths are relative so the page works under any BASE_PATH: /…/api/docs → /…/api/openapi.json and /…/api/docs/scalar.js. */
const DOCS_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="same-origin">
<title>Game Tracker API</title>
</head>
<body>
<script id="api-reference" data-url="openapi.json" data-configuration='${escapeAttr(JSON.stringify(SCALAR_CONFIG))}'></script>
<script src="docs/scalar.js"></script>
</body>
</html>
`;

/*
 * Content-Security-Policy: no docs-specific policy. Scalar's standalone bundle runs under the app-wide policy from
 * app.ts as is: the bundle and openapi.json are same-origin, configuration is passed in data attributes (no inline
 * script), the styles it injects are covered by style-src 'unsafe-inline', it needs no eval, and default fonts are off.
 * Verified in Chromium with no CSP violations and no requests to other hosts.
 */

/**
 * Locate Scalar's standalone browser bundle: `vendor/scalar.js` next to the server bundle (the Docker image copies it
 * there), else the file inside the installed @scalar/api-reference package.
 */
export function findScalarBundle(): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [join(here, "vendor", "scalar.js")];
  try {
    const entry = createRequire(import.meta.url).resolve("@scalar/api-reference"); // …/dist/index.js
    candidates.push(join(dirname(entry), "browser", "standalone.js"));
  } catch {
    // package not installed (e.g. production image without node_modules)
  }
  return candidates.find((p) => existsSync(p)) ?? null;
}

let scalarCache: { raw: Uint8Array; gz: Uint8Array } | null | undefined;
function scalarBundle() {
  if (scalarCache === undefined) {
    const path = findScalarBundle();
    if (!path) scalarCache = null;
    else {
      const raw = new Uint8Array(readFileSync(path));
      scalarCache = { raw, gz: new Uint8Array(gzipSync(raw)) };
    }
  }
  return scalarCache;
}

export function registerDocsRoutes(app: OpenAPIHono<AppEnv>) {
  app.openAPIRegistry.registerComponent("securitySchemes", "bearerAuth", {
    type: "http",
    scheme: "bearer",
    description: "The API_TOKEN from the server's .env (full access, for scripts and assistants), or a read-only token made in Settings (gtr_…, GET and HEAD of games, lists and stats only).",
  });
  app.openAPIRegistry.registerComponent("securitySchemes", "cookieAuth", {
    type: "apiKey",
    in: "cookie",
    name: "gt_session",
    description: "Session cookie set by POST /api/auth/login (web UI). Writes also need the x-gt-client header (also in AUTH_MODE=none unless a bearer token is sent).",
  });

  app.get("/api/openapi.json", (c) => {
    const { env, version } = c.get("deps");
    const doc = app.getOpenAPI31Document({
      openapi: "3.1.0",
      info: { title: "Game Tracker API", version, description: DESCRIPTION },
      servers: [{ url: env.BASE_PATH || "/" }],
      tags: TAGS,
      security: [{ bearerAuth: [] }, { cookieAuth: [] }],
    });
    return c.json(doc);
  });

  app.get("/api/docs", (c) => {
    c.header("cache-control", "no-cache");
    return c.html(DOCS_HTML);
  });

  app.get("/api/docs/scalar.js", (c) => {
    const bundle = scalarBundle();
    if (!bundle) {
      return c.json(apiError("not_found", "The API reference viewer isn't installed on this server (missing @scalar/api-reference)."), 404);
    }
    const gzip = /\bgzip\b/.test(c.req.header("accept-encoding") ?? "");
    return new Response(gzip ? bundle.gz : bundle.raw, {
      status: 200,
      headers: {
        "content-type": "text/javascript; charset=utf-8",
        "cache-control": "public, max-age=86400",
        vary: "accept-encoding",
        ...(gzip ? { "content-encoding": "gzip" } : {}),
      },
    });
  });
}
