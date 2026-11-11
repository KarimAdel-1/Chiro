import { eq } from "drizzle-orm";
import type { UserScope } from "../context";
import { users, type User } from "../schema";

export async function getSelf(scope: UserScope): Promise<User | null> {
  const [row] = await scope.tx.select().from(users).where(eq(users.id, scope.userId));
  return row ?? null;
}
