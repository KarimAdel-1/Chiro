import type { TestProject } from "vitest/node";
import { startTestDatabase, type TestDatabaseUrls } from "./embedded";

declare module "vitest" {
  export interface ProvidedContext {
    db: TestDatabaseUrls;
  }
}

/** Vitest globalSetup: one migrated database for the whole integration run. */
export default async function setup(project: TestProject) {
  const { urls, stop } = await startTestDatabase();
  project.provide("db", urls);
  return async () => {
    await stop();
  };
}
