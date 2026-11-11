import { describe, expect, it, vi } from "vitest";
import { TestAuthService, testAuthHeaders } from "./test-auth-service";

// service.ts reads env and Better Auth lazily; stub them so the selection logic is testable alone.
vi.mock("../env", () => ({ getEnv: () => ({ NODE_ENV: "test" }) }));
vi.mock("./better-auth", () => ({ getBetterAuth: () => ({}) }));

describe("TestAuthService (Req 4.6)", () => {
  it("cannot be constructed outside NODE_ENV=test", () => {
    expect(() => new TestAuthService("production")).toThrow(/NODE_ENV=test/);
    expect(() => new TestAuthService("development")).toThrow(/NODE_ENV=test/);
    expect(() => new TestAuthService("")).toThrow(/NODE_ENV=test/);
  });

  it("reads the session from the test header, or returns null", async () => {
    const auth = new TestAuthService("test");
    const signedIn = new Request("http://test/", {
      headers: testAuthHeaders({ authProviderId: "p1", email: "a@test.dev" }),
    });
    await expect(auth.getSession(signedIn)).resolves.toMatchObject({
      authProviderId: "p1",
      email: "a@test.dev",
      emailVerified: true,
    });
    await expect(auth.getSession(new Request("http://test/"))).resolves.toBeNull();
  });
});

describe("auth service selection", () => {
  it("uses the test service only under NODE_ENV=test", async () => {
    const { selectAuthService } = await import("./service");
    expect(selectAuthService("test")).toBeInstanceOf(TestAuthService);
    expect(selectAuthService("production")).not.toBeInstanceOf(TestAuthService);
    expect(selectAuthService("development")).not.toBeInstanceOf(TestAuthService);
  });

  it("refuses to start production with the test service", async () => {
    const { assertAuthConfiguration } = await import("./service");
    const fake = new TestAuthService("test");
    expect(() => assertAuthConfiguration("production", fake)).toThrow(/Refusing to start/);
    expect(() => assertAuthConfiguration("test", fake)).not.toThrow();
  });
});
