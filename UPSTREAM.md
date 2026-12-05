# Upstream tracking

This fork tracks Dokploy `main`, the branch carrying the released version tags. It is level with:

```
bf3f844117a5f4ef09c658a643c5b798ca9ca117   # v0.31.8
```

## Why the history starts fresh

Upstream is dual-licensed (`LICENSE.MD`): everything outside a `/proprietary` directory is Apache
License 2.0, everything under one is the Dokploy Source Available License, which forbids
redistribution.

This fork carries only the Apache-licensed portion. Upstream's files in these three directories are
absent, and this fork's own replacement modules sit at the same paths:

```
apps/dokploy/components/proprietary/
apps/dokploy/server/api/routers/proprietary/
packages/server/src/services/proprietary/
```

Deleting them in a later commit would not be enough, because every earlier commit would still serve
them. So history begins at a single commit of the already-stripped tree. That root commit,
`f6a104216`, still carries upstream's `LICENSE_PROPRIETARY.md`, the text of the licence and no code
under it, and `32833733b` deletes the file. No other source-available file exists in this history.

## Syncing upstream changes

Add the remote once:

```sh
git remote add upstream https://github.com/Dokploy/dokploy.git
git fetch upstream main
```

**Never merge upstream into a published branch, and never rebase one onto upstream.** Git uploads
every object reachable from the branch tip, so either operation makes upstream's entire history
reachable and republishes the source-available files this fork exists to exclude. The merge result
looks clean in the working tree while the history is not.

Cherry-picking is safe from that angle, since the new commit's only parent is the current tip, but
check that the commit does not touch a proprietary path before taking it.

Sync by applying a filtered patch instead:

```sh
# BASE is the commit recorded above; NEW is the upstream commit to move to.
git fetch upstream main
git diff --binary <BASE>..upstream/main -- . ':(exclude)*/proprietary/*' ':(exclude).github/workflows/*' > /tmp/upstream.patch
git apply --3way /tmp/upstream.patch
```

`--binary` is required: the tree contains files git treats as binary, and without it the patch is
rejected as a whole, since `git apply` is atomic.

Do the sync on a scratch branch first, confirm both typechecks pass, then update the base commit
recorded at the top of this file so the next sync diffs from the right place.

## Reviewing what a sync brings

A sync is a review, not a transfer. Upstream merges pull requests from first-time contributors on
an AI reviewer's approval, sometimes over a failing test job, and tags a release the same day. A
patch that applies without a conflict says only that the text lines up, and a defect that reaches
a release reaches this fork's users through the image published from `main`.

Read the change before taking it:

```sh
git log --oneline --no-merges <BASE>..<NEW>          # every subject
git log --merges <BASE>..<NEW>                       # the pull requests behind them
git diff <BASE>..<NEW> -- <path>                     # anything a subject makes you doubt
```

What each pass is looking for:

- **Behaviour that changes for data already in the database.** A new default, a widened enum, a
  column whose absence used to mean one thing, a permission that gates what was ungated. Ask what
  an existing row does under the new code, not what a fresh install does. An empty
  `dockerContextPath` is the standing example, and reading the diff is what found it.
- **The pull request behind a suspicious commit.** `gh api repos/Dokploy/dokploy/pulls/<n>` gives
  the description and the discussion; `gh api repos/Dokploy/dokploy/commits/<sha>/check-runs` gives
  what CI said about the commit that was merged. A red `pr-check (test)`, no linked issue and no
  maintainer comment together mean nobody upstream has checked the change either.
- **New imports from a `proprietary` path**, which the replacement modules have to answer.
- **Anything reaching the network from a self-hosted panel.** Upstream builds for its cloud too.
  Analytics, billing and onboarding belong behind `settings.isCloud`; confirm each one is.

Then run the full suite, not the typechecks alone:

```sh
cd packages/server && pnpm build
cd ../../apps/dokploy && pnpm test --run
```

Root-cause every red test. "The real Docker tests are flaky on a laptop" is a guess until it is
checked, and the way to check is to run the same file on `main` before the sync: if it passes there
and fails here, the sync brought a defect, whatever the failure looks like. The suite also runs real
builds against a network, so a genuine environment failure looks like a timeout or a clone error,
and it clears on a second run of that file alone. A failure that reproduces is upstream's code.

Take a change only once you can say what it does. Anything left over goes in the divergence list
below with the reason and the condition for dropping it.

## Push hygiene

This clone keeps upstream's objects locally so patches can be generated. Fork branches and
`*-akaike.*` tags are safe to publish, because none of them reaches upstream's history. A bare `v*`
tag and every `refs/remotes/upstream/*` ref are upstream's, so `git push origin v0.31.0` publishes
upstream's history with its source-available files. Push fork refs by name, and never use `--all`,
`--mirror`, `--tags` or `--follow-tags`.

`git fetch upstream main` follows upstream's tags into this clone. Use `--no-tags` unless a sync needs
a tag. Nothing enforces these rules: Git hooks are per clone, and this repository ships none. A
pre-push hook that refuses any ref reaching `48bf9a162` would enforce them on one clone.

Before any push to a new remote, confirm no upstream source-available blob is reachable. The
directories named `proprietary` in this repository hold this fork's own replacement modules (see
below), so the check lists what is reachable and expects only those paths:

```sh
git rev-list --objects main | grep -i proprietary | awk '{print $2}' | sort -u
```

Every path it prints must be `LICENSE_PROPRIETARY.md` from the root commit, or a file this fork
wrote under one of the three replacement directories.

This check compares names only. It passes a copied upstream file at a fork path, and it reads only
`main`. Before publishing a ref, also compare its blob ids with those of upstream's refs, excluding
this fork's tags. Blob ids find exact copies only, so read any new module for overlap with upstream
through the contract it implements, never through upstream's text.

## Replacement modules

Upstream's Apache-licensed code imports its enterprise features from three directories named
`proprietary`. Those imports are part of the Apache-licensed files, so stripping the enterprise code
leaves them dangling.

This fork answers them with its own implementations placed at the same module paths:

```
apps/dokploy/components/proprietary/
apps/dokploy/server/api/routers/proprietary/
packages/server/src/services/proprietary/
```

The two server directories carry a README describing the contract they implement. The code there is
original
work for this fork and carries no source-available code or terms; the directory name is upstream's
module path, nothing more.

The point of reusing those paths is upgradability. Because the sync patch excludes
`*/proprietary/*`, upstream changes never touch these files and these files never conflict with a
patch, while every upstream file that imports them resolves without being edited. The diff against
upstream outside those directories stays close to empty, which is what makes a sync a fast-forward
rather than a merge exercise.

Upstream files edited here, and therefore the only places a sync can conflict:

- `apps/dokploy/pages/index.tsx`, `apps/dokploy/pages/register.tsx` - drop a cloud-only condition so
  the Google and GitHub sign-in buttons render on a self-hosted panel. The buttons decide for
  themselves whether to appear, based on whether the provider is configured.
- `apps/dokploy/esbuild.config.ts` - builds `setup.ts` into `dist/setup.mjs` and this fork's
  `provision-host.ts` into `dist/provision-host.mjs`, so the published image can run the app's own
  host bootstrap. `install.sh` runs `dist/provision-host.mjs`.
- `packages/server/src/lib/auth.ts` - holds the sign-in rules in "Panel sign-in" below:
  `requireLocalEmailVerified` is true on every panel, the first owner's self-hosted sign-up counts
  as verified, `github` and `google` are not trusted providers, and `@better-auth/sso` runs with
  `organizationProvisioning: { disabled: true }`.
  It also grants the registered SSO issuers' origins on `/sso` paths, from
  `lib/sso-trusted-origins.ts`. The SSO plugin will not fetch a discovery document from an origin
  missing from `trustedOrigins`, and Dokploy keeps that list on the owner's user row with no UI to
  edit it, so no external identity provider could otherwise be registered at all.
  It also rebuilds the social providers from the credentials stored in `socialAuthProvider` on the
  endpoints that resolve one, from `lib/social-auth-providers.ts`. better-auth builds its provider
  list once, out of the options the instance was created with, so credentials registered from the
  panel would otherwise take effect only after a restart.
  It also reads SSO enforcement from `isSsoEnforced`, listed with the fixes below.
- `LICENSE.MD`, and `NOTICE` - carry the full Apache-2.0 text and the statement of changes that
  Apache-2.0 section 4 requires of a public distribution. `LICENSE_PROPRIETARY.md` is absent, since
  no code it applies to is present.
- `packages/server/src/services/settings.ts`, `apps/dokploy/server/api/routers/settings.ts`,
  `apps/dokploy/server/server.ts` - take the panel's image and version from
  `services/panel-build.ts` instead of hardcoding `dokploy/dokploy` and reading `package.json`.
  Upstream's "Update Available" button runs `docker service update --image dokploy/dokploy:<v>`,
  which on a fork replaces the running panel with upstream and silently undoes it.
- `apps/dokploy/components/layouts/side.tsx` - drops the "Enterprise" badge. It rendered whenever
  the licence check reported access, which here is always, and this fork has no such tier.
- `Dockerfile` - installs dependencies from the manifests before copying the sources, so a source
  change no longer reruns `pnpm install` and its native compilation, and takes `PANEL_VERSION`
  and the repository URLs as build arguments declared after the expensive layers.
  `NEXT_PUBLIC_PANEL_REPO_URL` has to be one of them: Next.js inlines it into the client bundle
  as it compiles, so it cannot be changed on a running container.
- `apps/dokploy/drizzle/` and its `meta/_journal.json` - carry six migrations of this fork's
  own: `0212_loud_carmella_unuscione` and `0216_ensure_social_auth_provider`, for the
  `socialAuthProvider` table, then `0213_backup_user_set_null`,
  `0214_disable_enforce_sso_without_provider`, `0215_grandfather_verified_emails` and
  `0217_disable_foreign_web_server_backups`, described among the fixes below. `0217` pauses every
  web-server backup schedule the instance owner did not create, since only the owner may manage
  one; the owner turns each back on after review. Upstream numbers its migrations sequentially, so a sync brings files that
  collide with them. Two things need doing.

  Renumber this fork's migrations to sit after the last one the sync brought, in their current
  order, renaming both `<tag>.sql` and `meta/<idx>_snapshot.json`. Rebuild each snapshot as
  upstream's newest snapshot plus this fork's changes, with `prevId` set to the id of the snapshot
  before it. The numbers cannot simply coexist: `meta/0181_snapshot.json` is one filename whoever
  wrote it.

  Keep the `when` of each fork migration exactly as generated: 1787171678956, 1796493614939,
  1796496032998, 1796497827956, 1796498801901 and 1796504594928. Drizzle applies a migration only when
  `folderMillis` exceeds the single newest `created_at` in `drizzle.__drizzle_migrations`, read
  once before the loop and never during it, so the index and the array order decide nothing. A
  panel that ran `0217_disable_foreign_web_server_backups` holds 1796504594928 as its newest and
  skips every entry at or below it. From the first release that carries 0217, check that every
  migration a sync brings has a `when` above 1796504594928; raise any that does not to just above, and never
  lower a timestamp a released image already applied.

  Upstream's `0181_dashing_havok` to `0185_needy_kingpin` carry raised timestamps here,
  1787171678957 to 1787171678961, above the socialAuthProvider migration that images from
  `222720ef5` already applied. Taking upstream's journal puts their original values back; restore
  these five every sync. Without them, a panel on `v0.29.15-akaike.18` skips 0181 to 0185 and
  fails at 0188.

  `apps/dokploy/__test__/migrations/journal-timestamps.test.ts` holds a table of released images,
  each with the last migration index and the newest stamp its database holds after boot, and fails
  if the journal would make any of them skip a migration. Add each new release to that table.

  `0216` repeats `0212` idempotently for a panel converted in place from upstream v0.30.3 or
  later, whose newest migration is already above 0212. Converting from upstream v0.30.0 to v0.30.2
  fails: those panels rerun the raised 0181, whose `CREATE TYPE` exists. Upgrade such a panel to
  upstream v0.30.3 or later first. `apps/dokploy/migration.ts` exits non-zero on a failed
  migration, so such a panel does not start; check its log after a conversion.
- `packages/server/src/utils/builders/docker-file.ts` - passes the build context as `.`, after the
  `cd` into it, and quotes the Dockerfile path and build stage. Upstream's build line joins these
  unquoted, so a space stops the build and a shell metacharacter runs on the host. Drop this once
  upstream quotes the build line.
- `.github/workflows/` - upstream's release automation publishes to Dokploy's own registries and
  pushes to Dokploy's other repositories, so it is absent, and so is `upgrade-integration-test.yml`,
  which upgrades between upstream's published image tags. `format.yml` is absent too: it pushes
  autofix commits through upstream's own bot. `image.yml` publishes this fork's image to
  Docker Hub; `pull-request.yml` is upstream's, unchanged.
- `apps/dokploy/pages/_error.tsx`, `apps/dokploy/components/layouts/onboarding-layout.tsx`,
  `apps/dokploy/components/dashboard/onboarding/onboarding-shell.tsx`,
  `apps/dokploy/components/dashboard/settings/web-server/update-server.tsx`,
  `apps/dokploy/server/api/routers/notification.ts` and the nine templates in
  `packages/server/src/emails/emails/` - point their repository, releases, issues and logo links at
  this fork, from `apps/dokploy/lib/panel-repo.ts` and `services/panel-build.ts`. Upstream's links
  describe a build the operator is not running. New upstream screens arrive with the hardcoded
  Dokploy links; check for them after a sync.
- `apps/dokploy/pages/dashboard/settings/sso.tsx` - renders this fork's `GoogleAuthSettings` card,
  from `components/proprietary/auth/google-auth-settings.tsx`, above the SSO settings. Upstream has
  no Google card on this page.
- `apps/dokploy/__test__/api/update-server.test.ts` - expects the update to pull `PANEL_IMAGE`,
  this fork's image, where upstream's test expects `dokploy/dokploy`.
- `apps/dokploy/__test__/ownership/sso-sign-in.test.ts` - absent. It tests the licence check in
  upstream's source-available SSO router; this fork's router has no licence tier and shows SSO
  whenever a provider is registered.
- `apps/dokploy/server/api/utils/audit.ts` - `SENSITIVE_QUERY_PATHS` omits `sso.one`,
  `licenseKey.getEnterpriseSettings` and `auditLog.export`, which exist only in upstream's
  source-available routers. `audit-stream.test.ts` fails on any listed query the router lacks.
- `packages/server/src/index.ts`, `packages/server/src/db/schema/index.ts` - export this fork's
  `services/social-auth.ts` and `db/schema/social-auth.ts`, and the ported
  `services/certificate-conflicts.ts`, alongside upstream's. `services/panel-build.ts`,
  `lib/social-auth-providers.ts`, `lib/sso-email-domain.ts` and `lib/sso-trusted-origins.ts` are
  imported by subpath.
- `apps/dokploy/scripts/panel-version.mjs` - computes the version `image.yml` stamps on this fork's
  image, above the upstream base it builds from.
- Upstream tests adjusted to a fix below, with no assertion loosened: `backups/volume-backup-tar-exit`,
  `backups/run-backup-destination-organization`, `backups/backup-files`,
  `backups/backup-destination-organization`, `compose/registry-login`,
  `domain/domain-create-authz`, `git-provider/clone-token-header`,
  `traefik/concurrent-domains`, `traefik/server/update-server-config`,
  `traefik/standalone-traefik-recreate`, `traefik/update-traefik-router`,
  `traefik/traefik-files-server-organization` and `ownership/transfer-ownership`, all `.test.ts` under
  `apps/dokploy/__test__/`. `sensitive-action/sensitive-action` gains cases for the instance-wide
  check and keeps upstream's.
- `README.md` and `install.sh` - describe and install this fork's image rather than upstream's.
  `install.sh` also generates `BETTER_AUTH_SECRET_FILE`, because the panel otherwise signs sessions
  and encrypts columns with a constant from public source. A panel installed before this keeps that
  constant. Moving such a panel from the constant to a generated secret keeps its data readable,
  because `legacyFallbackKeys` in `lib/encryption.ts` holds the constant's key and a row is
  re-encrypted on its next write. Rows nobody writes stay under the public key until a script
  re-encrypts them. `apps/dokploy/scripts/migrate-auth-secret.ts` covers only 2FA secrets. Rotating
  from one generated secret to another has no fallback, so it needs every `encryptedText` column
  re-encrypted first.
  Upstream's installer is a separate repository; this one is the fork's own.
- `.env.production` - tracked here with `PORT` and `NODE_ENV`, because `Dockerfile` copies it into
  the image as `.env`. CI overwrites it from `.env.production.example` before the build.
- `.gitignore` and `.vscode/settings.json` - editor settings are per-developer, so the tracked file
  is gone and the path is ignored. `scratch/` and `.scratch/` are ignored too.

This fork also carries fixes for defects it found in upstream's code while reviewing a sync. Each
one is upstream's file, so a later sync brings upstream's version back the moment upstream fixes it
itself, which is the point at which the fix here should go:

- `packages/server/src/utils/dns/route53.ts` - a CNAME is replaced rather than merged into the
  existing record set. Route53 rejects a CNAME set holding more than one value, so merging made
  every repoint of an existing CNAME fail.
- `apps/dokploy/pages/api/[...trpc].ts` - the Content-Type is reduced to its media type before
  trpc-openapi compares it, which it does against the whole header. A client sending
  `application/json; charset=utf-8` otherwise arrives with an empty body and fails validation on
  every field.
- `packages/server/src/services/compose.ts` - the "fresh volumes" teardown runs with `HOME` set so
  the docker CLI can read its config, and a failure is logged instead of swallowed by `|| true`.
  Swallowing it deployed onto the old volumes and reported success, so a database the operator
  believed was reset still held its data.
- `apps/dokploy/server/api/routers/application.ts` - the nginx quickstart honours
  `remoteServersOnly`, so it cannot schedule onto a control plane the operator kept empty.
- `apps/dokploy/scripts/reset-onboarding.ts` - refuses to run under `NODE_ENV=production` and
  deletes only within organizations the named user owns. It deleted every project and server of
  every organization they merely belonged to, unprompted.
- `apps/dokploy/components/dashboard/onboarding/`, `apps/dokploy/pages/dashboard/home.tsx` - the
  wizard's lock lives in `sessionStorage` so an abandoned run dies with the tab rather than
  following the browser's next user. The cloud onboarding is loaded dynamically, because its plan
  screen imports `@stripe/stripe-js`, which requests `js.stripe.com` on every self-hosted home page.
  The server step waits for validation to succeed before provisioning a host that already exists.
- `apps/dokploy/components/dashboard/settings/servers/delete-server-modal.tsx`,
  `apps/dokploy/components/dashboard/settings/servers/server-services-list.tsx` - the delete button
  waits for the service list to arrive, rather than reading a loading or failed query as "no
  services will be affected".
- `apps/dokploy/components/dashboard/monitoring/paid/servers/network-chart.tsx` - an absent value
  formats as `0`. The guard tested `Number.isNaN`, which is false for `undefined`.
- `apps/dokploy/server/api/routers/deployment.ts` - listing a web-server backup's deployments
  requires an owner or admin, and on a self-hosted panel the instance owner, from
  `server/api/utils/web-server-backup-access.ts`. Upstream asks only for `deployment: read`. Drop
  this once upstream checks the role there.
- `apps/dokploy/server/api/routers/backup.ts`, `apps/dokploy/server/api/utils/web-server-backup-access.ts`,
  `packages/server/src/utils/backups/files.ts` - on a self-hosted panel, creating, reading, updating,
  running, removing and restoring a web-server backup, and listing or downloading its files, require
  the instance owner. Upstream accepts the owner or admin of the active organization. The dump holds
  the whole panel database, every organization's sessions and secrets included, and a restore
  replaces it, so on a panel with several organizations another organization's admin could read or
  overwrite it. Dokploy Cloud keeps upstream's checks. A schedule that another user already saved
  keeps running until someone deletes its row. Drop this once upstream limits web-server backups to
  the instance owner.
- `apps/dokploy/server/api/routers/backup.ts` - a restore skips the service check only when it is a
  database restore of type `web-server`. Upstream skips it for any `databaseType` of `web-server`, so
  an owner's or admin's compose restore then reads `databaseId` as a compose service of any
  organization. Drop this once upstream checks the pair.
- `apps/dokploy/server/api/routers/proprietary/sso.ts` - clears the Enforce SSO flag when the last
  provider goes or the first one arrives, because registering tests no login.
- `packages/server/src/lib/auth.ts`, `apps/dokploy/pages/index.tsx`, the `sensitive-action` and
  `user` routers and `sso.remove` - enforcement follows `isSsoEnforced` in `services/proprietary/sso.ts`: the stored
  flag and at least one provider. Upstream made the flag block password, social and passkey
  sign-in on the server, so a flag with no provider behind it locks every user out with SQL as the
  only way back. A registered provider that stops working still locks them out; "Panel sign-in"
  below gives the recovery. Drop this once upstream checks for a provider.
- `packages/server/src/services/transfer.ts`, `apps/dokploy/server/api/routers/transfer.ts` - a
  transfer is refused when it would lose data: an uploaded application has its only copy of the code
  on the source, and bind copies run inside the panel container, so they find nothing on the way out
  of the panel host and land in the container's layer on the way in. A compose project's `files`
  directory is copied, because `removeCompose` deletes it whatever `removeSourceData` says. The
  control plane is refused as a target under `remoteServersOnly`. Drop each once upstream handles it.
- `packages/server/src/services/application.ts` - a preview without a build server pushes to no
  registry. Upstream stopped clearing the registries so that a build server can carry the image to
  the deploy server, which also pushed every pull request's code to the release registry of every
  other application, failed the preview on a token that cannot push, and left the image behind on
  removal. Drop this once upstream limits the push to build servers.
- `apps/dokploy/server/api/routers/backup.ts` - refuses a schedule whose `databaseType` disagrees with
  its target: `web-server` with a service id, or a service type with none. The schedule dispatches on
  the type alone, so a member could otherwise dump the panel. Drop this once upstream checks the pair.
- `packages/server/src/services/settings.ts` - `reloadDockerResource` restarts the panel with no
  `--image`. `PANEL_VERSION` has no leading `v` and CI publishes only the prefixed tag, so upstream's
  command stops the panel and then fails to pull. This one stays while this fork's tags differ.
- `apps/dokploy/server/api/routers/volume-backups.ts`, `apps/dokploy/server/api/utils/volume-backup-target.ts`,
  `packages/server/src/db/schema/volume-backups.ts` - a volume restore's file name also matches
  `BUCKET_PATH_REGEX`. Create requires the named service to be of the row's `serviceType`, which the
  job reads to pick the service it stops. The update input has no service ids at all, where upstream
  accepts them and refuses a change. Drop this when upstream checks the type.
- `apps/dokploy/server/api/routers/volume-backups.ts`, `apps/dokploy/server/api/utils/web-server-backup-access.ts` -
  a member restores a volume archive only from the service's own folder: `<appName>/`, the older
  `<appName>/<prefix>/`, or `<prefix>/<appName>/` for a prefix of one of the service's volume
  backups. Owners and admins restore across services. Upstream scopes database restores this way for
  every role (`b927019c2`), but not volume restores. Drop this when upstream scopes volume restores.
- `packages/server/src/db/schema/backups.ts`, `packages/server/src/db/schema/volume-backups.ts`,
  `packages/server/src/db/schema/utils.ts` - a backup prefix, and a database backup's compose service
  name, are validated on input, because a stored value names the folder every later backup writes to.
  Upstream quotes both in each command. Drop this when upstream validates them.
- `apps/dokploy/server/api/routers/backup.ts`, `apps/dokploy/server/api/utils/web-server-backup-access.ts` -
  a backup names exactly the service its `databaseType` selects, because upstream checks the grant on
  the first id and dumps the type's id. Drop this when upstream checks the pair.
- `packages/server/src/lib/auth.ts`, `packages/server/src/services/proprietary/sso.ts`,
  `apps/dokploy/server/api/routers/proprietary/sso.ts` - an SSO provider cannot sign in an owner or a
  member of another organization unless that person registered the provider, and it cannot use the
  id of a built-in sign-in method, `scim` included. With `trustEmailVerified: true`, a provider
  otherwise links any account whose address it asserts. Drop this when upstream scopes SSO account
  links to the provider's organization.
- `packages/server/src/services/transfer.ts` - also reads a stack's binds and volumes from its
  service spec, and refuses a deployed project with no containers or services, because Docker then
  cannot list its binds. It refuses a volume the transfer would not copy and the cleanup would strand:
  an external volume, an anonymous volume, or a stack volume on another node. It copies an unlabelled
  volume named `<appName>_*`, which an earlier transfer created.
- `packages/server/src/services/logs-and-metrics/service.ts` - a stored credential needs re-entering
  when its destination changes. That covers the Datadog `site` and the CloudWatch `region`. Drop this
  when upstream does so.
- `packages/server/src/utils/builders/` - quote the build path and env file path, because each can
  hold shell syntax. Drop this when upstream quotes them.
- `install.sh` - runs only `deploy_panel` when the `dokploy` service exists. The panel holds the
  checked ports, so the free port check blocks the documented upgrade, and the host bootstrap
  recreates Traefik with no env or ports. Drop this when upstream's installer upgrades in place.
- `packages/server/src/utils/backups/utils.ts` - reads the backup row inside the scheduled job,
  because a transfer does not re-register the job and the registered row names the old server. The job
  logs a failure, because node-schedule rethrows a rejected job as an unhandled rejection. Drop each
  when upstream does so.
- `packages/server/src/services/deployment.ts` - reads a libsql backup's server, because its log folder
  otherwise never exists on that server. Drop this when upstream reads it.
- `packages/server/src/utils/volume-backups/backup.ts`, `packages/server/src/utils/volume-backups/utils.ts` -
  a volume backup of a remote database runs on that database's server. Upstream runs it on the panel
  host, which creates an empty volume and uploads an empty archive with status success. Drop this when
  upstream reads the server of every service type.
- `packages/server/src/db/schema/utils.ts` - `BUCKET_PATH_REGEX` allows letters of any script, digits,
  spaces and `. _ - + @ = , : /`, with no `..` segment. Stored prefixes and old file names use these.
  A stored prefix with any other character needs a new prefix before the row can be edited.
- `apps/dokploy/components/dashboard/database/backups/handle-backup.tsx`,
  `apps/dokploy/components/dashboard/database/backups/restore-backup.tsx`,
  `apps/dokploy/components/dashboard/application/volume-backups/restore-volume-backups.tsx`,
  `apps/dokploy/components/dashboard/settings/servers/actions/toggle-enforce-sso.tsx` - show the
  server's refusal in a toast. These refusals otherwise look like a button that does nothing.
- `Dockerfile` - copies `LICENSE.MD` and `NOTICE` into the image, as Apache-2.0 section 4 requires of a
  published image. Drop this when upstream's image carries them.
- `apps/dokploy/server/api/routers/proprietary/sso.ts`, `packages/server/src/lib/auth.ts` - removing a
  provider deletes its account rows, and better-auth's `/sso/update-provider` and
  `/sso/delete-provider` routes are closed, so they are also off the list of auth paths that need a
  recent verification. A later provider under the same id or issuer would
  otherwise sign in to those accounts. Drop this when upstream ties account links to the issuer.
- `packages/server/src/lib/auth.ts` - `trustedProviders` holds only SSO provider ids. Naming GitHub or
  Google links an account from an unverified address. Drop this when upstream stops trusting social
  providers by name.
- `apps/dokploy/migration.ts` - exits non-zero on a failed migration. Upstream's catch swallows the
  error, so `migration && server` boots on a partial schema. Drop this once upstream exits.
- `packages/server/src/services/logs-and-metrics/service.ts` - refuses a new endpoint that arrives
  without the stored credentials, which readers cannot see and a test would send to the new host.
  Drop this once upstream checks the endpoint.
- `packages/server/src/services/transfer.ts` - also refuses a compose project with a writable bind
  outside its `files` directory, read from Docker, because a compose file's binds are in no mount row.
  Drop this once upstream copies them.
- `apps/dokploy/__test__/logs-and-metrics/telemetry-provider-service.test.ts` - adds cases for the
  telemetry guards above. Keep them when taking upstream's version of this test.

Fixes taken ahead of upstream's release, from commits on `canary` or open pull requests. Drop each
one when a tag carries it; the sync then applies cleanly over it or conflicts on identical text:

- `packages/server/src/setup/traefik-setup.ts` - no empty `routers: {}` in `dokploy.yml`, and an
  existing one is stripped at start (PR #6180). Traefik's file provider rejects the whole dynamic
  directory over it, so every file-based route returned 404 on a panel without a panel domain.
- `packages/server/src/utils/traefik/` - a failed remote read is an error, not an empty config
  (canary 742bb2aa2, 8e5813756). The empty config was written back, wiping every middleware on the
  server and every router of the application.
- `packages/server/src/services/redirect.ts` - the redirect middleware write is awaited (canary
  80e4c683d).
- `packages/server/src/services/settings.ts`, `apps/dokploy/server/server.ts` - isolated compose
  networks are reconnected when Swarm replaces the Traefik task (canary 18aabe0de, 8385da868).
- `packages/server/src/utils/restore/web-server.ts` - registries are logged in again after a web
  server restore (canary 291fae5d5, 3c3c68876). `utils/process/execAsync.ts` gains the timeout
  options the logins use.
- `packages/server/src/utils/builders/compose.ts` - the deploy log warns when compose service
  names clash on `dokploy-network` (canary c2e2acd3b, f63c3ff1a).
- `packages/server/src/utils/volume-backups/` - a missing volume fails the backup instead of
  uploading an empty archive, and a failed run deletes only its own archive (canary ecade6ba6,
  69f5dfae2).
- `packages/server/src/services/application.ts`, `preview-deployment.ts`,
  `utils/builders/preview.ts` - a preview removed during its build leaves no Swarm service behind
  (canary 61afeb15f, f95c94b3c).
- `packages/server/src/services/certificate-conflicts.ts`, `utils/traefik/acme.ts`,
  `utils/traefik/domain.ts`, the `certificate`, `domain` and `settings` routers, and
  `handle-domain.tsx`, `handle-certificate.tsx`, `web-domain.tsx`, `show-traefik-actions.tsx` and
  `fix-certificate-conflicts.tsx` - detect and remove Let's Encrypt certificates in `acme.json` that shadow the
  certificate a domain now uses (PR #6106). The PR's changes to upstream's source-available SSO
  files are absent. Here the fix also finds Traefik when it runs as a Swarm service, where the PR's
  container name filter never matches, so it restarts Traefik in both modes.
- `apps/dokploy/components/ui/tabs.tsx` - the tab list keeps its overflow scrollbar (PR #6234).

Fixes written here, for defects upstream has not fixed. Drop each when upstream fixes the cause:

- `packages/server/src/services/registry.ts`, its compose callers and `utils/docker/compose.ts`
  (which reads the images a compose file names) - a compose deploy logs in once to each registry
  host of the organization. Upstream logs in to every registry, so the last login for a shared
  host overwrote the others and pulls failed with `denied` (#6223, #6227). On a shared host the
  registry whose `imagePrefix` fits the most `services.*.image` values wins, then the newest; the
  deploy log names the choice. On a remote server, and on the panel host of an instance with one
  organization, a host no image names still gets a login, the newest registry, because a `build:`
  Dockerfile `FROM` or an `include:`/`extends:` file may pull from it. On the panel host of an
  instance with more than one organization, every organization shares the host's Docker logins, so
  a deploy logs in only to hosts its images name and the deploy log warns that a `FROM` or include
  file on another of the organization's registry hosts may lack a login. A login on a remote
  server runs under `timeout`, 30 s as on the panel host.
- `packages/server/src/utils/providers/git.ts`, and its callers in `gitea.ts`, `github.ts` and
  `gitlab.ts` - git authenticates through a credential helper that reads the token from
  `DOKPLOY_GIT_TOKEN`. An `Authorization` extra header collided with git-lfs's own and failed every
  Gitea LFS download (#6228). Upstream's PR #6230 passes the token in the arguments of git and of
  every helper shell git starts. Here it stays out of both; it is still in the deploy script that
  `execAsync` hands to `sh -c`, as it was before.
- `packages/server/src/setup/traefik-setup.ts`, `setup/server-setup.ts` - Traefik's standalone
  container, its Swarm service and a remote server's container log through json-file capped at 3
  files of 50 MB (#6208). This overrides a host's default log driver.
- `packages/server/src/services/admin.ts`, `account-deletion.ts`, `db/schema/backups.ts` and
  migration `0213_backup_user_set_null` - removing a user hands their git providers to each
  organization's owner, and a backup's `userId` becomes null. The cascade deleted the providers
  every application deployed from, and the foreign key blocked removing anyone who made a backup.
- `packages/server/src/utils/docker/utils.ts`, the monitoring disk chart and
  `routers/docker-disk-usage.ts` - `docker system df` runs once per server at a time, its result is
  cached 5 minutes, and it times out after 60 s (#6205). It ran on every visit to the monitoring
  page. The Docker disk usage page reads past the cache, because it re-reads after a prune.
- `packages/server/src/monitoring/utils.ts` - one `OSUtils` instance, with its cache off, instead
  of a new one per tick that leaked a timer each time (#6207).
- `apps/dokploy/server/api/routers/organization.ts` - a user may delete an organization they own
  while they belong to another (#6225).
- `apps/dokploy/server/api/routers/destination.ts`, the destination pickers in
  `database/backups/` and `application/volume-backups/`, and `settings/destination/`, which
  refreshes them after an edit - `destination.listForBackup` gives the destinations' id, name, provider and encryption flag, and no credentials, to any role
  holding `destination:read` or a create or restore permission on backups or volume backups
  (#6190). `withAnyResourcePermission` in `trpc.ts` expresses that. A role missing a listed
  resource gets `UNAUTHORIZED` when no other listed resource grants an action. Upstream's PR
  #6213 returns the S3 keys instead.
- `apps/dokploy/server/api/routers/user.ts` - `createUserWithCredentials` applies the same admin
  role limit as `inviteMember`, so `member:create` cannot mint an admin.
- `apps/dokploy/server/api/routers/transfer.ts` - `transfer.start` honours `remoteServersOnly`.
- `packages/server/src/utils/traefik/middleware.ts`, `security.ts` and `forward-auth.ts` - a remote
  server without `middlewares.yml` gets no write when a path middleware is removed, and the security and redirect writers create the
  `http.middlewares` section when it is missing. Otherwise an app router referenced a middleware
  the file no longer defined, and Traefik dropped the router.
- `packages/server/src/utils/docker/utils.ts` - a read that skips the disk usage cache queues its
  own scan behind a running one instead of joining it, so a re-read after a prune is current.
- `apps/dokploy/server/api/routers/registry.ts` - `create` and `update` check that the server
  belongs to the caller's organization before logging in on it over SSH. `testRegistry` and
  `testRegistryById` treat the form's `none` as the panel host, which a self-hosted panel allows
  and Dokploy Cloud refuses.
- `apps/dokploy/server/api/routers/settings.ts` - every mutation that acts on the panel host
  requires the instance owner: the host's Traefik, its configuration files, environment, ports and
  dashboard, the panel's domain, IP, SSH key, version and restart, Docker cleanup and its schedule,
  GPU setup, the deployment queue, monitoring files, request logging, log cleanup, the build
  concurrency and `remoteServersOnly`. The host runs every organization's services and routes
  their domains, so an organization admin could otherwise rewrite another organization's routers
  or prune its volumes. With a `serverId`, the same procedures act on that organization's own
  server and keep their organization-level checks. `togglePanelPort` also needs a recent
  verification, as upstream's other lock-out-prone mutations do. `updateDockerCleanup` checks that
  a server belongs to the caller's organization before it saves the setting; upstream saves first.
- `apps/dokploy/server/api/routers/settings.ts` (`fixCertificateConflicts`) - without a `serverId`,
  removing shadowed Let's Encrypt certificates requires the instance owner. It rewrites the panel
  host's `acme.json` and restarts the Traefik that routes every organization's domains, where
  upstream accepts any organization's owner or admin. With a `serverId` it keeps the organization
  checks. Drop this once upstream gates the panel host's certificates to the instance owner.
- `packages/server/src/services/sensitive-action.ts`, `apps/dokploy/server/api/trpc.ts` - the
  instance-wide sign-in procedures `sso.create`, `sso.remove`, `sso.saveGoogleClient`,
  `sso.removeGoogleClient`, `settings.updateEnforceSSO` and `user.markEmailVerified` use
  `requireInstanceSensitiveVerification`. It needs a session verified in the last 5 minutes whatever
  the active organization's `requireSensitiveActionVerification` says, and refuses any API-key
  request. Upstream's `requireSensitiveVerification` passes both when the organization setting is
  off, its default, so a stolen session or API key could add an identity provider or turn Enforce
  SSO on or off. Every other procedure keeps upstream's organization-level check. Drop this once
  upstream verifies instance-wide sign-in changes regardless of the organization setting.
- `apps/dokploy/server/api/routers/sensitive-action.ts` - on a self-hosted panel, re-verification
  offers the Google or GitHub providers a user has linked and the panel has configured. Upstream
  offers none outside cloud, which left Google-only users no way to re-verify. The SSO option is a
  linked provider the instance owner registered for the user's email domain, OIDC first, because
  sign-in refuses any other; upstream offers the first linked provider. Under Enforce SSO the owner
  always has one, so the owner can still re-verify.
- `apps/dokploy/server/api/routers/proprietary/sso.ts`, `packages/server/src/lib/auth.ts`,
  `lib/social-auth-providers.ts`, this fork's `lib/sso-email-domain.ts`, the login page
  `apps/dokploy/pages/index.tsx` and `components/proprietary/sso/sso-settings.tsx` - the sign-in
  rules in "Panel sign-in" below. An SSO provider links accounts by email, so an organization
  admin's identity provider could assert the instance owner's address and sign in as them.
- `packages/server/src/services/user.ts` and migration `0215_grandfather_verified_emails` - on a
  self-hosted panel, an email changed through `user.update` or set by an admin through
  `createUserWithCredentials` is unverified, so it cannot capture a later Google or SSO sign-in for
  that address. The migration marks every account that exists at upgrade as verified.
- `apps/dokploy/server/api/routers/user.ts` (`markEmailVerified`) and
  `components/dashboard/settings/users/show-users.tsx` - the instance owner marks a member's email
  verified from the users list, after a recent sign-in verification, and the action is audited. The
  list shows each user's verified state. A self-hosted panel sends no verification mail, so without
  this an unverified user could never have Google or SSO linked.
- `apps/dokploy/server/api/routers/settings.ts`, `services/ownership-transfer.ts`, migration
  `0214_disable_enforce_sso_without_provider`, `user.update` in `routers/user.ts` and the
  `/unlink-account` hook in `lib/auth.ts` - only the
  instance owner can turn Enforce SSO on or off, and turning it on needs an OIDC provider that
  covers the owner's own email and that the owner has already signed in through (an `account` row
  for that provider). The migration turns enforcement off where no such provider exists. While
  enforcement is on, the owner cannot change their email to one no such provider covers, or
  unlink the account that keeps them covered. An
  ownership transfer hands the old owner's SSO providers to the new owner, and turns enforcement
  off when none covers the new owner under the same rule. Upstream's server refuses password,
  social and passkey sign-in under Enforce SSO, so such a panel would let nobody in, and only the
  owner could turn it off.

Take upstream's changes to any of these deliberately rather than by default.

The lists above are the whole set. `git diff --name-only HEAD <NEW> -- . ':(exclude)*/proprietary/*'`
after a sync prints these files, together with the ones this fork adds rather than edits: the
replacement modules named above, `UPSTREAM.md`, `NOTICE`, `install.sh`, `.env.production`, its
migrations under `apps/dokploy/drizzle/`, `apps/dokploy/provision-host.ts`,
`apps/dokploy/lib/panel-repo.ts`, `apps/dokploy/scripts/panel-version.mjs`,
`services/panel-build.ts`, `services/social-auth.ts`, `db/schema/social-auth.ts`, the
`lib/social-auth-providers.ts`, `lib/sso-email-domain.ts` and `lib/sso-trusted-origins.ts` modules,
the files the fixes above add, and its own tests under `apps/dokploy/__test__/`. Anything else it
names is
a hunk the sync dropped or an undocumented divergence, and one of the two has to be fixed before the
sync is done.

After a sync, re-check that imports still resolve:

```sh
cd apps/dokploy && ./node_modules/.bin/tsc --noEmit
cd packages/server && ./node_modules/.bin/tsc --noEmit
```

If a sync adds an import from a `proprietary` path that nothing here provides, add the symbol to the
matching replacement module.

`pnpm build` rewrites `packages/server/package.json` to its `dist` exports and leaves it there. Run
`pnpm --filter=@dokploy/server run switch:dev` before committing, because the typecheck of
`apps/dokploy` needs the `src` exports upstream commits.

## Accepted risks

- A member with a service grant can get root on that service's host. Upstream's model lets them bind
  `/var/run/docker.sock` or any host path, and name any volume in a volume backup or restore, including
  `dokploy-postgres`. `mount.volumeName` has no pattern either. This fork keeps that model, so grant a
  service only to someone you would trust with its host.
- An organization admin can back up or restore the whole panel. Give admin only to people you would
  trust with the panel. The Google client, SSO providers, Enforce SSO and the panel host's settings
  need the instance owner.
- An SSO provider can accept any organization's invitation for an address in its domain. It asserts
  the invited address, better-auth creates the user, and accepting compares only the email. Only the
  instance owner registers a provider that signs anyone in, so this needs an identity provider the
  owner chose to trust.
- The rule that keeps a provider from signing in an owner or another organization's member runs when
  an account row is created, not at each sign-in. A provider keeps its sign-in for a user who later
  joins another organization or becomes an owner. Promote a user only if you trust the identity
  providers they have linked. The registrant and email domain rules run at each SSO sign-in.
- An SSO account links on a provider's verified email claim, so a provider can sign in any new address
  in its domain that it asserts. A provider stays limited by the link rule for existing users.
- A panel moved from a licensed upstream install posts stored licence keys and its public IP to
  `licenses-api.dokploy.com` every three days. `packages/server/src/utils/crons/enterprise.ts` runs on
  every start. Nothing in this fork writes a key.
- A member with `backup:read` can list every object name in a destination, because the listing names
  no service. Restoring still requires a file in the service's own folder.
- Members lose AI access in this release, because upstream gates it behind a permission static members
  do not hold. This fork has no override.
- The panel fetches templates from `templates.dokploy.com` by default when someone opens the template
  list. It sends no panel data, and an operator can set another base URL.
- OIDC registration fails for a provider whose token or userinfo endpoint is on a different origin from
  its issuer, which includes Google and Entra. `lib/sso-trusted-origins.ts` trusts only the issuer and
  discovery origins.

## Panel sign-in

Google and GitHub sign-in run on better-auth's own social providers, configured in the
Apache-licensed `packages/server/src/lib/auth.ts`.

Register the Google OAuth client under **Settings -> SSO -> Google Sign-In**. It is stored in the
`socialAuthProvider` table and applies to the next sign-in, so a panel already running gains the
button without a restart.

Credentials may also be supplied as environment variables, which is how a panel provisioned before
it had an admin gets its first client:

```
GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET
GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET
```

Anything registered from the panel wins over the environment for that provider. GitHub is
configurable through the environment only; the storage and the override are generic, so giving it
the same panel form is a matter of rendering one.

The OAuth redirect URI is `https://<panel-domain>/api/auth/callback/google`. A button appears only
when its provider has an OAuth client from either source.

A Google, GitHub or SSO identity links to an existing account with the same email address only
when both sides verified it: the provider reports the address verified, and the account's own
email is verified. Otherwise the login page reports that the account exists but cannot be linked,
and no second account is created.

A self-hosted panel has no email verification flow: better-auth's `/verify-email` is disabled and
verification mail is sent only on cloud. An account's email counts as verified when:

- it is the first owner's own sign-up;
- the account existed when migration `0215_grandfather_verified_emails` ran. Those accounts predate
  the rule; as far as is known, none of them pre-claimed another person's address;
- a provider created the account with an address it reported verified.

An email changed under **Profile**, one an admin set through "create user with credentials", and an
invited user's email-and-password sign-up stay unverified, because nothing proves the address
reaches that person. Such a user signs in with their password; a Google or SSO identity does not
link to that account until the instance owner marks the address verified from **Settings ->
Users** ("Mark email verified").

Creating a new account through Google or GitHub is refused once an owner exists. The invitation
check reads the `x-dokploy-token` header, which the invitation page sends with its email sign-up
and an OAuth redirect never carries. An invited user signs up through the invitation link with a
password.

Only the instance owner can register or remove an OIDC provider, or replace or remove the Google
OAuth client, under **Settings -> SSO**, and only the owner sees the provider list. A
provider signs in, links or creates only accounts whose email domain equals the domain it was
registered with. The match is exact and case-insensitive: a provider for `example.com` does not
cover `dev@eng.example.com`.

Sign-in refuses a provider whose registrant (`sso_provider.user_id`) is not the instance owner,
and tells the user to ask the owner to register it again. Organization admins could register
providers before this rule, and those rows stay in place. The panel logs each refused provider id
the first time it is used, and the provider list flags it so the owner can remove it. An ownership
transfer hands the old owner's providers to the new owner.

A new SSO user joins the provider's organization through the panel's own `user.create.after`
hook. `@better-auth/sso`'s own organization provisioning is disabled: it joined any user whose
email suffix matched a provider's domain to that provider's organization after every sign-in,
Google included, without checking the address. An existing user who first signs in through SSO
therefore keeps only the organizations they already belong to; an admin invites them to the
provider's organization.

Enforce SSO applies to every organization, so only the instance owner can turn it on or off. It
can be turned on only while an OIDC provider the owner registered covers the owner's own email
domain and the owner has signed in through it once, so their account is linked to it. A provider
that sends no `email_verified`, or an owner whose email is unverified, cannot link at sign-in, so
a provider the owner never used proves nothing. While enforcement is on, that provider cannot be
removed unless another linked one covers the owner. The owner cannot unlink that account, and
cannot change their email to an address no linked provider covers.

If the provider stops signing the owner in under Enforce SSO, for example after its client secret
expires, nothing in the panel can turn enforcement off. Run this on the panel host:

```sh
docker exec "$(docker ps -qf name=dokploy-postgres)" \
  psql -U dokploy -d dokploy -c 'UPDATE "webServerSettings" SET "enforceSSO" = false;'
```

The instance owner marks a member's email verified under **Settings -> Users**. The panel checks
that the address is still the one the owner saw, so a member cannot swap it in between.

## Relationship to upstream

This is a modified fork, not affiliated with or endorsed by Dokploy Technology, Inc. Apache
License 2.0 §4(b) requires modified files to carry notice of the change; the modifications relative
to the base commit above are the record of that. "Dokploy" is upstream's name and is not claimed
here.
