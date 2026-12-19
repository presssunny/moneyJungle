# Test database

**Never run the tests against `finance_planner`.** Integration tests create, wipe and migrate tables.

## Local setup (once)
1. In the local MariaDB (port 3307, `bash backend/start-db.sh`) create a database `finance_planner_test` and a separate user `finance_test` with privileges on that database only. Not `root`, not the app user.
2. `cp backend/.env.test.example backend/.env.test && chmod 600 backend/.env.test`, then put the real password in it. The file is git-ignored.
3. Apply the schema: `cd backend && DOTENV_CONFIG_PATH=.env.test npx prisma migrate deploy`.

## What `npm test` enforces (`backend/src/testing/testDbGuard.ts`)
- Locally, `DATABASE_URL` comes **only** from `backend/.env.test`. If it is missing, the run stops. It never falls back to `.env`.
- `DOTENV_CONFIG_PATH` always points `dotenv/config` at `.env.test`, CI included, so the app's secrets (`.env`) are never loaded into the test process. In CI the file is absent and dotenv loads nothing; it does not fall back to `.env`.
- The URL must be `mysql:`/`mariadb:` on `127.0.0.1`/`localhost`, and the database name must end in `_test`.
- The database name and user must differ from the ones in the app's `.env`. Only the name and user are read from it, never the password.
- `root` is refused outside CI. CI means `CI=true` **and** `GITHUB_ACTIONS=true` **and** no `backend/.env` (a disposable GitHub runner). There the job's env is used and `.env.test` is not required.
- The guard runs in `vitest.config.mts` before any worker starts, and again in every worker (`testDbGuard.setup.ts`).
- Errors name the rule that was broken. They never show the URL or the password.

**CI variables set locally:** if `CI` and `GITHUB_ACTIONS` are set and `backend/.env` exists, the run stops ("זו אינה סביבת CI מבודדת"). Exporting them on a machine with the app's `.env` grants no exemption.

**Rollback:** restore the previous `backend/vitest.config.mts` (no `env`/`setupFiles`). Tests will then read `.env` again, which means the real database.
