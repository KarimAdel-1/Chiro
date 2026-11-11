import type { MetadataRoute } from "next";
import { PRODUCTS } from "@/lib/content/products";
import { SOLUTIONS } from "@/lib/content/solutions";

const PAGES = [
  "",
  "/product",
  ...PRODUCTS.map((p) => `/product/${p.slug}`),
  "/solutions",
  ...SOLUTIONS.map((s) => `/solutions/${s.slug}`),
  "/security",
  "/pricing",
  "/faq",
  "/about",
  "/contact",
  "/privacy",
  "/terms",
];

export default function sitemap(): MetadataRoute.Sitemap {
  const base = process.env.APP_URL ?? "http://localhost:3000";
  return PAGES.map((p) => ({
    url: `${base}${p}`,
    changeFrequency: "monthly",
    priority: p === "" ? 1 : 0.6,
  }));
}
