# Game Tracker

Follow the global model orchestration workflow (Opus plans and reviews, Sonnet implements, Haiku explores and verifies). The notes below are specific to this project.

## What this is
A self-hosted web app for tracking my games. It replaces a Google Sheets tracker with these sections: backlog, now playing, and completed. It runs as a Docker container on my home server.

## Deployment (don't change without asking)
- Deployed with docker compose on my local server, with the stack under `/mnt/data/stacks/game-tracker/`.
- Compose conventions: set `container_name`, `restart: unless-stopped`, attach to the **external** Docker network `proxy`, and use a named volume with a bind mount under `/mnt/data/stacks/game-tracker/...`.
- Database: connect to the **existing** Postgres container named `postgres` over the `proxy` network. Don't add a new Postgres service.
- The app uses its own role and database, both named `game_tracker`. Never touch other databases or roles on that server.
- Take database credentials from environment variables or a `.env` file. Never hardcode them, and never commit `.env`.

## Working rules
- Schema changes go through migrations. Never edit the live database by hand, and never drop tables or data without asking me.
- Keep the image small and the app light, since it runs on a home server.
- Main statuses are backlog, now playing and completed. Preserve the data shape from my original sheet; if you need to change it, propose the change first.
- If importing from my sheet, treat the import as repeatable and idempotent, and don't create duplicates.
- Before finishing any item, make sure the app still builds and starts with `docker compose up -d`, and report the result.

## Task routing for this repo
- [haiku]: find where things live, read compose/migration files, check container logs, run lint/tests/build.
- [sonnet]: features, UI changes, API endpoints, migrations, compose and Dockerfile edits, tests.
- [opus]: schema design, deployment and data-safety decisions, final diff review.

## Per-item checklist
1. Plan (tagged by model) → 2. Explore → 3. Implement → 4. Build and test → 5. Review the diff → 6. Short report, including anything I need to run on the server.
