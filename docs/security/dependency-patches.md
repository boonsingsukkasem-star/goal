# Dependency security patches

## `image-size@1.2.1`

Metro 0.84.5 removed the dependency on `image-size@1.2.1`. The previous patch and audit
exceptions were retired with that upgrade. `pnpm test:security` rejects reintroducing the
affected version in the lockfile. `pnpm audit:prod` checks for both advisories.

- CVE-2025-71329 / GHSA-5p2g-fcmc-qvqq
- CVE-2025-71330 / GHSA-w3rx-r6r6-pgpr

## Overrides

- Expo Router uses the CommonJS API of `query-string@7.1.3`. The patch loads the default
  export of the fixed ESM decoder (`decode-uri-component@0.5.1`). Recheck deep links when
  upgrading Router. Remove the patch when Router no longer relies on the older decoder.
- Scope `css-select` to the SVG renderer and `minimatch` to Expo fingerprinting and Vercel
  Queues. The Expo SDK, native SVG module and other tools keep their own compatible versions.
- Nest's Express adapter uses the fixed Multer 2.x release. Vercel CLI config uses the same
  Zod release as the API.

- `js-yaml` is pinned to `5.4.1` with a separate compatible version for Orval.
- `uuid` is forced to `11.1.1`, the patched release for CVE-2026-41907.
