# Contributing

Thanks for looking. CI Deck is a small, dependency-free Bun app, so getting from a clone to
a running board is short.

## Getting set up

```bash
bun install
bun run start        # → http://127.0.0.1:8790
```

You need [Bun](https://bun.sh) 1.4.5 or newer — the floor in `engines`, which CI holds the
code to — and a GitLab personal access token with the `api` scope. There is nothing else to
install; Bun's own HTTP server, SQLite and bundler do all the work.

Point it at a scratch database while you work, so your real watch list stays out of it:

```bash
bun run start -- --db ./scratch.db --port 8790
```

## Everyday commands

```bash
bun run dev         # watch mode, rebuilds assets
bun run typecheck
bun test
bun run build:web   # bundle web/ into public/
bun run compile     # standalone executable for this machine, into dist/
bun run fixture     # a full board, against a GitLab that is not there
```

`compile` takes target names — `bun run compile linux-x64 windows-x64`, or `all` for every
platform a release ships. Cross-compiling downloads the Bun runtime for each target the
first time, so the first build for a platform is slow and the rest are not.

The container is built the ordinary way:

```bash
docker build -t ci-deck .
docker run --rm -p 127.0.0.1:8787:8787 -v ci-deck-dev:/data ci-deck
```

Its build stage is pinned to `$BUILDPLATFORM`, so bundling `web/` is never emulated. The
`rootfs` stage is the whole reason the release job sets up QEMU: it runs `apk` for the
target architecture to install the runtime's few packages into an empty directory, then
adds Bun and the `bun` user beside them. The final stage starts `FROM scratch` with that
directory and the board, so it has no shell and cannot have a `RUN`; a package the board
needs goes into the `rootfs` stage's `apk add`. The entrypoint is `docker-entrypoint.ts`,
which Bun runs as root: it hands over the data directory, drops to `bun`, and only then
imports `src/cli.ts`.

Both stages pin `oven/bun` by digest, so a new Bun reaches the image only through the
Dependabot pull request that moves the pin. Docker caches that `RUN` like any other, so build
with `--no-cache` when you want today's Alpine packages rather than your last build's.

Assets are built automatically on first start and by `prepack`; `--rebuild` forces it. That
flag is for working on `web/`: it writes into the package directory, which is fine in a
checkout and pointless in an installed copy, where the bundle already ships built.

## The fixture, for working on the UI

Working on the board otherwise means pointing a checkout at a real instance and hoping
something is red today. `bun run fixture` removes the hoping:

```bash
bun run fixture                 # board on :8790, stand-in GitLab on :8899
bun run fixture --port 9000     # --gitlab-port moves the other one; --keep reuses the list
```

It serves the API endpoints the board actually calls, seeds a watch list of 41 rows across
six namespaces into `.fixture/` — gitignored, rebuilt each run — and starts the board on it
through `src/cli.ts`, so what you are looking at is the real entrypoint rather than a copy
of its startup. Ctrl-C stops both.

The world comes from a fixed seed, so it is the same every run and a screenshot means
something. Outcomes are dealt from a shuffled deck rather than drawn per repo: the spread is
then exactly the one described in the file, instead of whatever the seed happened to give.
Every state the board can draw is on it at once — failed, passed, running, manual, canceled,
no pipeline, paused rows, a stage that is amber because only an `allow_failure` job failed,
and a stage that is red, amber and waiting on a person at the same time, which is the one a
single bubble cannot say on its own. Three repos are watched on a second branch as well as
`main`, one of them on a branch the fixture GitLab does not have, so the struck-through
"branch gone" row is on screen without waiting for a merge.

Pipelines that are running advance on a cycle, so the board keeps moving; that is also what
makes notifications fire, since they are raised on the transition out of a running state.
Retry, cancel and play all change what the next sweep sees. Job traces carry ANSI colour,
section markers and a progress bar redrawn with carriage returns, which is what the log
viewer exists to handle.

Nothing in `scripts/fixture.ts` ships: `src/` does not import it, and it is not in the
published `files`.

## How the code is laid out

- `src/start.ts` — everything between a command line and a running board. The two
  entrypoints beside it differ only in where the browser assets come from: `cli.ts` reads
  a built `public/` and can rebuild it, `binary.ts` embeds those files into the executable
  and cannot. `src/embedded.d.ts` is what keeps `tsc` happy about the embedded imports
  before `public/` has ever been built.
- `src/config` — CLI args, env layering, platform paths, OS credential stores.
- `src/store` — SQLite list, tags, settings and credential references.
- `src/gitlab` — API client with retries and lane gating.
- `src/core` — runtime, poller, request lanes, stage aggregation, repo resolution.
- `src/server` — Bun routes, SSE, origin guard.
- `src/shared` — types and the watch-list file format, the parts both sides use. The import
  dialog previews a file with the very parser the server will run on it.
- `web/` — browser app, bundled by Bun into `public/`. No UI framework: small `button()`,
  `openModal()` and `openMenu()` components, inline SVG icons and hand-written CSS on
  GitLab's dark palette.
- `tests/` — Bun tests for the pure logic: stage aggregation, retries, lanes, secrets,
  config layering, the store, poller behaviour, the origin guard and ANSI rendering.

## What CI checks

Every push and pull request runs typecheck, tests and a bundle build on Linux, macOS and
Windows — the credential store and data directory differ per platform. A separate job boots
the server on Bun 1.4.5 to keep the floor in `engines` honest, and another packs the
package and fails if the browser bundle is missing from the tarball.

One more compiles the standalone executable and runs it from a directory with no checkout
and a `PATH` with no Bun on it, checking that every embedded asset comes back with the
content type it needs — under `nosniff`, a bundle served as the wrong type is a blank page.

The last builds the container and runs it as the README says to: the board has to answer
through a published port, a write addressed to `localhost` has to reach a handler while one
addressed to a name nobody declared does not, the database has to land on the volume, the
process must not be root, the image must not have a shell, and `docker stop` has to end in
exit code 0 rather than a SIGKILL ten seconds later. Then it is scanned, and fails on any high or critical CVE that has a fix.

Only a release rebuilds the published image, so a scheduled workflow scans it every week,
on both architectures, and fails when a fix has landed since.

## Things worth knowing before you change them

- **The server binds to loopback and has no authentication.** Anything that widens its
  reach is a security change, not a feature. Every request's `Host` header must name this
  server. Writes, and API reads, must also come from the board's own page: a read can make
  the board spend the token on GitLab. A cross-site `Origin` or `Sec-Fetch-Site` is refused.
- **The token is never returned by the API** — only a mask, its source and where it is
  stored — and never appears in an export.
- **Sweeps are serial on purpose.** One repo at a time, spaced apart, never overlapping.
  Concurrency here spends someone's GitLab rate limit.
- **A row is a repo and a branch, addressed by an integer id.** `repos.name` was the
  primary key until the schema was rebuilt around `id` with `UNIQUE(base_url, name, ref)`.
  Nothing in the API takes a repo name any more, and anything that reintroduces one has to
  answer which of two branches it means.
- **Filtering must never narrow the sweep.** The board posts the visible ids to
  `/api/focus` and the sweep puts those first — an ordering, not a filter. A filter here
  would quietly decide which repos are still allowed to notify you, which is the opposite
  of watching them.
- **Notifications are detected server-side** and arrive as an SSE event, so a reload does
  not lose track of what was running. The browser only decides how to raise them.

## Icons

Icons are bare SVG paths on a 24×24 grid in `web/icons.ts`, so they inherit `currentColor`
and need no build step or network request. If you add one:

- one `<path>`, no `id`, `<defs>`, `<mask>`, gradients or live strokes — outline strokes
  into fills, because a `stroke-width` scales to nothing at 8px;
- status icons are normalised so their ink fills the same share of the box, which is what
  lets a single size work everywhere. Match that;
- nothing thinner than 2 grid units, and it has to read at 8px;
- note the source and licence: everything shipped has to be redistributable under
  Apache-2.0.

## Releasing

Releases are written by hand and published by publishing them — pushing a tag on its own
does nothing.

1. Bump `version` in `package.json` and land it on `main`.
2. Draft a release in GitHub against tag `v<version>`. Tick **pre-release** when the
   version carries a suffix like `0.1.0-b1`; the workflow refuses to run if the two
   disagree, because a pre-release published as `latest` reaches everyone.
3. Publish the release. That runs the checks again at that exact commit, refuses a version
   already on the registry, and publishes to npm — under `beta` for a pre-release, `latest`
   otherwise — then attaches the tarball, a standalone executable per platform and their
   `SHA256SUMS` to your release, and pushes the container image to Docker Hub and GHCR under
   the version, plus `latest` when the release is not a pre-release.

The image is scanned on both architectures before anything is pushed, honouring a
`.trivyignore` if the tagged commit has one, and a rehearsal runs the same scan — so
rehearse before you tag. If it fails on a CVE Alpine has fixed but not yet built for one
architecture, list that CVE in `.trivyignore` with an `exp:` date a few weeks out rather
than holding the release; the gate takes it back on its own once the date passes.

The executables are attested with build provenance, which is the same claim
`npm publish --provenance` makes about the package: this workflow, at this commit, built
this exact file. Rehearsals compile every target but attest nothing, since an attestation
is a statement about something that shipped.

Running the workflow by hand instead is a rehearsal: it stops at `npm publish --dry-run`
and cannot publish.

The `release` workflow is only picked up from the file on the default branch, so changes to
it have to land on `main` before they take effect.

**Trusted publishing.** npm only lets a trusted publisher be configured on a package that
already exists, so the first release needs a granular `NPM_TOKEN` repository secret. Once
it is published, add the trusted publisher on npmjs.com for this repo and workflow, then
delete the secret — the workflow switches to OIDC on its own, and provenance becomes
automatic instead of a flag.

**Docker Hub.** GHCR needs nothing: it authenticates with the ephemeral `GITHUB_TOKEN`.
Docker Hub has no equivalent of trusted publishing, so it is the one registry here that
needs a credential sitting in the repository:

- `DOCKERHUB_TOKEN` — a secret. Create it on Docker Hub as an access token with the
  narrowest scope that can push, not your account password.
- `DOCKERHUB_USERNAME` — a repository *variable*, not a secret, and only when the Docker Hub
  account is not named after the GitHub owner.

Without the secret the release still runs and publishes to GHCR alone, so nothing breaks
before it is set. Docker Hub does not read the repository README; paste the description onto
the repository page yourself the first time.

Notable changes go in [`CHANGELOG.md`](./CHANGELOG.md).

## Security

Found a security problem? [`SECURITY.md`](./SECURITY.md) says where to send it — please do
not open a public issue for it.
