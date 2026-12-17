/**
 * Per-route page metadata: title, description, canonical URL and whether search engines should index
 * the page. index.html carries the home page's values for crawlers that do not run JavaScript;
 * applyRouteMeta keeps them in step with the route for the ones that do, and for link previews made
 * from a rendered page. public/sitemap.xml lists the indexable routes (a unit test keeps them equal).
 */

export const SITE_URL = "https://curlcraftassured.vercel.app";
export const SITE_NAME = "Curl Craft Assured";

export interface RouteMeta {
  title: string;
  description: string;
  /** False for pages that only work with state carried from another page, and for the 404 page. */
  indexable: boolean;
}

const DEFAULT_DESCRIPTION =
  "Turn cURL commands into ready-to-run API tests for REST Assured, Java HttpClient, Playwright and pytest. Free, and it runs in your browser: nothing leaves the page.";

export const ROUTE_META: Readonly<Record<string, RouteMeta>> = {
  "/": {
    title: `${SITE_NAME}: cURL to API test code`,
    description: DEFAULT_DESCRIPTION,
    indexable: true,
  },
  "/playground": {
    title: `Playground | ${SITE_NAME}`,
    description:
      "Paste one or more cURL commands, or import a Postman collection or OpenAPI file, and open them in a visual editor.",
    indexable: true,
  },
  "/docs": {
    title: `Documentation | ${SITE_NAME}`,
    description:
      "How to turn cURL commands into API tests with Curl Craft Assured: the editor, the five test targets, secrets, batches and imports.",
    indexable: true,
  },
  "/feedback": {
    title: `Feedback | ${SITE_NAME}`,
    description:
      "Report a problem or suggest a feature for Curl Craft Assured. Your message opens as a GitHub issue for you to submit.",
    indexable: true,
  },
  "/editor": {
    title: `Editor | ${SITE_NAME}`,
    description: DEFAULT_DESCRIPTION,
    indexable: false,
  },
  "/batch-editor": {
    title: `Batch Editor | ${SITE_NAME}`,
    description: DEFAULT_DESCRIPTION,
    indexable: false,
  },
};

export const NOT_FOUND_META: RouteMeta = {
  title: `Page not found | ${SITE_NAME}`,
  description: DEFAULT_DESCRIPTION,
  indexable: false,
};

/** The route key for a path: trailing slashes dropped, except for "/". */
export const normalisePath = (pathname: string): string =>
  pathname.length > 1 ? pathname.replace(/\/+$/, "") || "/" : pathname;

export function metaForPath(pathname: string): RouteMeta {
  return ROUTE_META[normalisePath(pathname)] ?? NOT_FOUND_META;
}

/** Paths that belong in the sitemap, in the order they appear there. */
export const SITEMAP_PATHS: readonly string[] = Object.keys(ROUTE_META).filter(
  (path) => ROUTE_META[path]!.indexable
);

export const canonicalUrl = (path: string): string => `${SITE_URL}${path === "/" ? "/" : path}`;

function upsertMeta(doc: Document, attr: "name" | "property", key: string, content: string): void {
  let el = doc.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = doc.createElement("meta");
    el.setAttribute(attr, key);
    doc.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

/** Sets the title, description, canonical link, social tags and robots tag for `pathname`. */
export function applyRouteMeta(pathname: string, doc: Document = document): void {
  const meta = metaForPath(pathname);
  const path = normalisePath(pathname);
  doc.title = meta.title;
  upsertMeta(doc, "name", "description", meta.description);
  upsertMeta(doc, "property", "og:title", meta.title);
  upsertMeta(doc, "property", "og:description", meta.description);
  upsertMeta(doc, "name", "twitter:title", meta.title);
  upsertMeta(doc, "name", "twitter:description", meta.description);

  let canonical = doc.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  const robots = doc.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
  if (meta.indexable) {
    const url = canonicalUrl(path);
    if (!canonical) {
      canonical = doc.createElement("link");
      canonical.rel = "canonical";
      doc.head.appendChild(canonical);
    }
    canonical.href = url;
    upsertMeta(doc, "property", "og:url", url);
    robots?.remove();
  } else {
    // A page that is not indexed has no canonical URL of its own.
    canonical?.remove();
    upsertMeta(doc, "name", "robots", "noindex");
  }
}
