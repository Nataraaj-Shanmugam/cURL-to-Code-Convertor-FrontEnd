/** What this suite knows about the variables of a collection, to read a new version of that collection with. */
import type { SuiteDesign } from "@/types/design";
import type { PostmanCollection, PostmanEnvironment } from "@/types/import";
import { collectionId } from "@/lib/parsers/postmanParser";

/**
 * The environments this suite can have read the collection with, the likeliest first: those that came with it, or
 * none. A copy of a collection has an id of its own, so for one that is not known here those of the others follow.
 * Which it was shows in how well the requests fit.
 */
export function ownEnvironments(
  suite: SuiteDesign,
  collection: PostmanCollection
): PostmanEnvironment[] {
  const all = suite.collections ?? {};
  const own = all[collectionId(collection)];
  const environment = (values: Record<string, string>): PostmanEnvironment => ({
    name: "",
    values: Object.entries(values).map(([key, value]) => ({ key, value })),
  });
  return own
    ? [...Object.values(own).map(environment), environment({})]
    : [
        environment({}),
        ...Object.values(all).flatMap((one) => Object.values(one).map(environment)),
      ];
}
