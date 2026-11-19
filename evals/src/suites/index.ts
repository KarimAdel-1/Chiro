import type { AnyEvalSuite } from "../types";
import {
  assessmentAnswersSuite,
  assessmentCriticSuite,
  assessmentCvSuite,
  assessmentFairnessSuite,
} from "./assessment";
import { copilotClaimsSuite, copilotSuggestSuite, practiceCandidateSuite } from "./copilot";
import { cvSuite } from "./cv";
import { interviewCoverageSuite } from "./interview-coverage";
import { interviewGuideSuite } from "./interview-guide";
import { interviewQuestionsSuite } from "./interview-questions";
import { rubricSuite } from "./rubric";
import { cvOcrSuite } from "./cv-ocr";
import { liveSafetySuite, safetySuite } from "./safety";

/** Every evaluation suite. Add one per agent as the agents arrive (planner, copilot, assessors…). */
export const SUITES: AnyEvalSuite[] = [
  safetySuite,
  liveSafetySuite,
  cvOcrSuite,
  rubricSuite,
  cvSuite,
  interviewCoverageSuite,
  interviewQuestionsSuite,
  interviewGuideSuite,
  // Spec 06 (task 4.4): the live copilot and the simulated candidate.
  copilotSuggestSuite,
  copilotClaimsSuite,
  practiceCandidateSuite,
  // Spec 03 (task 7): the post-interview agents, including communication fairness pairs.
  assessmentAnswersSuite,
  assessmentCvSuite,
  assessmentFairnessSuite,
  assessmentCriticSuite,
];
