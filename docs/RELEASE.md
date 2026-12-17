# Release runbook

From 3.1, Curl Craft Assured is one static deployment on Vercel. Parsing, code generation and batch
generation run in the browser, so there is no back end to release first and no API contract to keep
compatible.

## 0. Before you start

- CI is green on the release commit (`verify`, `e2e` and `perf-bundle` jobs).
- The release has been tried on the frontend's preprod deployment.
- `npm run check:docs` passes.

## 1. Release

A push to the **`preprod`** branch builds a preview deployment, served at
`curlcraftassured-preprod.vercel.app`. The live site changes only when that deployment is promoted to
Production in Vercel. The build needs no environment variables.

1. **Merge into preprod.** Merge the release branch (for 3.1, `release/3.1.0`) into `preprod` with a merge
   commit titled `take release/3.1.0`. Vercel builds it as the preprod preview.
2. **Verify.** On the new deployment: a cURL parses in the Playground, the editor opens, single and batch
   code generation work (batch can be stopped), Feedback opens a prefilled GitHub issue after its preview,
   the browser's network panel shows no calls to another host, `/docs` opens from the Home page's
   Documentation button, and `/robots.txt` and `/sitemap.xml` load. On a preview deployment, the Vercel
   toolbar still loads (the Content Security Policy now allows only its own hosts).
3. **Promote.** In Vercel, promote the verified preprod deployment to Production.
4. **Merge into master.** Once verified, merge the same release into `master` with a merge commit titled
   `take release/3.1.0`.

## 2. One-time clean-up after 3.1 is live

These steps change hosting, so they are done by hand, by the owner, once 3.1 has been verified:

- **Vercel:** remove the `VITE_CURL_CRAFT_API_*` environment variables from the Production and Preview
  scopes. 3.1 reads none of them.
- **Render:** suspend the PreProd and Production back-end services once no deployment still calls them
  (a rollback to 3.0 would need them, so keep them until 3.1 has run for a while).
- **Back-end repository:** add a note to its README that the app no longer uses it from 3.1.

## 3. Rollback

In Vercel, open the previous production deployment and promote it to Production. This is instant and needs
no rebuild. Confirm the old app loads and parses a cURL. A rollback to 3.0 needs the Render back end
running and the Vercel environment variables it reads, so roll back before the clean-up in step 2.

Then note the rolled-back commit and the reason, and open a fix PR against the release branch.
