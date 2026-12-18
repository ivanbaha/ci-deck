# Security

## Reporting a vulnerability

Report privately through GitHub's
[security advisory form](https://github.com/ivanbaha/ci-deck/security/advisories/new)
rather than in a public issue. Expect an acknowledgement within a week.

Please include what an attacker gains, the steps to reproduce it, and the CI Deck and Bun
versions you saw it on.

## Supported versions

The most recent release only. CI Deck is a local tool with no server side, so upgrading is
`bun add -g ci-deck@latest`.

## What is in scope

CI Deck runs on your machine, binds to `127.0.0.1` by default, and holds a GitLab personal
access token that can act as you. Findings that matter most:

- Anything that gets the token out of the process — into a log, an API response, an export
  file, or a request to a host other than the configured GitLab instance.
- Anything that lets a web page you have open in the same browser reach the API, defeating
  the `Host`, `Origin` and `Sec-Fetch-Site` checks in [`src/server/guard.ts`](src/server/guard.ts).
- Anything that reads or writes files outside the package's own `public/` directory through
  the asset route, or that turns a GitLab job log into executable markup in the page.
- Dependency or supply-chain problems in the published package. CI Deck has no runtime
  dependencies, and releases are published from GitHub Actions with
  [npm provenance](https://docs.npmjs.com/generating-provenance-statements), so
  `npm audit signatures` should confirm where a given version was built.

## What is not in scope

These are documented design choices, not oversights — see the Security section of the
[README](README.md#security):

- **No authentication on the local HTTP port.** Anyone who can already reach loopback on
  your machine is inside the trust boundary.
- **A board deliberately put on a network is yours to protect.** `--bind` takes any address
  and the container image uses it, which is what makes a published port work. CI Deck says
  so loudly at startup and the README says it twice: there is no authentication, so
  whatever can reach the port can act as you. Reaching an exposed board is not a finding.
  Reaching one that was *not* exposed — anything that gets past `--bind`, or past the
  `Host` check on a board bound to loopback — very much is.
- **Plain-text token storage on Linux and BSD.** There is no OS credential store to use,
  and encrypting with a key the app can derive on its own is obfuscation, not protection.
  The UI says so, and the data directory is `0700`.
- **A token you gave it is a token it will use.** CI Deck acts on GitLab as you, by design.
- **OS package findings the image cannot reach.** The container image has no shell,
  BusyBox or package manager: it holds Bun, the libraries Bun links, the CA bundle and
  Alpine's release file, at the versions Alpine ships on the day of the build. A release
  scans both architectures before pushing, and the published image is scanned every week,
  so a fix Alpine has shipped means a patch release is due. Alpine builds each architecture
  separately, though, and one can trail the other by days; a fix it has released but not
  yet built for one of them may be listed in a `.trivyignore`, with an expiry date so it
  cannot linger. The only subprocesses CI Deck ever starts are the macOS and Windows
  credential stores, and neither is in the image. Please do report an OS package finding
  that something in CI Deck actually calls.
- **Findings in the development toolchain.** TypeScript's compiler is a native Go binary,
  and a scan of `node_modules` reports the Go standard-library CVEs of the toolchain it was
  built with. It only type-checks this repository's own source, and nothing that is
  published carries it — not the package, the standalone binaries or the image.
