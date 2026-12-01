import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createDatabase,
  getWorkspace,
  listAuditEvents,
  insertDocument,
  listCandidateRows,
  listCompetencies,
  listDocuments,
  listMembers,
  listNotes,
  listPendingInvitations,
  listStageChanges,
  listRequirements,
  listRoles,
  listRubricVersions,
  listStages,
  getAnalysisPlan,
  getPlanForInterview,
  listInterviews,
  listParticipants,
  listPlanItems,
  schema,
  withWorkspace,
  insertPersona,
  startPracticeSession,
  getCaptureSettings,
  insertConsent,
  startInterviewSession,
  insertAssessment,
  insertKbChunk,
  insertKbDocument,
  QUESTION_BANK_SOURCE,
  getAssessmentDetail,
} from "@ii/database";
import { can, CV_MIME, type Permission } from "@ii/shared";
import { makePdf } from "@ii/shared/testing/cv-fixtures";
import { buildKey } from "@ii/storage";
import * as documentUrl from "@/app/api/v1/workspaces/[workspaceId]/candidates/[candidateId]/documents/[documentId]/url/route";
import * as documents from "@/app/api/v1/workspaces/[workspaceId]/candidates/[candidateId]/documents/route";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import * as assistant from "@/app/api/v1/workspaces/[workspaceId]/assistant/route";
import * as audit from "@/app/api/v1/workspaces/[workspaceId]/audit-events/route";
import * as invitation from "@/app/api/v1/workspaces/[workspaceId]/invitations/[invitationId]/route";
import * as notes from "@/app/api/v1/workspaces/[workspaceId]/applications/[applicationId]/notes/route";
import * as stageMove from "@/app/api/v1/workspaces/[workspaceId]/applications/[applicationId]/stage/route";
import * as applications from "@/app/api/v1/workspaces/[workspaceId]/applications/route";
import * as candidate from "@/app/api/v1/workspaces/[workspaceId]/candidates/[candidateId]/route";
import * as timeline from "@/app/api/v1/workspaces/[workspaceId]/candidates/[candidateId]/timeline/route";
import * as candidates from "@/app/api/v1/workspaces/[workspaceId]/candidates/route";
import * as invitations from "@/app/api/v1/workspaces/[workspaceId]/invitations/route";
import * as member from "@/app/api/v1/workspaces/[workspaceId]/members/[membershipId]/route";
import * as members from "@/app/api/v1/workspaces/[workspaceId]/members/route";
import * as stages from "@/app/api/v1/workspaces/[workspaceId]/pipeline-stages/route";
import * as requirements from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/requirements/route";
import * as role from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/route";
import * as draftWithAi from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/rubric/draft-with-ai/route";
import * as rubric from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/rubric/route";
import * as profileReview from "@/app/api/v1/workspaces/[workspaceId]/candidates/[candidateId]/profile/route";
import * as publish from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/rubric/versions/[versionId]/publish/route";
import * as rubricVersion from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/rubric/versions/[versionId]/route";
import * as rubricVersions from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/rubric/versions/route";
import * as roles from "@/app/api/v1/workspaces/[workspaceId]/roles/route";
import * as workspace from "@/app/api/v1/workspaces/[workspaceId]/route";
import type { RouteHandler } from "@/server/api/with-api";
import { setMailerForTests } from "@/server/email";
import { MemoryMailer } from "@/server/email/mailer";
import * as cvAnalysis from "@/app/api/v1/workspaces/[workspaceId]/applications/[applicationId]/cv-analysis/route";
import * as interviewCancel from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/cancel/route";
import * as interviewCv from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/cv/route";
import * as planGenerate from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/plan/generate/route";
import * as planItem from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/plan/items/[itemId]/route";
import * as planItems from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/plan/items/route";
import * as planOrder from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/plan/order/route";
import * as plan from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/plan/route";
import * as planTemplates from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/plan/templates/route";
import * as interview from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/route";
import * as interviews from "@/app/api/v1/workspaces/[workspaceId]/interviews/route";
import * as captureSettings from "@/app/api/v1/workspaces/[workspaceId]/capture-settings/route";
import * as workspacePolicy from "@/app/api/v1/workspaces/[workspaceId]/policy/route";
import * as rolePolicy from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/policy/route";
import * as bankAnswers from "@/app/api/v1/workspaces/[workspaceId]/question-bank/answers/route";
import * as bankQuestions from "@/app/api/v1/workspaces/[workspaceId]/question-bank/route";
import * as reportPdf from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/report-pdf/route";
import * as bankQuestion from "@/app/api/v1/workspaces/[workspaceId]/question-bank/[questionId]/route";
import * as sessionAssessment from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/assessment/route";
import * as answerVerdict from "@/app/api/v1/workspaces/[workspaceId]/assessments/[assessmentId]/answers/[answerId]/route";
import * as ratingOpen from "@/app/api/v1/workspaces/[workspaceId]/assessments/[assessmentId]/ratings/[ratingId]/open/route";
import * as ratingConfirm from "@/app/api/v1/workspaces/[workspaceId]/assessments/[assessmentId]/ratings/[ratingId]/route";
import * as ratingsAcceptAll from "@/app/api/v1/workspaces/[workspaceId]/assessments/[assessmentId]/ratings/accept-all/route";
import * as policyCheck from "@/app/api/v1/workspaces/[workspaceId]/assessments/[assessmentId]/policy-checks/[checkId]/route";
import * as reportEdit from "@/app/api/v1/workspaces/[workspaceId]/assessments/[assessmentId]/report/route";
import * as reportApprove from "@/app/api/v1/workspaces/[workspaceId]/assessments/[assessmentId]/report/approve/route";
import * as roleComparison from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/comparison/route";
import * as applicationScore from "@/app/api/v1/workspaces/[workspaceId]/applications/[applicationId]/score/route";
import * as desktopInterviews from "@/app/api/v1/workspaces/[workspaceId]/desktop/interviews/route";
import * as briefing from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/briefing/route";
import * as consents from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/consents/route";
import * as startSession from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/sessions/route";
import * as sessionTranscript from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/transcript/route";
import * as sessionPlayback from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/playback-url/route";
import * as sessionGet from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/route";
import * as sessionToken from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/stt-token/route";
import * as sessionEvents from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/events/route";
import * as sessionEnd from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/end/route";
import * as sessionRecord from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/record/route";
import * as sessionRetry from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/retry/route";
import * as mediaState from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/media/[channel]/route";
import * as mediaChunks from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/media/[channel]/chunks/route";
import * as mediaComplete from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/media/[channel]/complete/route";
import * as practicePersonas from "@/app/api/v1/workspaces/[workspaceId]/practice/personas/route";
import * as practiceSessions from "@/app/api/v1/workspaces/[workspaceId]/practice-sessions/route";
import * as practiceSession from "@/app/api/v1/workspaces/[workspaceId]/practice-sessions/[sessionId]/route";
import * as practiceEnd from "@/app/api/v1/workspaces/[workspaceId]/practice-sessions/[sessionId]/end/route";
import * as practiceToken from "@/app/api/v1/workspaces/[workspaceId]/practice-sessions/[sessionId]/stt-token/route";
import { call, makeWorkspace, newUser, type TestUser, type WorkspaceFixture } from "./helpers";
import { makeCandidate, makeRole, scheduleAs } from "./interview-fixtures";

/**
 * Task 7 / Req 8.5: tenant isolation for EVERY workspace-scoped endpoint.
 *  - a member of A using B's IDs gets 404 and B is unchanged;
 *  - a member of A using A's workspace with B's resource IDs gets 404 and B is unchanged;
 *  - a non-member gets 404;
 *  - a member of B without the permission gets 403.
 */

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 4 });

let A: WorkspaceFixture;
let B: WorkspaceFixture;
let bInvitationId: string;
let bRoleId: string;
let bVersionId: string;
let bCandidateId: string;
let bApplicationId: string;
let bStageId: string;
let bDocumentId: string;
// Spec 05: B's interview (on a role with a published rubric), its plan item and requirement, and
// A's own application and interview (for B's IDs sent inside the body of A's requests).
let bInterviewApplicationId: string;
let bInterviewId: string;
let bItemId: string;
let bInterviewRequirementId: string;
let aApplicationId: string;
let aInterviewId: string;
// Spec 06: B's persona and B's owner's practice session.
let bPersonaId: string;
let bPracticeId: string;
// B's live interview session (B's assigned interviewer) and its consent.
let bSessionId: string;
let bConsentId: string;
// Spec 03: B's assessment of that session and one of each of its parts.
let bAssessmentId: string;
let bAnswerId: string;
let bRatingId: string;
let bCheckId: string;
let bQuestionId: string;

type Ids = {
  workspaceId: string;
  membershipId: string;
  invitationId: string;
  roleId: string;
  versionId: string;
  candidateId: string;
  applicationId: string;
  stageId: string;
  documentId: string;
  interviewApplicationId: string;
  interviewId: string;
  itemId: string;
  interviewRequirementId: string;
  /** B's interviewer (a user ID), for "B's ID inside the body". */
  interviewerUserId: string;
  /** A's own application and interview: always A's, whatever workspace the request names. */
  aApplicationId: string;
  aInterviewId: string;
  personaId: string;
  practiceId: string;
  sessionId: string;
  consentId: string;
  assessmentId: string;
  answerId: string;
  ratingId: string;
  checkId: string;
  /** A question in the written question bank of B. */
  questionId: string;
};

const competency = (name: string) => ({
  name,
  anchors: { below: "b", partially_meets: "p", meets: "m", exceeds: "e" },
});

type Endpoint = {
  /** Route file (relative to app/api/v1) and method: used to prove the table is complete. */
  route: string;
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  handler: RouteHandler;
  permission: Permission;
  params: (ids: Ids) => Record<string, string>;
  body?: (ids: Ids) => unknown;
  /** Uses resource IDs beyond the workspace (so "A's workspace + B's resource" applies). */
  hasResource?: boolean;
  /** Extra request headers (raw-body uploads set their content type here). */
  headers?: Record<string, string>;
  /** Request path with a query string (routes whose input travels in the query). */
  path?: string | ((ids: Ids) => string);
};

const later = () => new Date(Date.now() + 2 * 86_400_000).toISOString();

const endpoints: Endpoint[] = [
  // Spec 03: the post-interview review.
  {
    route: "workspaces/[workspaceId]/sessions/[sessionId]/assessment/route.ts",
    method: "GET",
    handler: sessionAssessment.GET,
    permission: "assessments.read",
    params: (i) => ({ workspaceId: i.workspaceId, sessionId: i.sessionId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/sessions/[sessionId]/assessment/route.ts",
    method: "POST",
    handler: sessionAssessment.POST,
    permission: "assessments.review",
    params: (i) => ({ workspaceId: i.workspaceId, sessionId: i.sessionId }),
    body: () => ({ discardReview: true }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/assessments/[assessmentId]/answers/[answerId]/route.ts",
    method: "PATCH",
    handler: answerVerdict.PATCH,
    permission: "assessments.review",
    params: (i) => ({
      workspaceId: i.workspaceId,
      assessmentId: i.assessmentId,
      answerId: i.answerId,
    }),
    body: () => ({ verdict: "incorrect" }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/assessments/[assessmentId]/ratings/[ratingId]/open/route.ts",
    method: "POST",
    handler: ratingOpen.POST,
    permission: "assessments.review",
    params: (i) => ({
      workspaceId: i.workspaceId,
      assessmentId: i.assessmentId,
      ratingId: i.ratingId,
    }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/assessments/[assessmentId]/ratings/[ratingId]/route.ts",
    method: "PATCH",
    handler: ratingConfirm.PATCH,
    permission: "assessments.review",
    params: (i) => ({
      workspaceId: i.workspaceId,
      assessmentId: i.assessmentId,
      ratingId: i.ratingId,
    }),
    body: () => ({ level: "below", reason: "Changed in another workspace" }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/assessments/[assessmentId]/ratings/accept-all/route.ts",
    method: "POST",
    handler: ratingsAcceptAll.POST,
    permission: "assessments.review",
    params: (i) => ({ workspaceId: i.workspaceId, assessmentId: i.assessmentId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/assessments/[assessmentId]/policy-checks/[checkId]/route.ts",
    method: "PATCH",
    handler: policyCheck.PATCH,
    permission: "assessments.review",
    params: (i) => ({
      workspaceId: i.workspaceId,
      assessmentId: i.assessmentId,
      checkId: i.checkId,
    }),
    body: () => ({ result: "not_met" }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/assessments/[assessmentId]/report/route.ts",
    method: "PUT",
    handler: reportEdit.PUT,
    permission: "assessments.review",
    params: (i) => ({ workspaceId: i.workspaceId, assessmentId: i.assessmentId }),
    body: () => ({
      sections: { summary: "Changed", strengths: [], concerns: [], jobFit: [], openQuestions: [] },
      revision: 1,
    }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/assessments/[assessmentId]/report/approve/route.ts",
    method: "POST",
    handler: reportApprove.POST,
    permission: "assessments.review",
    params: (i) => ({ workspaceId: i.workspaceId, assessmentId: i.assessmentId }),
    body: () => ({ revision: 1 }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/applications/[applicationId]/score/route.ts",
    method: "GET",
    handler: applicationScore.GET,
    permission: "candidates.read",
    params: (i) => ({ workspaceId: i.workspaceId, applicationId: i.applicationId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/roles/[roleId]/comparison/route.ts",
    method: "GET",
    handler: roleComparison.GET,
    permission: "candidates.read",
    params: (i) => ({ workspaceId: i.workspaceId, roleId: i.roleId }),
    path: (i) =>
      `/api/v1/workspaces/${i.workspaceId}/roles/${i.roleId}/comparison?apps=${i.applicationId},${i.interviewApplicationId}`,
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/roles/[roleId]/comparison/route.ts",
    method: "POST",
    handler: roleComparison.POST,
    permission: "candidates.read",
    params: (i) => ({ workspaceId: i.workspaceId, roleId: i.roleId }),
    body: (i) => ({ applicationIds: [i.applicationId, i.interviewApplicationId] }),
    hasResource: true,
  },
  // ADR-034: Ask Copilot answers from the workspace's data.
  {
    route: "workspaces/[workspaceId]/assistant/route.ts",
    method: "POST",
    handler: assistant.POST,
    permission: "candidates.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
    body: () => ({ messages: [{ from: "you", text: "Who is waiting for a review?" }] }),
  },
  // Spec 03: hiring policy (workspace and role) and question-bank answers.
  {
    route: "workspaces/[workspaceId]/policy/route.ts",
    method: "GET",
    handler: workspacePolicy.GET,
    permission: "workspace.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
  {
    route: "workspaces/[workspaceId]/policy/route.ts",
    method: "PUT",
    handler: workspacePolicy.PUT,
    permission: "workspace.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
    body: () => ({
      coverageThreshold: 0.6,
      knockOuts: [],
      languages: [],
      rules: [],
      recruitersCanEdit: false,
      baseVersion: 0,
    }),
  },
  {
    route: "workspaces/[workspaceId]/roles/[roleId]/policy/route.ts",
    method: "GET",
    handler: rolePolicy.GET,
    permission: "roles.read",
    params: (i) => ({ workspaceId: i.workspaceId, roleId: i.roleId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/roles/[roleId]/policy/route.ts",
    method: "PUT",
    handler: rolePolicy.PUT,
    permission: "roles.read",
    params: (i) => ({ workspaceId: i.workspaceId, roleId: i.roleId }),
    body: () => ({
      weights: {},
      mustHaves: null,
      knockOuts: [],
      languages: [],
      rules: [],
      baseVersion: 0,
    }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/question-bank/answers/route.ts",
    method: "GET",
    handler: bankAnswers.GET,
    permission: "workspace.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
  {
    route: "workspaces/[workspaceId]/question-bank/answers/route.ts",
    method: "PUT",
    handler: bankAnswers.PUT,
    permission: "workspace.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
    // B's ID inside the body: never a question bank of the workspace the request names.
    body: (i) => ({ kbDocumentId: i.documentId, chunkRef: "q1", keyPoints: ["A point"] }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/question-bank/route.ts",
    method: "GET",
    handler: bankQuestions.GET,
    permission: "workspace.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
  {
    route: "workspaces/[workspaceId]/question-bank/route.ts",
    method: "POST",
    handler: bankQuestions.POST,
    permission: "workspace.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
    body: () => ({ text: "How do you size a cache?", keyPoints: ["Hit rate"] }),
  },
  {
    route: "workspaces/[workspaceId]/question-bank/[questionId]/route.ts",
    method: "PATCH",
    handler: bankQuestion.PATCH,
    permission: "workspace.read",
    params: (i) => ({ workspaceId: i.workspaceId, questionId: i.questionId }),
    body: () => ({ text: "Changed by another workspace", keyPoints: [] }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/question-bank/[questionId]/route.ts",
    method: "DELETE",
    handler: bankQuestion.DELETE,
    permission: "workspace.read",
    params: (i) => ({ workspaceId: i.workspaceId, questionId: i.questionId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/interviews/[interviewId]/report-pdf/route.ts",
    method: "GET",
    handler: reportPdf.GET,
    permission: "assessments.read",
    params: (i) => ({ workspaceId: i.workspaceId, interviewId: i.interviewId }),
    hasResource: true,
  },
  // Spec 06: capture settings, the desktop list and briefing, consent, sessions and uploads.
  {
    route: "workspaces/[workspaceId]/capture-settings/route.ts",
    method: "GET",
    handler: captureSettings.GET,
    permission: "workspace.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
  {
    route: "workspaces/[workspaceId]/capture-settings/route.ts",
    method: "PUT",
    handler: captureSettings.PUT,
    permission: "capture_settings.manage",
    params: (i) => ({ workspaceId: i.workspaceId }),
    body: () => ({
      noticeText: "x",
      readAloudScript: "x",
      invitationLine: "x",
      consentMode: "notice_only",
      recordingEnabled: false,
      recordingRetentionDays: 1,
      transcriptRetentionDays: 1,
      practiceRetentionDays: 1,
      practiceSessionCapUsd: 0,
      practiceDailyCapUsd: 0,
      liveMinutesQuotaMonth: null,
      sessionMaxMinutes: 10,
    }),
  },
  {
    route: "workspaces/[workspaceId]/desktop/interviews/route.ts",
    method: "GET",
    handler: desktopInterviews.GET,
    permission: "sessions.run",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
  {
    route: "workspaces/[workspaceId]/interviews/[interviewId]/briefing/route.ts",
    method: "GET",
    handler: briefing.GET,
    permission: "sessions.run",
    params: (i) => ({ workspaceId: i.workspaceId, interviewId: i.interviewId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/interviews/[interviewId]/consents/route.ts",
    method: "POST",
    handler: consents.POST,
    permission: "sessions.run",
    params: (i) => ({ workspaceId: i.workspaceId, interviewId: i.interviewId }),
    body: (i) => ({
      noticeVersionId: i.consentId,
      outcome: "declined",
      candidateAgreement: "declined",
    }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/interviews/[interviewId]/sessions/route.ts",
    method: "POST",
    handler: startSession.POST,
    permission: "sessions.run",
    params: (i) => ({ workspaceId: i.workspaceId, interviewId: i.interviewId }),
    body: (i) => ({
      consentId: i.consentId,
      captureMode: "video_call",
      appVersion: "0.1.0",
      device: { os: "win32", arch: "x64" },
    }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/sessions/[sessionId]/transcript/route.ts",
    method: "GET",
    handler: sessionTranscript.GET,
    permission: "recordings.play",
    params: (i) => ({ workspaceId: i.workspaceId, sessionId: i.sessionId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/sessions/[sessionId]/playback-url/route.ts",
    method: "POST",
    handler: sessionPlayback.POST,
    permission: "recordings.play",
    params: (i) => ({ workspaceId: i.workspaceId, sessionId: i.sessionId }),
    body: () => ({ channel: "mic" }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/sessions/[sessionId]/route.ts",
    method: "GET",
    handler: sessionGet.GET,
    permission: "sessions.read",
    params: (i) => ({ workspaceId: i.workspaceId, sessionId: i.sessionId }),
    hasResource: true,
  },
  ...(
    [
      ["stt-token", sessionToken.POST, () => ({ channel: "mic" })],
      ["events", sessionEvents.POST, () => ({ events: [{ seq: 99, atMs: 1, type: "paused" }] })],
      ["end", sessionEnd.POST, () => ({})],
      ["retry", sessionRetry.POST, () => ({})],
    ] as const
  ).map(([name, handler, body]): Endpoint => ({
    route: `workspaces/[workspaceId]/sessions/[sessionId]/${name}/route.ts`,
    method: "POST",
    handler,
    permission: "sessions.run",
    params: (i) => ({ workspaceId: i.workspaceId, sessionId: i.sessionId }),
    body,
    hasResource: true,
  })),
  {
    route: "workspaces/[workspaceId]/sessions/[sessionId]/record/route.ts",
    method: "POST",
    handler: sessionRecord.POST,
    permission: "sessions.run",
    params: (i) => ({ workspaceId: i.workspaceId, sessionId: i.sessionId }),
    body: (i) => ({
      consentId: i.consentId,
      startedAt: new Date().toISOString(),
      endedAt: new Date().toISOString(),
      durationMs: 1,
      captureMode: "video_call",
      pauses: [],
      reconnects: 0,
      audioQuality: { warnings: 0, codes: [] },
      screenShareWarningAcknowledged: null,
      questionsAsked: 0,
      finalCoverage: [],
      flags: 0,
      notes: 0,
      appVersion: "0.1.0",
    }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/sessions/[sessionId]/media/[channel]/route.ts",
    method: "GET",
    handler: mediaState.GET,
    permission: "sessions.run",
    params: (i) => ({ workspaceId: i.workspaceId, sessionId: i.sessionId, channel: "mic" }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/sessions/[sessionId]/media/[channel]/chunks/route.ts",
    method: "POST",
    handler: mediaChunks.POST,
    permission: "sessions.run",
    params: (i) => ({ workspaceId: i.workspaceId, sessionId: i.sessionId, channel: "mic" }),
    body: () => ({ chunks: [{ idx: 0, sizeBytes: 10, sha256: "a".repeat(64) }] }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/sessions/[sessionId]/media/[channel]/complete/route.ts",
    method: "POST",
    handler: mediaComplete.POST,
    permission: "sessions.run",
    params: (i) => ({ workspaceId: i.workspaceId, sessionId: i.sessionId, channel: "mic" }),
    body: () => ({ chunkCount: 1, sizeBytes: 10, durationMs: 1, manifestSha256: "a".repeat(64) }),
    hasResource: true,
  },
  // Spec 06: practice interviews (Req 30, 33.2). Every role may practise, so there's no 403 case.
  {
    route: "workspaces/[workspaceId]/practice/personas/route.ts",
    method: "GET",
    handler: practicePersonas.GET,
    permission: "practice.run",
    params: (i) => ({ workspaceId: i.workspaceId }),
    path: (i) => `/api/v1/test?roleId=${i.roleId}`,
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/practice/personas/route.ts",
    method: "POST",
    handler: practicePersonas.POST,
    permission: "practice.run",
    params: (i) => ({ workspaceId: i.workspaceId }),
    body: (i) => ({ roleId: i.roleId, seniority: "mid" }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/practice-sessions/route.ts",
    method: "POST",
    handler: practiceSessions.POST,
    permission: "practice.run",
    params: (i) => ({ workspaceId: i.workspaceId }),
    body: (i) => ({ roleId: i.roleId, personaId: i.personaId, weakSpots: [] }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/practice-sessions/[sessionId]/route.ts",
    method: "GET",
    handler: practiceSession.GET,
    permission: "practice.run",
    params: (i) => ({ workspaceId: i.workspaceId, sessionId: i.practiceId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/practice-sessions/[sessionId]/end/route.ts",
    method: "POST",
    handler: practiceEnd.POST,
    permission: "practice.run",
    params: (i) => ({ workspaceId: i.workspaceId, sessionId: i.practiceId }),
    body: () => ({}),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/practice-sessions/[sessionId]/stt-token/route.ts",
    method: "POST",
    handler: practiceToken.POST,
    permission: "practice.run",
    params: (i) => ({ workspaceId: i.workspaceId, sessionId: i.practiceId }),
    body: () => ({}),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/route.ts",
    method: "GET",
    handler: workspace.GET,
    permission: "workspace.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
  {
    route: "workspaces/[workspaceId]/route.ts",
    method: "PATCH",
    handler: workspace.PATCH,
    permission: "workspace.update",
    params: (i) => ({ workspaceId: i.workspaceId }),
    body: () => ({ name: "Taken Over" }),
  },
  {
    route: "workspaces/[workspaceId]/members/route.ts",
    method: "GET",
    handler: members.GET,
    permission: "members.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
  {
    route: "workspaces/[workspaceId]/members/[membershipId]/route.ts",
    method: "PATCH",
    handler: member.PATCH,
    permission: "members.update_role",
    params: (i) => ({ workspaceId: i.workspaceId, membershipId: i.membershipId }),
    body: () => ({ role: "owner" }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/members/[membershipId]/route.ts",
    method: "DELETE",
    handler: member.DELETE,
    permission: "members.remove",
    params: (i) => ({ workspaceId: i.workspaceId, membershipId: i.membershipId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/invitations/route.ts",
    method: "GET",
    handler: invitations.GET,
    permission: "members.invite",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
  {
    route: "workspaces/[workspaceId]/invitations/route.ts",
    method: "POST",
    handler: invitations.POST,
    permission: "members.invite",
    params: (i) => ({ workspaceId: i.workspaceId }),
    body: () => ({ email: newUser("intruder-invite").email, role: "owner" }),
  },
  {
    route: "workspaces/[workspaceId]/invitations/[invitationId]/route.ts",
    method: "DELETE",
    handler: invitation.DELETE,
    permission: "invitations.revoke",
    params: (i) => ({ workspaceId: i.workspaceId, invitationId: i.invitationId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/audit-events/route.ts",
    method: "GET",
    handler: audit.GET,
    permission: "audit.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
  // Spec 04 task 5: stages, roles, requirements, rubrics.
  {
    route: "workspaces/[workspaceId]/pipeline-stages/route.ts",
    method: "GET",
    handler: stages.GET,
    permission: "roles.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
  {
    route: "workspaces/[workspaceId]/pipeline-stages/route.ts",
    method: "PUT",
    handler: stages.PUT,
    permission: "workspace.update",
    params: (i) => ({ workspaceId: i.workspaceId }),
    body: () => ({
      stages: [
        { key: "intruder_a", label: "A", kind: "active" },
        { key: "intruder_b", label: "B", kind: "closed" },
      ],
    }),
  },
  {
    route: "workspaces/[workspaceId]/roles/route.ts",
    method: "GET",
    handler: roles.GET,
    permission: "roles.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
  {
    route: "workspaces/[workspaceId]/roles/route.ts",
    method: "POST",
    handler: roles.POST,
    permission: "roles.manage",
    params: (i) => ({ workspaceId: i.workspaceId }),
    body: () => ({ title: "Intruder role" }),
  },
  {
    route: "workspaces/[workspaceId]/roles/[roleId]/route.ts",
    method: "GET",
    handler: role.GET,
    permission: "roles.read",
    params: (i) => ({ workspaceId: i.workspaceId, roleId: i.roleId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/roles/[roleId]/route.ts",
    method: "PATCH",
    handler: role.PATCH,
    permission: "roles.manage",
    params: (i) => ({ workspaceId: i.workspaceId, roleId: i.roleId }),
    body: () => ({ title: "Taken Over", status: "paused" }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/roles/[roleId]/requirements/route.ts",
    method: "PUT",
    handler: requirements.PUT,
    permission: "roles.manage",
    params: (i) => ({ workspaceId: i.workspaceId, roleId: i.roleId }),
    body: () => ({ requirements: [{ text: "Intruder", priority: "must" }] }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/roles/[roleId]/rubric/route.ts",
    method: "GET",
    handler: rubric.GET,
    permission: "roles.read",
    params: (i) => ({ workspaceId: i.workspaceId, roleId: i.roleId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/roles/[roleId]/rubric/versions/route.ts",
    method: "POST",
    handler: rubricVersions.POST,
    permission: "roles.manage",
    params: (i) => ({ workspaceId: i.workspaceId, roleId: i.roleId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/roles/[roleId]/rubric/versions/[versionId]/route.ts",
    method: "PUT",
    handler: rubricVersion.PUT,
    permission: "roles.manage",
    params: (i) => ({ workspaceId: i.workspaceId, roleId: i.roleId, versionId: i.versionId }),
    body: () => ({ competencies: [competency("Intruder")] }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/roles/[roleId]/rubric/versions/[versionId]/publish/route.ts",
    method: "POST",
    handler: publish.POST,
    permission: "roles.manage",
    params: (i) => ({ workspaceId: i.workspaceId, roleId: i.roleId, versionId: i.versionId }),
    hasResource: true,
  },
  // Spec 04 task 11: AI rubric drafting (AI is off in this file: refused before or after the
  // resource check, never starting a run on B's role).
  {
    route: "workspaces/[workspaceId]/roles/[roleId]/rubric/draft-with-ai/route.ts",
    method: "POST",
    handler: draftWithAi.POST,
    permission: "roles.manage",
    params: (i) => ({ workspaceId: i.workspaceId, roleId: i.roleId }),
    body: () => ({ requestId: "00000000-0000-4000-8000-0000000000aa" }),
    hasResource: true,
  },
  // Spec 04 task 12.2: profile review.
  {
    route: "workspaces/[workspaceId]/candidates/[candidateId]/profile/route.ts",
    method: "PUT",
    handler: profileReview.PUT,
    permission: "candidates.manage",
    params: (i) => ({ workspaceId: i.workspaceId, candidateId: i.candidateId }),
    body: () => ({
      basedOnVersion: 1,
      profile: { skills: [], experience: [], education: [], claims: [] },
    }),
    hasResource: true,
  },
  // Spec 04 task 6: candidates, applications, stage moves, notes, timeline.
  {
    route: "workspaces/[workspaceId]/candidates/route.ts",
    method: "GET",
    handler: candidates.GET,
    permission: "candidates.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
  {
    route: "workspaces/[workspaceId]/candidates/route.ts",
    method: "POST",
    handler: candidates.POST,
    permission: "candidates.manage",
    params: (i) => ({ workspaceId: i.workspaceId }),
    // Applying to B's role from A's workspace must fail too.
    body: (i) => ({ fullName: "Intruder Candidate", roleId: i.roleId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/candidates/[candidateId]/route.ts",
    method: "GET",
    handler: candidate.GET,
    permission: "candidates.read",
    params: (i) => ({ workspaceId: i.workspaceId, candidateId: i.candidateId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/candidates/[candidateId]/route.ts",
    method: "PATCH",
    handler: candidate.PATCH,
    permission: "candidates.manage",
    params: (i) => ({ workspaceId: i.workspaceId, candidateId: i.candidateId }),
    body: () => ({ fullName: "Taken Over" }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/candidates/[candidateId]/route.ts",
    method: "DELETE",
    handler: candidate.DELETE,
    permission: "candidates.manage",
    params: (i) => ({ workspaceId: i.workspaceId, candidateId: i.candidateId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/candidates/[candidateId]/timeline/route.ts",
    method: "GET",
    handler: timeline.GET,
    permission: "candidates.read",
    params: (i) => ({ workspaceId: i.workspaceId, candidateId: i.candidateId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/applications/route.ts",
    method: "POST",
    handler: applications.POST,
    permission: "candidates.manage",
    params: (i) => ({ workspaceId: i.workspaceId }),
    body: (i) => ({ candidateId: i.candidateId, roleId: i.roleId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/applications/[applicationId]/stage/route.ts",
    method: "POST",
    handler: stageMove.POST,
    permission: "pipeline.move",
    params: (i) => ({ workspaceId: i.workspaceId, applicationId: i.applicationId }),
    body: (i) => ({ toStageId: i.stageId, note: "Intruder" }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/applications/[applicationId]/notes/route.ts",
    method: "POST",
    handler: notes.POST,
    permission: "candidates.read",
    params: (i) => ({ workspaceId: i.workspaceId, applicationId: i.applicationId }),
    body: () => ({ body: "Intruder note" }),
    hasResource: true,
  },
  // Spec 04 task 7: CV upload (raw body) and the signed view link.
  {
    route: "workspaces/[workspaceId]/candidates/[candidateId]/documents/route.ts",
    method: "POST",
    handler: documents.POST,
    permission: "candidates.manage",
    params: (i) => ({ workspaceId: i.workspaceId, candidateId: i.candidateId }),
    body: () => makePdf(["Intruder CV"]),
    headers: { "content-type": CV_MIME.pdf },
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/candidates/[candidateId]/documents/[documentId]/url/route.ts",
    method: "GET",
    handler: documentUrl.GET,
    permission: "candidates.read",
    params: (i) => ({
      workspaceId: i.workspaceId,
      candidateId: i.candidateId,
      documentId: i.documentId,
    }),
    hasResource: true,
  },
  // Spec 05 tasks 5–7: interviews, plans, CV route, generation starts and CV analysis.
  {
    route: "workspaces/[workspaceId]/interviews/route.ts",
    method: "GET",
    handler: interviews.GET,
    permission: "interviews.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
  {
    route: "workspaces/[workspaceId]/interviews/route.ts",
    method: "POST",
    handler: interviews.POST,
    permission: "interviews.manage",
    params: (i) => ({ workspaceId: i.workspaceId }),
    body: (i) => ({
      applicationId: i.interviewApplicationId,
      roundType: "technical",
      scheduledAt: later(),
      interviewerIds: [i.interviewerUserId],
    }),
    hasResource: true,
  },
  {
    // B's interviewer inside the body of a request on A's own application.
    route: "workspaces/[workspaceId]/interviews/route.ts",
    method: "POST",
    handler: interviews.POST,
    permission: "interviews.manage",
    params: (i) => ({ workspaceId: i.workspaceId }),
    body: (i) => ({
      applicationId: i.aApplicationId,
      roundType: "technical",
      scheduledAt: later(),
      interviewerIds: [i.interviewerUserId],
    }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/interviews/[interviewId]/route.ts",
    method: "GET",
    handler: interview.GET,
    permission: "interviews.read",
    params: (i) => ({ workspaceId: i.workspaceId, interviewId: i.interviewId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/interviews/[interviewId]/route.ts",
    method: "PATCH",
    handler: interview.PATCH,
    permission: "interviews.manage",
    params: (i) => ({ workspaceId: i.workspaceId, interviewId: i.interviewId }),
    body: () => ({ plannedDurationMin: 30, note: "Taken over" }),
    hasResource: true,
  },
  {
    // B's interviewer inside the body of a request on A's own interview.
    route: "workspaces/[workspaceId]/interviews/[interviewId]/route.ts",
    method: "PATCH",
    handler: interview.PATCH,
    permission: "interviews.manage",
    params: (i) => ({ workspaceId: i.workspaceId, interviewId: i.aInterviewId }),
    body: (i) => ({ interviewerIds: [i.interviewerUserId] }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/interviews/[interviewId]/route.ts",
    method: "DELETE",
    handler: interview.DELETE,
    permission: "interviews.manage",
    params: (i) => ({ workspaceId: i.workspaceId, interviewId: i.interviewId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/interviews/[interviewId]/cancel/route.ts",
    method: "POST",
    handler: interviewCancel.POST,
    permission: "interviews.manage",
    params: (i) => ({ workspaceId: i.workspaceId, interviewId: i.interviewId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/interviews/[interviewId]/cv/route.ts",
    method: "GET",
    handler: interviewCv.GET,
    permission: "interviews.read",
    params: (i) => ({ workspaceId: i.workspaceId, interviewId: i.interviewId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/interviews/[interviewId]/plan/route.ts",
    method: "GET",
    handler: plan.GET,
    permission: "interviews.read",
    params: (i) => ({ workspaceId: i.workspaceId, interviewId: i.interviewId }),
    hasResource: true,
  },
  {
    // AI is off in this file: refused after the visibility check, so B's interview is a 404.
    route: "workspaces/[workspaceId]/interviews/[interviewId]/plan/generate/route.ts",
    method: "POST",
    handler: planGenerate.POST,
    permission: "plans.edit",
    params: (i) => ({ workspaceId: i.workspaceId, interviewId: i.interviewId }),
    body: () => ({ mode: "generate" }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/interviews/[interviewId]/plan/templates/route.ts",
    method: "POST",
    handler: planTemplates.POST,
    permission: "plans.edit",
    params: (i) => ({ workspaceId: i.workspaceId, interviewId: i.interviewId }),
    body: () => ({ revision: 2 }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/interviews/[interviewId]/plan/items/route.ts",
    method: "POST",
    handler: planItems.POST,
    permission: "plans.edit",
    params: (i) => ({ workspaceId: i.workspaceId, interviewId: i.interviewId }),
    body: (i) => ({
      revision: 2,
      question: "Intruder question?",
      kind: "technical",
      targetType: "requirement",
      targetId: i.interviewRequirementId,
    }),
    hasResource: true,
  },
  {
    // B's requirement as the target of a question on A's own interview.
    route: "workspaces/[workspaceId]/interviews/[interviewId]/plan/items/route.ts",
    method: "POST",
    handler: planItems.POST,
    permission: "plans.edit",
    params: (i) => ({ workspaceId: i.workspaceId, interviewId: i.aInterviewId }),
    body: (i) => ({
      revision: 1,
      question: "Intruder question?",
      kind: "technical",
      targetType: "requirement",
      targetId: i.interviewRequirementId,
    }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/interviews/[interviewId]/plan/items/[itemId]/route.ts",
    method: "PATCH",
    handler: planItem.PATCH,
    permission: "plans.edit",
    params: (i) => ({ workspaceId: i.workspaceId, interviewId: i.interviewId, itemId: i.itemId }),
    body: () => ({ revision: 2, question: "Taken over?", pinned: true }),
    hasResource: true,
  },
  {
    // B's plan item through A's own interview.
    route: "workspaces/[workspaceId]/interviews/[interviewId]/plan/items/[itemId]/route.ts",
    method: "PATCH",
    handler: planItem.PATCH,
    permission: "plans.edit",
    params: (i) => ({ workspaceId: i.workspaceId, interviewId: i.aInterviewId, itemId: i.itemId }),
    body: () => ({ revision: 1, pinned: true }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/interviews/[interviewId]/plan/items/[itemId]/route.ts",
    method: "DELETE",
    handler: planItem.DELETE,
    permission: "plans.edit",
    params: (i) => ({ workspaceId: i.workspaceId, interviewId: i.interviewId, itemId: i.itemId }),
    path: "/api/v1/test?revision=2",
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/interviews/[interviewId]/plan/order/route.ts",
    method: "PUT",
    handler: planOrder.PUT,
    permission: "plans.edit",
    params: (i) => ({ workspaceId: i.workspaceId, interviewId: i.interviewId }),
    body: (i) => ({ revision: 2, itemIds: [i.itemId] }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/applications/[applicationId]/cv-analysis/route.ts",
    method: "GET",
    handler: cvAnalysis.GET,
    permission: "interviews.read",
    params: (i) => ({ workspaceId: i.workspaceId, applicationId: i.interviewApplicationId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/applications/[applicationId]/cv-analysis/route.ts",
    method: "POST",
    handler: cvAnalysis.POST,
    permission: "interviews.manage",
    params: (i) => ({ workspaceId: i.workspaceId, applicationId: i.interviewApplicationId }),
    hasResource: true,
  },
];

/** Everything about B that an attack could change. */
async function snapshotB() {
  return withWorkspace(app.db, { workspaceId: B.id, userId: null }, async (s) => ({
    assessment: await getAssessmentDetail(s, bAssessmentId).then((d) =>
      d
        ? {
            status: d.assessment.status,
            opened: d.assessment.openedRatingIds,
            answers: d.answers.map((a) => a.humanVerdict),
            ratings: d.ratings.map((r) => r.confirmedLevel),
            checks: d.policyChecks.map((p) => p.humanResult),
            report: d.report && { revision: d.report.revision, status: d.report.status },
            scores: d.scores.confirmed?.score ?? null,
          }
        : null,
    ),
    name: (await getWorkspace(s))?.name,
    members: (await listMembers(s)).map((m) => `${m.membershipId}:${m.role}`).sort(),
    invitations: (await listPendingInvitations(s)).map((i) => i.id).sort(),
    audit: (await listAuditEvents(s, { limit: 200 })).events.length,
    stages: (await listStages(s, { includeArchived: true }))
      .map((x) => `${x.id}:${x.key}:${x.label}:${x.kind}:${x.position}:${x.archivedAt !== null}`)
      .sort(),
    roles: (await listRoles(s)).map((r) => `${r.id}:${r.title}:${r.status}`).sort(),
    requirements: (await listRequirements(s, bRoleId)).map((r) => `${r.id}:${r.text}`),
    versions: (await listRubricVersions(s, bRoleId)).map((v) => `${v.id}:${v.status}`),
    competencies: (await listCompetencies(s, [bVersionId])).map((c) => c.name),
    candidates: (await listCandidateRows(s, { visibleIds: null, limit: 500, offset: 0 })).rows
      .map((r) => `${r.candidateId}:${r.fullName}:${r.applicationId}:${r.stageId}`)
      .sort(),
    stageChanges: (await listStageChanges(s, [bApplicationId])).length,
    documents: (await listDocuments(s, bCandidateId)).map((d) => `${d.id}:${d.status}`),
    notes: (await listNotes(s, [bApplicationId])).length,
    interviews: (
      await listInterviews(s, { kind: "all" }, { includeCancelled: true, limit: 500 })
    ).map(
      (i) =>
        `${i.id}:${i.status}:${i.scheduledAt.toISOString()}:${i.plannedDurationMin}:${i.roundType}:${i.note}`,
    ),
    participants: (await listParticipants(s, [bInterviewId])).map((p) => p.userId).sort(),
    plan: await (async () => {
      const p = await getPlanForInterview(s, bInterviewId);
      if (!p) return null;
      const items = await listPlanItems(s, p.id, { includeDeleted: true });
      return {
        revision: p.revision,
        profileId: p.profileId,
        startErrorCode: p.startErrorCode,
        items: items.map(
          (i) =>
            `${i.id}:${i.position}:${i.question}:${i.pinned}:${i.kind}:${i.deletedAt !== null}`,
        ),
      };
    })(),
    analysis: (await getAnalysisPlan(s, bInterviewApplicationId))?.revision ?? null,
    runs: (await s.tx.select().from(schema.workflowRuns)).map((r) => `${r.id}:${r.status}`).sort(),
  }));
}

function run(ep: Endpoint, as: TestUser, ids: Ids) {
  return call(ep.handler, {
    as,
    method: ep.method,
    params: ep.params(ids),
    body: ep.body?.(ids),
    headers: ep.headers,
    path: typeof ep.path === "function" ? ep.path(ids) : ep.path,
  });
}

beforeAll(async () => {
  setMailerForTests(new MemoryMailer());
  A = await makeWorkspace(app.db, "tenant-a");
  B = await makeWorkspace(app.db, "tenant-b");
  const inv = await call(invitations.POST, {
    as: B.members.owner,
    method: "POST",
    params: { workspaceId: B.id },
    body: { email: newUser("b-invitee").email, role: "interviewer" },
  });
  bInvitationId = inv.body.invitation.id;

  // B's role with requirements and a draft rubric version (drafts are the editable case, so an
  // attack that got through would show up as a change).
  const asB = { as: B.members.owner, method: "POST" };
  const created = await call(roles.POST, {
    ...asB,
    params: { workspaceId: B.id },
    body: { title: "B's role", status: "open" },
  });
  bRoleId = created.body.role.id;
  const roleParams = { workspaceId: B.id, roleId: bRoleId };
  await call(requirements.PUT, {
    ...asB,
    method: "PUT",
    params: roleParams,
    body: { requirements: [{ text: "B requirement", priority: "must" }] },
  });
  const v = await call(rubricVersions.POST, { ...asB, params: roleParams });
  bVersionId = v.body.rubric.latest.id;
  await call(rubricVersion.PUT, {
    ...asB,
    method: "PUT",
    params: { ...roleParams, versionId: bVersionId },
    body: { competencies: [competency("B competency")] },
  });

  // B's candidate with an application on B's role.
  const cand = await call(candidates.POST, {
    ...asB,
    params: { workspaceId: B.id },
    body: { fullName: "B Candidate", roleId: bRoleId },
  });
  bCandidateId = cand.body.candidate.id;
  bApplicationId = cand.body.candidate.applications[0].id;
  const bStages = await call(stages.GET, { as: B.members.owner, params: { workspaceId: B.id } });
  bStageId = bStages.body.stages.find((s: { key: string }) => s.key === "screening").id;

  // A document row for B's candidate (no file needed: every attack must stop before storage).
  bDocumentId = await withWorkspace(
    app.db,
    { workspaceId: B.id, userId: B.members.owner.userId },
    async (s) =>
      (
        await insertDocument(s, {
          candidateId: bCandidateId,
          storageKey: buildKey(B.id, "candidates", bCandidateId, "documents", "fixture"),
          mime: CV_MIME.pdf,
          sizeBytes: 10,
          sha256: "0".repeat(64),
          originalName: "cv.pdf",
          uploadedBy: B.members.owner.userId,
        })
      ).id,
  );

  // Spec 05: B's interview on a second role with a published rubric, with one plan item (so
  // B's plan is at revision 2), and A's own application and interview for body-ID checks.
  const bInterviewRole = await makeRole(B, { title: "B interview role" });
  bInterviewRequirementId = bInterviewRole.mustId;
  bInterviewApplicationId = (
    await makeCandidate(app.db, B, bInterviewRole.roleId, { name: "B Interviewee" })
  ).applicationId;
  const bScheduled = await scheduleAs(B.members.owner, B, bInterviewApplicationId, [
    B.members.interviewer.userId,
  ]);
  bInterviewId = bScheduled.body.interview.id;
  const bItem = await call(planItems.POST, {
    as: B.members.owner,
    method: "POST",
    params: { workspaceId: B.id, interviewId: bInterviewId },
    body: {
      revision: 1,
      question: "B's planned question?",
      kind: "technical",
      targetType: "requirement",
      targetId: bInterviewRequirementId,
    },
  });
  bItemId = bItem.body.item.id;
  const aRole = await makeRole(A, { title: "A interview role" });
  aApplicationId = (await makeCandidate(app.db, A, aRole.roleId, { cv: false, name: "A Cand" }))
    .applicationId;
  aInterviewId = (
    await scheduleAs(A.members.owner, A, aApplicationId, [A.members.interviewer.userId])
  ).body.interview.id;
  // Spec 06: a fictional persona and a practice session in B (inserted directly: practice needs
  // AI, which is off in these tests).
  await withWorkspace(app.db, { workspaceId: B.id, userId: B.members.owner.userId }, async (s) => {
    const persona = await insertPersona(s, {
      roleId: bRoleId,
      name: "B Persona",
      seniority: "mid",
      background: "Fictional.",
      strengths: [],
      gaps: [],
      profile: {},
      scriptedAnswers: [],
      origin: "seed",
    });
    bPersonaId = persona.id;
    bPracticeId = (
      await startPracticeSession(s, {
        userId: B.members.owner.userId,
        roleId: bRoleId,
        rubricVersionId: null,
        personaId: persona.id,
        weakSpots: [],
        retentionDays: 7,
      })
    ).id;
  });
  // A live session on B's interview, started by B's assigned interviewer.
  await withWorkspace(
    app.db,
    { workspaceId: B.id, userId: B.members.interviewer.userId },
    async (s) => {
      const { notice } = await getCaptureSettings(s);
      const consent = await insertConsent(s, {
        interviewId: bInterviewId,
        noticeVersionId: notice.id,
        consentMode: notice.consentMode,
        outcome: "confirmed",
        candidateAgreement: notice.consentMode === "explicit_agreement" ? "agreed" : "not_asked",
        recordedBy: B.members.interviewer.userId,
      });
      bConsentId = consent.id;
      const started = await startInterviewSession(s, {
        interviewId: bInterviewId,
        consentId: consent.id,
        userId: B.members.interviewer.userId,
        captureMode: "video_call",
        appVersion: "0.1.0",
        device: { os: "win32", arch: "x64" },
      });
      if ("error" in started) throw new Error(started.error);
      bSessionId = started.session.id;
    },
  );
  // Spec 03: an assessment of B's session (inserted directly: the analysis needs AI).
  await withWorkspace(app.db, { workspaceId: B.id, userId: null }, async (s) => {
    const versionCompetencies = await listCompetencies(s, [bVersionId]);
    const a = await insertAssessment(s, {
      sessionId: bSessionId,
      interviewId: bInterviewId,
      applicationId: bInterviewApplicationId,
      practice: false,
      rubricVersionId: bVersionId,
      workspacePolicyId: null,
      rolePolicyId: null,
      policyVersion: "0.0",
      workflowRunId: null,
      counts: {},
      limitations: [],
      createdBy: null,
      answers: [
        {
          questionText: "B's question?",
          questionSegmentIds: [],
          answerSegmentIds: [],
          answerQuote: "",
          atMs: 0,
          planItemId: null,
          suggestionId: null,
          keyPointSource: "rubric",
          keyPoints: [],
          verdict: "correct",
          right: "",
          missing: "",
          confidence: "high",
          failed: false,
        },
      ],
      cvChecks: [],
      ratings: [
        {
          target: "competency",
          competencyId: versionCompetencies[0]!.id,
          languageId: null,
          label: "B competency",
          weight: 1,
          proposedLevel: "meets",
          anchorLevel: "meets",
          rationale: "",
          evidence: [],
          limitations: [],
          failed: false,
        },
      ],
      policyChecks: [
        {
          criterion: "knock_out",
          criterionId: "k1",
          label: "B knock-out",
          result: "unknown",
          evidence: [],
          failed: false,
        },
      ],
      draftScore: {
        score: 75,
        coverage: 1,
        coverageThreshold: 0.6,
        breakdown: [],
        knockOutFlags: [],
        formulaVersion: "1",
        policyVersion: "0.0",
      },
      report: {
        status: "draft",
        sections: { summary: "B", strengths: [], concerns: [], jobFit: [], openQuestions: [] },
        critic: { pass: true, issues: [] },
        blocked: 0,
      },
    });
    const d = (await getAssessmentDetail(s, a.id))!;
    bAssessmentId = a.id;
    bAnswerId = d.answers[0]!.id;
    bRatingId = d.ratings[0]!.id;
    bCheckId = d.policyChecks[0]!.id;
    const bank = await insertKbDocument(s, {
      kind: "question_bank",
      title: "Question bank",
      sourceRef: QUESTION_BANK_SOURCE,
      contentHash: "manual",
    });
    bQuestionId = (await insertKbChunk(s, bank.id, "B's question about caching")).id;
  });
});

afterAll(async () => {
  await app.close();
});

const bIds = (): Ids => ({
  workspaceId: B.id,
  membershipId: B.members.recruiter.membershipId,
  invitationId: bInvitationId,
  roleId: bRoleId,
  versionId: bVersionId,
  candidateId: bCandidateId,
  applicationId: bApplicationId,
  stageId: bStageId,
  documentId: bDocumentId,
  interviewApplicationId: bInterviewApplicationId,
  interviewId: bInterviewId,
  itemId: bItemId,
  interviewRequirementId: bInterviewRequirementId,
  interviewerUserId: B.members.interviewer.userId,
  aApplicationId,
  aInterviewId,
  personaId: bPersonaId,
  practiceId: bPracticeId,
  sessionId: bSessionId,
  consentId: bConsentId,
  assessmentId: bAssessmentId,
  answerId: bAnswerId,
  ratingId: bRatingId,
  checkId: bCheckId,
  questionId: bQuestionId,
});

describe("tenant isolation", () => {
  it("covers every workspace-scoped route and method", async () => {
    const root = fileURLToPath(new URL("../src/app/api/v1", import.meta.url));
    const found: string[] = [];
    async function walk(dir: string) {
      for (const e of await readdir(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) await walk(p);
        else if (e.name === "route.ts") {
          const src = await readFile(p, "utf8");
          if (!/permission:/.test(src)) continue; // authenticated-only routes have no workspace
          for (const m of src.matchAll(/export const (GET|POST|PATCH|PUT|DELETE)\b/g)) {
            found.push(`${m[1]} ${relative(root, p).replaceAll("\\", "/")}`);
          }
        }
      }
    }
    await walk(root);
    const tested = endpoints.map((e) => `${e.method} ${e.route}`);
    expect(found.sort()).toEqual([...new Set(tested)].sort());
  });

  for (const ep of endpoints) {
    describe(`${ep.method} ${ep.route}`, () => {
      it("member of A using B's IDs → 404, B unchanged", async () => {
        const before = await snapshotB();
        const res = await run(ep, A.members.owner, bIds());
        expect(res.status).toBe(404);
        expect(await snapshotB()).toEqual(before);
      });

      if (ep.hasResource) {
        it("member of A using A's workspace with B's resource ID → 404, B unchanged", async () => {
          const before = await snapshotB();
          const res = await run(ep, A.members.owner, { ...bIds(), workspaceId: A.id });
          expect(res.status).toBe(404);
          expect(await snapshotB()).toEqual(before);
        });
      }

      it("non-member → 404, B unchanged", async () => {
        const before = await snapshotB();
        const res = await run(ep, newUser("stranger"), bIds());
        expect(res.status).toBe(404);
        expect(await snapshotB()).toEqual(before);
      });

      if (!can("interviewer", ep.permission)) {
        it("member of B without permission → 403, B unchanged", async () => {
          const before = await snapshotB();
          const res = await run(ep, B.members.interviewer, bIds());
          expect(res.status).toBe(403);
          expect(await snapshotB()).toEqual(before);
        });
      }
    });
  }
});
