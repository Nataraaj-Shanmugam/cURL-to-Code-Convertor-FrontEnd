# Release runbook

From 3.1, Curl Craft Assured is one static deployment on Vercel. Parsing, code generation and batch
generation run in the browser, so there is no back end to release first and no API contract to keep
compatible.

## 0. Before you start

- CI is green on the release commit (`verify`, `e2e`, `perf-bundle` and `generated-code` jobs).
- Every change in the release has been reviewed and merged into its release branch.
- `npm run check:docs` passes.
- `package.json` has the next version after `master`'s: a minor bump for features (3.0.0 to 3.1.0), a
  patch bump for fixes only.

## 1. Release

A push to the **`preprod`** branch builds a preview deployment, served at
`curlcraftassured-preprod.vercel.app`. Vercel's production branch is `master`, but its automatic builds
(and those of feature branches) are skipped in the Vercel project settings, so a merge never changes the
live site: it changes only when the verified preprod deployment is promoted to Production in Vercel. The
build needs no environment variables.

1. **Merge into preprod.** Merge the release branch (for example `release/3.2.0`) into `preprod` through a
   pull request, with a merge commit titled `take <release branch>`. Vercel builds it as the preprod
   preview.
2. **Verify.** On the new deployment: a cURL parses in the Playground, the editor opens, single and batch
   code generation work (batch can be stopped), Feedback opens a prefilled GitHub issue after its preview,
   the browser's network panel shows no calls to another host, `/docs` opens from the Home page's
   Documentation button, and `/robots.txt` and `/sitemap.xml` load. On Home, How It Works turns by itself
   and Powerful Features moves through its features; both stop with Pause and stay still with reduced
   motion. On a preview deployment, the Vercel toolbar still loads (the Content Security Policy allows only
   its own hosts). Fix anything that fails on the release branch and merge it into `preprod` again, so
   nothing has to be fixed on `master` later.
3. **Merge into master.** Open one pull request from `preprod` into `master` and squash-merge it, so the
   release is one commit on `master`, titled `Curl Craft Assured <version>` (for example
   `Curl Craft Assured 3.1.0`). This does not start a build. Afterwards merge `master` back into
   `preprod` (no content change), so the next release pull request shows only new commits.
4. **Promote.** In Vercel, promote the verified preprod deployment to Production. Vercel rebuilds it for
   Production; step 5 checks that build.
5. **Check the live site.** Parse a cURL and generate code on https://curlcraftassured.vercel.app, and check
   that the page source has the Content-Security-Policy meta tag (production builds only).

## 2. One-time clean-up once 3.1 or later is live

These steps change hosting, so they are done by hand, by the owner, once the first release from 3.1 on has been verified live:

- **Vercel:** remove the `VITE_CURL_CRAFT_API_*` environment variables from the Production and Preview
  scopes. 3.1 reads none of them.
- **Render:** suspend the PreProd and Production back-end services once no deployment still calls them
  (a rollback to 3.0 would need them, so keep them until 3.1 has run for a while).
- **Back-end repository:** add a note to its README that the app no longer uses it from 3.1.

## 3. Rollback

In Vercel, open the previous production deployment and promote it to Production. This is instant and needs
no rebuild. Confirm the old app loads and parses a cURL. A rollback to 3.0 needs the Render back end
running and the Vercel environment variables it reads, so roll back before the clean-up in section 2.

Then note the rolled-back commit and the reason, and open a fix PR against the release branch.
