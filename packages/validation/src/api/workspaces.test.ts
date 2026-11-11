import { describe, expect, it } from "vitest";
import { CreateWorkspaceInput, slugify } from "./workspaces";

describe("slugify", () => {
  it("makes URL-safe lowercase slugs", () => {
    expect(slugify("Northwind Recruiting")).toBe("northwind-recruiting");
    expect(slugify("  Café & Co.  ")).toBe("cafe-co");
    expect(slugify("A---B")).toBe("a-b");
  });

  it("caps length without a trailing hyphen", () => {
    const slug = slugify("x".repeat(39) + " yz");
    expect(slug.length).toBeLessThanOrEqual(40);
    expect(slug.endsWith("-")).toBe(false);
  });

  it("never returns a reserved or too-short slug", () => {
    expect(slugify("New")).toBe("workspace-new");
    expect(slugify("Settings")).toBe("workspace-settings");
    expect(slugify("!!!")).toBe("workspace");
    expect(slugify("a")).toBe("workspace-a");
  });
});

describe("CreateWorkspaceInput", () => {
  it("trims and bounds the name", () => {
    expect(CreateWorkspaceInput.parse({ name: "  Acme  " })).toEqual({ name: "Acme" });
    expect(CreateWorkspaceInput.safeParse({ name: " a " }).success).toBe(false);
    expect(CreateWorkspaceInput.safeParse({ name: "x".repeat(81) }).success).toBe(false);
  });
});
