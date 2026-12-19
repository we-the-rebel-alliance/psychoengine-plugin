# Release

Maintainers cut a release tag on a green `master` commit with `npx plugin-kit release <version>`. `.github/workflows/release.yml` calls `reusable-plugin-release.yml`, producing the npm tarball, `conformance.json`, and `SHA256SUMS` as GitHub Release assets.
