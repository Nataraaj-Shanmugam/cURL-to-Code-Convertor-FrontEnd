/** "Payments API" → payments-api.curlcraft.json: the suite's own file, saved beside the tests. */
export const suiteFileName = (name: string): string =>
  `${
    (name || "api-tests")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "api-tests"
  }.curlcraft.json`;
