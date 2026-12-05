# Replacement modules

Upstream Dokploy keeps its source-available (DSAL) enterprise code in directories named
`proprietary`. None of that code is in this repository: see `UPSTREAM.md`.

These files are original work for this fork, written to the import contract that the surrounding
Apache-2.0 code expects, so that upstream files import a working module without being edited. That
keeps the fork upgradable: `git diff` against upstream excludes `*/proprietary/*`, so upstream
patches never touch or conflict with anything here.

The directory name is upstream's module path, not a statement about these files. They carry no
DSAL code and no DSAL terms.

Contract implemented here:

| Symbol                  | Behaviour in this fork                                    |
| ----------------------- | --------------------------------------------------------- |
| `hasValidLicense`       | always true; this fork has no licensing tier               |
| `createAuditLog`        | real insert into the Apache-side `audit_log` table         |
| `getOrganizationOwnerId`| real lookup on the Apache-side `organization` table        |
| `resolveOrganizationDefaultRole` | real lookup of `organization.default_role`, falling back to `member` unless it names `admin` or a row in `organizationRole` |
| `getPublicWhitelabelingConfig` | always null; this fork has no whitelabeling |
| `getForwardAuthSettings` | always undefined; application forward auth is not implemented |
| `assertPreviewMatchesAuthSettings` | the checks `__test__/traefik/forward-auth.test.ts` specifies; unreachable while the settings are undefined |
| `createAuditLog` `requestId` | stored inside `metadata`, since `audit_log` has no column for it |
| `hasSsoProvider` | real lookup: whether any `sso_provider` row exists |
| `isSsoEnforced` | the stored `enforceSSO` flag, and only while a provider exists |

If an upstream sync adds a new import from a `proprietary` path, add the symbol here.
