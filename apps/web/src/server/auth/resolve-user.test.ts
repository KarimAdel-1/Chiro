import { describe, expect, it, vi } from "vitest";
import { resolveUser, type UpsertUser } from "./resolve-user";

const session = {
  authProviderId: "ba_123",
  email: "  Alex@Example.COM ",
  name: "  Alex Doe ",
  emailVerified: true,
};

describe("resolveUser", () => {
  it("upserts with a normalised email and trimmed name, and returns our user ID", async () => {
    const upsert = vi.fn<UpsertUser>().mockResolvedValue("8b1c4a9e-0000-4000-8000-000000000001");
    const user = await resolveUser(session, upsert);
    expect(upsert).toHaveBeenCalledWith({
      authProviderId: "ba_123",
      email: "alex@example.com",
      displayName: "Alex Doe",
    });
    expect(user).toEqual({
      id: "8b1c4a9e-0000-4000-8000-000000000001",
      authProviderId: "ba_123",
      email: "alex@example.com",
      name: "Alex Doe",
      emailVerified: true,
    });
  });

  it("treats a blank name as no name", async () => {
    const upsert = vi.fn<UpsertUser>().mockResolvedValue("id");
    const user = await resolveUser({ ...session, name: "   " }, upsert);
    expect(upsert.mock.calls[0]?.[0].displayName).toBeNull();
    expect(user.name).toBeNull();
  });

  it("rejects sessions without a provider ID or a valid email", async () => {
    const upsert = vi.fn<UpsertUser>();
    await expect(resolveUser({ ...session, authProviderId: " " }, upsert)).rejects.toThrow();
    await expect(resolveUser({ ...session, email: "not-an-email" }, upsert)).rejects.toThrow();
    expect(upsert).not.toHaveBeenCalled();
  });
});
