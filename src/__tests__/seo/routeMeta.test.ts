import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ROUTE_META,
  SITEMAP_PATHS,
  SITE_URL,
  applyRouteMeta,
  canonicalUrl,
  metaForPath,
  normalisePath,
} from "@/lib/seo/routeMeta";

const root = (rel: string) => resolve(__dirname, "../../..", rel);
const head = () => document.head;
const meta = (key: string) =>
  head().querySelector(`meta[name="${key}"], meta[property="${key}"]`)?.getAttribute("content");
const canonical = () => head().querySelector<HTMLLinkElement>('link[rel="canonical"]');

afterEach(() => {
  head().innerHTML = "";
});

describe("route metadata", () => {
  it("normalises trailing slashes and falls back to the 404 page", () => {
    expect(normalisePath("/docs/")).toBe("/docs");
    expect(normalisePath("/")).toBe("/");
    expect(normalisePath("//")).toBe("/");
    expect(metaForPath("/docs/").title).toMatch(/^Documentation/);
    expect(metaForPath("/nope")).toMatchObject({
      indexable: false,
      title: expect.stringMatching(/^Page not found/),
    });
  });

  it("gives every route a distinct title and a description of search-result length", () => {
    const titles = Object.values(ROUTE_META).map((m) => m.title);
    expect(new Set(titles).size).toBe(titles.length);
    for (const m of Object.values(ROUTE_META)) {
      expect(m.description.length).toBeGreaterThan(50);
      expect(m.description.length).toBeLessThanOrEqual(170);
    }
  });

  it("sets title, description, canonical and social tags for an indexable page", () => {
    head().innerHTML = '<meta name="robots" content="noindex">';
    applyRouteMeta("/docs/");
    expect(document.title).toBe(ROUTE_META["/docs"]!.title);
    expect(meta("description")).toBe(ROUTE_META["/docs"]!.description);
    expect(meta("og:title")).toBe(ROUTE_META["/docs"]!.title);
    expect(meta("og:description")).toBe(ROUTE_META["/docs"]!.description);
    expect(meta("twitter:title")).toBe(ROUTE_META["/docs"]!.title);
    expect(meta("twitter:description")).toBe(ROUTE_META["/docs"]!.description);
    expect(canonical()?.href).toBe(`${SITE_URL}/docs`);
    expect(meta("og:url")).toBe(`${SITE_URL}/docs`);
    expect(meta("robots")).toBeUndefined();

    // Updates the same tags in place on the next route.
    applyRouteMeta("/");
    expect(canonical()?.href).toBe(`${SITE_URL}/`);
    expect(head().querySelectorAll('meta[name="description"]')).toHaveLength(1);
    expect(head().querySelectorAll('link[rel="canonical"]')).toHaveLength(1);
  });

  it("marks pages that need state, and unknown paths, as noindex with no canonical", () => {
    applyRouteMeta("/playground");
    expect(canonical()).not.toBeNull();
    for (const path of ["/editor", "/batch-editor", "/nope"]) {
      applyRouteMeta(path);
      expect(meta("robots")).toBe("noindex");
      expect(canonical()).toBeNull();
    }
  });

  it("builds canonical URLs on the production origin", () => {
    expect(canonicalUrl("/")).toBe(`${SITE_URL}/`);
    expect(canonicalUrl("/playground")).toBe(`${SITE_URL}/playground`);
  });
});

describe("sitemap and robots.txt", () => {
  const sitemap = readFileSync(root("public/sitemap.xml"), "utf8");
  const robots = readFileSync(root("public/robots.txt"), "utf8");

  it("lists exactly the indexable routes", () => {
    const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual(SITEMAP_PATHS.map(canonicalUrl));
    expect(SITEMAP_PATHS).not.toContain("/editor");
  });

  it("points robots.txt at the sitemap and blocks nothing", () => {
    expect(robots).toContain(`Sitemap: ${SITE_URL}/sitemap.xml`);
    expect(robots).toMatch(/^Disallow:\s*$/m);
  });
});
