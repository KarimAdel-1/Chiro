import type { StageKind } from "@ii/shared";
import type { CandidateProfileData } from "@ii/validation";
import type { Score } from "./score";

/**
 * View types for the Candidates screens and API (spec 04 design, "Screens"). Plain serialisable
 * objects with ISO dates. Storage keys and extracted CV text never appear here.
 */

export type StageRef = { id: string; key: string; label: string; kind: StageKind };

/** One row of the Candidates list: a candidate × role application, or a candidate with none. */
export type CandidateRowView = {
  candidateId: string;
  fullName: string;
  email: string | null;
  location: string | null;
  source: string | null;
  availability: string | null;
  candidateCreatedAt: string;
  application: {
    id: string;
    roleId: string;
    roleTitle: string;
    roleTeam: string | null;
    stage: StageRef & { position: number };
    stageChangedAt: string;
    appliedAt: string;
    /** Spec 03 D9: the confirmed score of this application, or "Not scored". */
    score: Score;
  } | null;
};

export type CandidateListView = {
  rows: CandidateRowView[];
  total: number;
  page: number;
  pageSize: number;
  /** Applications per stage key (visible roles only) and candidates without an application. */
  counts: { byStage: Record<string, number>; withoutApplication: number };
};

export type ApplicationView = {
  id: string;
  roleId: string;
  roleTitle: string;
  roleTeam: string | null;
  stage: StageRef;
  stageChangedAt: string;
  createdAt: string;
};

export type DocumentView = {
  id: string;
  kind: "cv";
  mime: string;
  sizeBytes: number;
  originalName: string;
  status: "uploaded" | "extracting" | "extracted" | "extraction_failed";
  errorCode: string | null;
  /** Where the text came from (spec 04 Req 15.3): the file's text layer or OCR. */
  textSource: "extracted" | "ocr" | null;
  /** The text was kept although the quality check failed (no OCR, or OCR failed). */
  textWarning: boolean;
  createdAt: string;
  /**
   * AI parsing of an extracted CV (spec 04 Req 8.4): null before extraction. "waiting": the job
   * hasn't started (or AI is off); "refused": the workspace's AI limit (code says which).
   */
  analysis: {
    state: "waiting" | "running" | "done" | "failed" | "refused";
    code: string | null;
  } | null;
};

export type ProfileView = {
  id: string;
  version: number;
  origin: "ai" | "reviewed" | "seed";
  reviewed: { by: string; at: string } | null;
  data: CandidateProfileData;
  createdAt: string;
  /** Display names for the reviewer and for people who added facts ("Added by …", Req 8.8). */
  people: Record<string, string>;
};

export type CandidateDetailView = {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  location: string | null;
  links: string[];
  source: string | null;
  availability: string | null;
  createdAt: string;
  updatedAt: string;
  applications: ApplicationView[];
  documents: DocumentView[];
  profile: ProfileView | null;
};

/** Timeline entries, newest first (Req 11.1). `by` is the person's display name. */
export type TimelineEventView = { id: string; at: string; by: string } & (
  | { kind: "candidate_added" }
  | {
      kind: "application_created";
      applicationId: string;
      stageId: string;
      roleTitle: string;
      stageLabel: string;
    }
  | {
      kind: "stage_changed";
      applicationId: string;
      stageId: string;
      roleTitle: string;
      fromLabel: string;
      toLabel: string;
      note: string | null;
    }
  | { kind: "document_uploaded"; fileName: string }
  | { kind: "profile_reviewed"; version: number }
  | { kind: "note"; roleTitle: string; body: string }
);
