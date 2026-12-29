import type { SuiteDesign } from "@/types/design";

/** A suite with nothing designed yet. */
export const emptySuite = (name = ""): SuiteDesign => ({
  name,
  flows: [],
  environments: [{ name: "default", values: {} }],
  hosts: {},
  badValueStatus: [400, 422],
  framework: {
    location: "",
    baseClass: "",
    client: "",
    fixtures: "",
    setsBaseUrl: false,
    addsCredentials: false,
    namePattern: "{name}",
  },
});
