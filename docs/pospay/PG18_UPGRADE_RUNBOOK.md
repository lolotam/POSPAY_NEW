# PostgreSQL 16 → 18 upgrade runbook (production, Dokploy server Abdelaziz)

> Status: **prepared, not executed.** Every production step below waits for an explicit "yes" from the
> owner, relayed by the PM session. This document holds no secret values. Commands are single-line and
> use no `eval`, as the server's SSH policy requires.

## Why, and what was proven locally (2026-12-09)

The owner wants PostgreSQL 18 for asynchronous I/O (`io_method`), `uuidv7()`, `RETURNING OLD/NEW` and
planner statistics kept across future `pg_upgrade` runs. There are no paying subscribers yet, so the
move is cheapest now.

A local proof on `postgres:18` (18.7) found no incompatibility in the application:

- `npm run db:migrate` applied all 146 migrations (0000-0145) on an empty 18 database.
  `db:seed-system-defaults` and `db:seed-admin` also ran on it, and Postgres logged no warning.
- `drizzle/rls_comprehensive.sql` and `drizzle/triggers.sql` load on 18 with `ON_ERROR_STOP=1`.
  Production does not apply them (owner decision 2026-12-05, `DEPLOY_DOKPLOY.md` §7.4), and this
  upgrade does not change that.
- `npm run dev` ran against 18 with the two production logins (`pospay_tenant` and `pospay_owner`).
  These paths worked: register, account login, create a company, setup wizard, item, POS shift, POS
  sale `INV-000001`, and the sales, POS, dashboard and branches pages.
- RLS was checked as `pospay_tenant` with `SET LOCAL ROLE app_user`. With no tenant context it returned
  0 rows, with the right tenant 1 row, and with another tenant 0 rows.
- The dump/restore below was rehearsed: a 16.16 database (migrated and seeded) was dumped with
  `pg_dump -Fc`, then restored into 18 with `--exit-on-error`. Tables, forced RLS, policies,
  `app_user` grants, function ACLs, triggers, indexes, sequences, default ACLs and the drizzle journal
  matched exactly. `db:migrate` on the restored database was a no-op.
- No migration uses `CREATE EXTENSION`, so there are no extension versions to match.

**One blocker found in the `postgres:18` Docker image.** From 18 the image keeps its data in
`/var/lib/postgresql/18/docker` and expects one volume at `/var/lib/postgresql`. If the volume is
mounted at the old path `/var/lib/postgresql/data`, the container **exits at start** with "upgrading the
Docker image without upgrading the underlying database". Step 3 handles this.

## Values used below

| Placeholder | Meaning | How to get it |
|---|---|---|
| `<C16>` | Running container of the current service `pospay-db` (postgres:16) | step 0 |
| `<C18>` | Running container of the new service `pospay-db18` (postgres:18) | step 3 |
| `<HOST16>` | Internal Host of `pospay-db` (today `pospayproduction-pospaydb-tl5hjb`) | Dokploy service page |
| `<HOST18>` | Internal Host of `pospay-db18` | Dokploy service page |
| `<APP>` | Running container of `pospay-app` (`pospay-prod-app-wrmu5p...`) | step 0 |

Swarm container names carry a random suffix. Look them up with `docker ps` and paste the full name.
The commands do not use `$(...)`.

## 0. Preflight (read-only, any time before the window)

```sh
docker ps --filter name=pospayproduction-pospaydb --format '{{.Names}} {{.Image}} {{.Status}}'
```
```sh
docker ps --filter name=pospay-prod-app --format '{{.Names}} {{.Image}} {{.Status}}'
```
```sh
docker exec <C16> psql -U pospay_owner -d pospay -Atc "select version(), pg_size_pretty(pg_database_size('pospay')), (select count(*) from drizzle.__drizzle_migrations)"
```
```sh
docker exec <C16> psql -U pospay_owner -d pospay -Atc "select rolname, rolsuper, rolbypassrls, rolcanlogin, left(rolpassword, 13) from pg_authid where rolname in ('pospay_owner','pospay_tenant','app_user') order by 1"
```
```sh
docker exec <C16> psql -U pospay_owner -d pospay -Atc "select count(*) from pg_db_role_setting; select extname from pg_extension order by 1"
```
```sh
docker exec <C16> psql -U pospay_owner -d pospay -Atc "select name, setting, source from pg_settings where source not in ('default','override') order by 1"
```

What to expect:

- The password prefix is `SCRAM-SHA-256` for both logins. If it shows `md5`, step 4 sets a new
  password instead of copying the verifier, because 18 deprecates MD5 passwords.
- `pg_db_role_setting` returns 0. Any row there is not in the dump and must be repeated by hand on 18.
- `pg_extension` lists only `plpgsql`.
- The `pg_settings` list holds the settings that are not built-in defaults. A stock image already shows
  about 15 rows with source `configuration file`, written by `initdb` (`max_connections` 100,
  `shared_buffers` 16384, `listen_addresses` `*`, locale and time-zone rows). Keep this output. Rows with
  source `command line`, or values different from those, come from the 16 service's settings. A dump
  does not carry them, so step 3 sets them on 18 and compares.

## 1. Agree the window

- The owner says yes, through the PM session.
- Pick a quiet hour. The app is down from step 5 to step 9, about 10-15 minutes at today's size.
- **Freeze deploys.** The owner turns off Auto Deploy on `pospay-app` before step 5 and back on after
  step 9 passes. The PM session merges no pull request in between. Any deploy in that span restarts
  the app on 16 after the dump, and whatever it writes is lost at the switch.

## 2. Backup of the 16 database to R2

1. Dokploy → `pospay-production` → `pospay-db` → Backups → the existing daily backup (prefix
   `pospay-prod/`) → **Run manual backup**.
2. Confirm the new file is listed in R2 (Dokploy backup list, or the Cloudflare R2 bucket
   `pospay-db-backups`), and that its size is not zero.

The dump from step 6 is a second copy, kept on the server.

## 3. New Dokploy service `pospay-db18` (postgres:18)

Dokploy → `pospay-production` → Create Service → Database → PostgreSQL:

- Name `pospay-db18`, Database Name `pospay`, User `pospay_owner`.
- Password: the **same** password as today's `pospay_owner`. The owner enters it in the form. Then
  `DATABASE_PRIVILEGED_URL` and `DATABASE_URL_ADMIN` change only their host.
- Docker Image `postgres:18`.
- No external port.

Also set any non-default server setting found in step 0.

Deploy. Dokploy's own data volume may not be listed under Advanced → Volumes, so judge by the result:

- The container runs: go on to the checks below.
- The container exits, and its log says it looks like "upgrading the Docker image without upgrading
  the underlying database": the volume sits at the 16 path `/var/lib/postgresql/data`. Add the
  environment variable `PGDATA=/var/lib/postgresql/data` to the service and deploy again. The volume
  is still empty at this point, so nothing is lost. This keeps the data on the volume and survives
  restarts; it was tested locally with `postgres:18`.

Then check that the data directory is on the volume:

```sh
docker ps --filter name=pospayproduction-pospaydb18 --format '{{.Names}} {{.Image}} {{.Status}}'
```
```sh
docker exec <C18> psql -U pospay_owner -d pospay -Atc "select version(); show data_directory; show password_encryption; show io_method"
```
```sh
docker inspect <C18> --format '{{range .Mounts}}{{.Destination}} {{end}}'
```

The `data_directory` must start with one of the mount destinations. If it does not, the data would live
in the container layer and be lost at the next restart: stop here and fix the mount.

Run the `pg_settings` query from step 0 on `<C18>` and compare it with the 16 output. Rows that differ
only because of version-specific defaults are expected, for example `autovacuum_worker_slots`, which is
new in 18. Any value the 16 service set itself must match.

## 4. Roles on 18 (before the restore)

`pg_dump -Fc` carries no roles. The grants in the dump fail if the roles are missing, so create them
first:

```sh
docker exec <C18> psql -v ON_ERROR_STOP=1 -U pospay_owner -d pospay -c "CREATE ROLE app_user NOLOGIN" -c "CREATE ROLE pospay_tenant LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE INHERIT" -c "GRANT app_user TO pospay_tenant"
```

Copy the `pospay_tenant` password verifier from 16 to 18. The SCRAM verifier goes from one container to
the other through a pipe and is never printed, and nobody types the password:

```sh
docker exec <C16> psql -U pospay_owner -d pospay -Atc "select format('ALTER ROLE pospay_tenant PASSWORD %L', rolpassword) from pg_authid where rolname = 'pospay_tenant'" | docker exec -i <C18> psql -v ON_ERROR_STOP=1 -U pospay_owner -d pospay -q
```

If step 0 showed `md5` for `pospay_tenant`, skip the copy. The owner sets a new password instead, from
the `pospay-db18` Terminal tab, and later puts it in `DATABASE_URL`:
`ALTER ROLE pospay_tenant PASSWORD '<new password>';`

Check the result (expect `pospay_owner|t|t|t|SCRAM-SHA-256`, `pospay_tenant|f|f|t|SCRAM-SHA-256`,
`app_user|f|f|f|`, then `t`):

```sh
docker exec <C18> psql -U pospay_owner -d pospay -Atc "select rolname, rolsuper, rolbypassrls, rolcanlogin, left(rolpassword, 13) from pg_authid where rolname in ('pospay_owner','pospay_tenant','app_user') order by 1; select pg_has_role('pospay_tenant', 'app_user', 'member')"
```

## 5. Stop the app (downtime starts)

Dokploy → `pospay-app` → **Stop**. Writes made during the dump would otherwise be lost. Confirm that no
app connection is left on 16 (expect 0):

```sh
docker exec <C16> psql -U pospay_owner -d pospay -Atc "select count(*) from pg_stat_activity where datname = 'pospay' and usename in ('pospay_tenant','pospay_owner') and pid <> pg_backend_pid()"
```

Then run one more manual backup of `pospay-db` to R2 (as in step 2). It holds the final state of 16,
so R2 has it too, not only the server's disk.

## 6. Dump from 16, restore into 18

Both containers use their local Unix socket, which the official image trusts, so no password appears in
a command.

```sh
docker exec <C16> pg_dump -U pospay_owner -d pospay -Fc -f /tmp/pospay16.dump
```
```sh
mkdir -p /root/pg18-move && docker cp <C16>:/tmp/pospay16.dump /root/pg18-move/pospay16.dump && ls -la /root/pg18-move
```
```sh
docker cp /root/pg18-move/pospay16.dump <C18>:/tmp/pospay16.dump
```
```sh
docker exec <C18> pg_restore -U pospay_owner -d pospay --exit-on-error /tmp/pospay16.dump
```

`pg_restore` must exit with code 0. On an error, stop: the app is still stopped and 16 is untouched, so
starting the app again (Start, without changing URLs) undoes the attempt.

Refresh planner statistics; a dump/restore does not carry them:

```sh
docker exec <C18> vacuumdb -U pospay_owner -d pospay --analyze-in-stages
```

## 7. Verify 18 against 16

Upload the probe below to `/root/pg18-move/probe.sql` (with `sftp-upload`), copy it into both
containers, run it on both, and compare:

```sql
select 'tbl', relname, relrowsecurity, relforcerowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r','p') order by 2;
select 'pol', tablename, policyname, cmd, roles::text, qual, with_check from pg_policies where schemaname = 'public' order by 2, 3;
select 'grant', grantee, table_name, privilege_type from information_schema.role_table_grants where grantee in ('app_user','pospay_tenant','PUBLIC') and table_schema = 'public' order by 2, 3, 4;
select 'fn', p.proname, pg_get_function_identity_arguments(p.oid), coalesce(p.proacl::text, '<default>'), p.prosecdef, coalesce(array_to_string(p.proconfig, ','), '') from pg_proc p where pronamespace = 'public'::regnamespace order by 2, 3;
select 'trg', tgrelid::regclass::text, tgname, tgenabled from pg_trigger where not tgisinternal order by 2, 3;
select 'idx', indexrelid::regclass::text from pg_index i join pg_class c on c.oid = i.indrelid where c.relnamespace = 'public'::regnamespace order by 2;
select 'seq', sequencename, last_value from pg_sequences where schemaname = 'public' order by 2;
select 'defacl', defaclrole::regrole::text, defaclobjtype, defaclacl::text from pg_default_acl order by 2, 3;
select 'schema_acl', nspname, nspacl::text from pg_namespace where nspname in ('public','drizzle') order by 2;
select 'mig', count(*), max(created_at) from drizzle.__drizzle_migrations;
select 'rows', table_name, (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 2;
```

```sh
docker cp /root/pg18-move/probe.sql <C16>:/tmp/probe.sql && docker cp /root/pg18-move/probe.sql <C18>:/tmp/probe.sql
```
```sh
docker exec <C16> psql -U pospay_owner -d pospay -AtF'|' -f /tmp/probe.sql > /root/pg18-move/p16.txt
```
```sh
docker exec <C18> psql -U pospay_owner -d pospay -AtF'|' -f /tmp/probe.sql > /root/pg18-move/p18.txt
```
```sh
diff /root/pg18-move/p16.txt /root/pg18-move/p18.txt && echo IDENTICAL
```

Expect `IDENTICAL`. The probe returns only schema facts and row counts, no row data.

## 8. Switch the app to 18 (owner)

In Dokploy → `pospay-app` → Environment, the owner changes the host from `<HOST16>` to `<HOST18>` in
**all three** URLs:

| Variable | Login |
|---|---|
| `DATABASE_URL` | `pospay_tenant` |
| `DATABASE_PRIVILEGED_URL` | `pospay_owner` |
| `DATABASE_URL_ADMIN` | `pospay_owner` (used by `db:migrate` at start) |

`DATABASE_URL_ADMIN` is easy to miss. If it stays on 16, every start runs `db:migrate` against the old
database, and future migrations land there instead of on 18.

Keep a copy of the three old values, for the rollback.

## 9. Start and check (downtime ends)

Dokploy → `pospay-app` → Save, then **Start**, because the app was stopped in step 5. If Start does not
pick up the new environment, use **Deploy**. At start the app runs `db:migrate` (expect no new
migration), then `server.ts` checks both logins and refuses to start if either is wrong.

After every check below passes, the owner turns Auto Deploy back on.

Checks, in order:

1. Dokploy app logs: `migrations applied successfully` and `> Ready on`, with no database error.
2. Both logins are on 18 and none is left on 16:
   ```sh
   docker exec <C18> psql -U pospay_owner -d pospay -Atc "select usename, count(*) from pg_stat_activity where datname = 'pospay' group by 1 order by 1"
   ```
   ```sh
   docker exec <C16> psql -U pospay_owner -d pospay -Atc "select usename, count(*) from pg_stat_activity where datname = 'pospay' and pid <> pg_backend_pid() group by 1 order by 1"
   ```
   18 lists `pospay_owner` and `pospay_tenant`; 16 lists nothing.
3. The journal did not move: `select count(*) from drizzle.__drizzle_migrations` on 18 equals the
   preflight number.
4. In the browser (owner): log in at `app.pospay.systems`, open a company, open the dashboard and
   **Settings → Branches**, and make one sale in the POS of a test company.
5. `https://app.pospay.systems/api/health` answers 200.

## 10. Backups on the new service

- Dokploy → `pospay-db18` → Backups → create: database `pospay`, the same R2 destination, schedule
  `0 3 * * *`, prefix `pospay-prod-pg18/`, keep 14. Run it once by hand and confirm the file in R2.
- On `pospay-db` (16), turn off the daily backup. It would keep backing up data that no longer
  changes. The manual backup from step 2 and `/root/pg18-move/pospay16.dump` stay.

## 11. Rollback

Possible while `pospay-db` (16) is kept, at least 7 days after the switch:

1. Dokploy → `pospay-app` → Environment: put back the three old URLs (host `<HOST16>`), then Reload.
2. Run the check from step 9.2 the other way round: the logins are on 16, none on 18.

**Data written on 18 after the switch is not on 16.** A rollback loses it, unless it is copied back by
hand. Do not dump from 18 and restore into 16: a dump made by 18 is not guaranteed to load into 16. So
decide on a rollback early, in the first hours, while 18 has little new data.

## 12. Clean-up (after the owner's yes, not before day 7)

- Stop, then delete, the `pospay-db` (16) service and its volume.
- Delete `/root/pg18-move/` on the server, and `/tmp/pospay16.dump` and `/tmp/probe.sql` inside the
  18 container.
- Update `DEPLOY_DOKPLOY.md` §4: the image is `postgres:18`, the service is `pospay-db18`, and add the
  volume note from step 3 of this runbook.

## Not verified

- Dokploy v0.31.4's data mount path for a new `postgres:18` service. Step 3 checks it on the day.
- Production's password verifier type and `pg_db_role_setting`. Step 0 reads them.
- Duration of dump and restore at production size. The rehearsal used a seeded database with a few rows.
- Step 4's verifier pipe was rehearsed locally, 16 container to 18 container, and the copied login
  passed SCRAM over TCP. It has not run through the server's SSH tool, which may treat the pipe
  differently.
