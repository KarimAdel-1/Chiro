import type { AnyEvalSuite } from "../types";
import { safetySuite } from "./safety";

/** Every evaluation suite. Add one per agent as the agents arrive (planner, copilot, assessors…). */
export const SUITES: AnyEvalSuite[] = [safetySuite];
