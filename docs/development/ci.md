# CI

Every pull request runs `.github/workflows/ci.yml`:

- **`plugin`:** calls `we-the-rebel-alliance/.github` reusable plugin CI (`lint`, `typecheck`, the committed `dist/` check, the unit suite, `plugin-kit check`, `plugin-kit docs --check`, `mkdocs build --strict`, `actionlint`, and the OpenCode 2.6.7 install smoke test).
- **`suite`:** runs `npm run test:pack` and `npm run test:host` on Bun.
- **`brand`:** runs `node scripts/brand-guard.mjs`.
- **`repo-check`:** runs the organisation's repository standards checker from `we-the-rebel-alliance/.github`.
- **`ci`:** required branch-protection check aggregating all jobs.

A push to `master` also runs `.github/workflows/docs.yml`, which calls `reusable-docs-publish.yml` to build the site and publish it to GitHub Pages.

CI runs the offline unit, pack and synthetic host suites only. `test/unit/synthetic-fixture.test.ts` and `test/host/synthetic-fixture.test.ts` exercise the programmatic synthetic fixture and packed entry locally without running `plugin-kit check`, the pinned conformance worker, a real engine, a provider or a model; restricted native, network, marketplace, package, registry, script and runtime-provisioning routes remain refused residual evidence. Live proof tests are marked skipped when no verified pinned `pe` installation exists and are not invoked by the default workflow, so CI makes no real engine or host qualification claim and `tested` stays empty.
