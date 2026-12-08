+++
key = "T-RELWF"
title = "The release workflow: build, checksum and attest the archives of a tag"
type = "Task"
parent = "E-REL53"
milestone = "v0.5.3"
agent = "tailrocks-cicd-engineer"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "high"
review_agent = "tailrocks-security-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "high"
+++
## Outcome

`tailrocks/taskrock` has the workflow `.github/workflows/release.yml`. A push of a tag `v*` builds the archive of `taskrock` for macOS on arm64 and x86_64 and for Linux on x86_64 and arm64, writes `SHA256SUMS` and `COMMIT`, attests every archive with `actions/attest-build-provenance`, and publishes one release with exactly those assets. A pull request that changes the workflow file runs the same build and attest steps and publishes nothing, so the workflow is proven before any tag exists. The first ChainArgos apply pins the Linux archive by SHA-256 and the owner checks the attestation, so this workflow is what makes that pin mean something (R5-D17: no `release.yml` exists, `v0.5.2` has no assets).

## Decisions already made

- Measured on 2026-12-08: `gh api repos/tailrocks/taskrock/contents/.github/workflows --jq '.[].name'` prints `ci.yml` and `rust-cache-trim.yml`, and `gh release view v0.5.2 -R tailrocks/taskrock --json assets --jq '.assets | length'` prints `0`. The tasks `Push the tag v0.5.3 and verify the release`, `Push the tag v0.6.0 and verify the release`, `Push the tag v0.7.0 and verify the release` and the 0.8.0 one watch a run of `release.yml`, so this task blocks `Release taskrock 0.5.3` and `Release taskrock 0.7.0`.
- Files of `tailrocks/taskrock`, exactly: `.github/workflows/release.yml` (new, written by hand: `velnor-gen` generates only `ci.yml`, and its header says so) and `CHANGELOG.md` (one bullet under the first heading). No Rust file changes. When `mise run check` rejects the extra workflow file, give the task back with its output.
- Triggers: `push: tags: ['v*']` and `pull_request: paths: ['.github/workflows/release.yml']`. Nothing else, and never `pull_request_target`. Top level `permissions: {}`, `concurrency: {group: release-${{ github.ref }}, cancel-in-progress: false}`, `defaults.run.shell: bash`.
- Job `build`: a matrix of four entries, each `{target, runner}`: `aarch64-apple-darwin` on `macos-15`, `x86_64-apple-darwin` on `macos-15-intel`, `x86_64-unknown-linux-gnu` on `ubuntu-24.04`, `aarch64-unknown-linux-gnu` on `ubuntu-24.04-arm`. `permissions: {contents: read}`, `fail-fast: false`, no `secrets.` anywhere in the workflow. Steps: (1) `actions/checkout` with `persist-credentials: false`; (2) `Build`: `rustup target add "$TARGET"` and `cargo build --release --locked -p taskrock --target "$TARGET"`, with `TARGET` from `matrix.target` through `env:`; (3) `Package`: copy `target/$TARGET/release/taskrock` to `dist/taskrock`, run `dist/taskrock --version` (it must print `taskrock ` and the version of `Cargo.toml`), then `tar -C dist -czf "taskrock-$TARGET.tar.gz" taskrock`; the archive holds the one file `taskrock` and is named `taskrock-<target>.tar.gz` with no version in its name; (4) `actions/upload-artifact` named `archive-<target>` with the archive, `if-no-files-found: error`, `retention-days: 7`.
- Job `publish`: `needs: build`, `runs-on: ubuntu-24.04`, `permissions: {contents: write, id-token: write, attestations: write}`, `contents: write` only here. Steps: (1) `actions/download-artifact` with `pattern: archive-*` and `merge-multiple: true` into `dist/`; (2) `Sums`: `cd dist && sha256sum taskrock-*.tar.gz > SHA256SUMS && sha256sum --check SHA256SUMS`, and `printf '%s\n' "$GITHUB_SHA" > COMMIT`, then fail unless `dist/` holds exactly four archives; (3) `actions/attest-build-provenance` with `subject-path: dist/taskrock-*.tar.gz`; (4) `actions/upload-artifact` named `release-assets` with `dist/*` (so that a pull request run can be downloaded and checked); (5) `Publish`, with `if: github.event_name == 'push'` and `GH_TOKEN: ${{ github.token }}`, `TAG` from `github.ref_name` through `env:`: `gh release create "$TAG" --draft --verify-tag --title "$TAG" --generate-notes`, then one `gh release upload "$TAG" dist/taskrock-*.tar.gz dist/SHA256SUMS dist/COMMIT`, then `gh release edit "$TAG" --draft=false`. The release is immutable, so every asset is uploaded while it is a draft and the release is published once, last, and an asset is never replaced.
- Every `uses:` is `<owner>/<repo>@<40 hexadecimal characters>` followed by a comment with the tag, for `actions/checkout`, `actions/upload-artifact`, `actions/download-artifact` and `actions/attest-build-provenance`. Find each SHA with `gh api repos/actions/<name>/git/ref/tags/<tag> --jq .object.sha` (and, when the object type is `tag`, `gh api repos/actions/<name>/git/tags/<sha> --jq .object.sha`) for the newest tag that is at least two weeks old. No third-party action.
- An input never reaches a script: `matrix.target`, `github.ref_name` and `github.sha` enter a `run:` only through `env:`.
- The pull request run is the proof. It builds and attests the four archives from the branch and uploads `release-assets`. `gh attestation verify` accepts those files for the repository, so no tag is needed (only the owner can push a `v*` tag: the ruleset `release-tags`).

## Steps

1. Run the two measurements of Decisions again. When `release.yml` exists or `v0.5.2` has assets, give the task back with the output.
2. Find the four SHAs.
3. Write `.github/workflows/release.yml` with the jobs `build` and `publish`.
4. Add the changelog bullet.
5. Run the structure box of Done when and `mise run check`.
6. Push the branch and open the pull request. Wait for the `release.yml` run of the pull request.
7. Run the remaining Done when commands and put their output in the pull request.

## Done when

- [ ] `bun -e 'const w = Bun.YAML.parse(await Bun.file(".github/workflows/release.yml").text()); const jobs = w.jobs; const ok = JSON.stringify(Object.keys(jobs)) === JSON.stringify(["build","publish"]) && JSON.stringify(w.on.push.tags) === JSON.stringify(["v*"]) && !("pull_request_target" in w.on) && JSON.stringify(w.permissions) === "{}" && jobs.build.strategy.matrix.include.length === 4 && jobs.build.permissions.contents === "read" && Object.keys(jobs.build.permissions).length === 1 && jobs.publish.permissions["id-token"] === "write" && jobs.publish.permissions.attestations === "write" && jobs.publish.permissions.contents === "write"; process.exit(ok ? 0 : 1)'` exits 0 (two jobs, tag trigger, empty top-level permissions, `contents: write` and the attestation permissions only in `publish`; a missing file makes `Bun.file(...).text()` throw and the command exits 1)
- [ ] `F=.github/workflows/release.yml; test "$(grep -c 'uses: ' $F)" -eq 5 && test "$(grep -cE 'uses: [A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+@[0-9a-f]{40}( |$)' $F)" -eq 5 && ! grep -q 'secrets\.' $F` exits 0 (five `uses:` lines, each pinned by a full commit SHA, and no `secrets.` anywhere; the count is above 0, so a missing file fails)
- [ ] `R=$(gh run list -R tailrocks/taskrock --workflow release.yml --event pull_request --branch feat/issue-<number of this issue> --limit 1 --json databaseId,conclusion --jq '.[0] | select(.conclusion == "success") | .databaseId') && test -n "$R"` exits 0 (the run of the pull request ended in `success`; with no workflow `gh` exits non-zero)
- [ ] `D=$(mktemp -d) && R=$(gh run list -R tailrocks/taskrock --workflow release.yml --event pull_request --branch feat/issue-<number of this issue> --limit 1 --json databaseId --jq '.[0].databaseId') && gh run download "$R" -R tailrocks/taskrock -n release-assets -D "$D" && test "$(ls "$D"/taskrock-*.tar.gz | wc -l | tr -d ' ')" -eq 4 && (cd "$D" && sha256sum --check SHA256SUMS >/dev/null) && test "$(grep -c 'taskrock-.*\.tar\.gz$' "$D/SHA256SUMS")" -eq 4 && for f in "$D"/taskrock-*.tar.gz; do gh attestation verify "$f" -R tailrocks/taskrock >/dev/null || exit 1; done; r=$?; rm -rf "$D"; test $r -eq 0` exits 0 (the run left four archives and the sums file, every archive matches `SHA256SUMS`, and `gh attestation verify` accepts each one for `tailrocks/taskrock`)
- [ ] `D=$(mktemp -d) && R=$(gh run list -R tailrocks/taskrock --workflow release.yml --event pull_request --branch feat/issue-<number of this issue> --limit 1 --json databaseId --jq '.[0].databaseId') && gh run download "$R" -R tailrocks/taskrock -n release-assets -D "$D" && tar -xzOf "$D/taskrock-x86_64-unknown-linux-gnu.tar.gz" taskrock | wc -c | awk '{print ($1 > 1000000)}'; rm -rf "$D"` prints `1` (the Linux archive holds a real binary of more than one megabyte named `taskrock`, so an archive of an empty file fails)
- [ ] `gh release list -R tailrocks/taskrock --limit 20 --json tagName,isDraft --jq '[.[] | select(.isDraft)] | length'` prints `0` (the pull request run created no draft release)
- [ ] `mise run check` exits 0

## Out of scope

- Pushing a tag, the version pull requests and the release of any version (the tasks `Release taskrock 0.5.3` and the tag tasks).
- The pull request of `tailrocks/homebrew-tap`, its `Formula/taskrock.rb` and the job that opens it on each tag (the task `The Homebrew tap formula and the job that bumps it on each tag`, R5-D22, which waits for this one and adds the job `tap` and two reads of `secrets.` to this file).
- Changing `ci.yml`, `.velnor/**` and the ruleset `release-tags`.
- Signing with a key of the owner: the attestation is the signature.
