/**
 * Default recording notice and capture settings (spec 06 D3, D4, D18). The wording is a
 * placeholder, labelled "not legal advice" wherever it's shown; owners edit it in Settings.
 * Migration 0013 backfills existing workspaces with exactly these values (a test compares them).
 */

export const NOT_LEGAL_ADVICE = "Placeholder wording, not legal advice.";

export const DEFAULT_NOTICE = {
  consentMode: "explicit_agreement",
  recordingEnabled: true,
  invitationLine:
    "This interview is recorded and transcribed, with AI assistance for the interviewer. People make all decisions.",
  noticeText:
    "This interview is recorded and transcribed. The interviewer uses an AI assistant that suggests questions and takes notes. The assistant doesn't make decisions: people review everything and make all hiring decisions. Recordings are kept for 90 days and transcripts for one year, then deleted.",
  readAloudScript:
    "Before we start: this interview is recorded and transcribed, and I use an AI assistant that suggests questions. It doesn't make any decisions; people do. Are you happy to continue?",
} as const;

/** Wording when the notice version has recording off (Req 5.2). */
export const TRANSCRIBED_NOT_RECORDED =
  "This interview is transcribed, not recorded. The interviewer uses an AI assistant that suggests questions. People make all hiring decisions.";

export const DEFAULT_CAPTURE_SETTINGS = {
  recordingRetentionDays: 90,
  transcriptRetentionDays: 365,
  practiceRetentionDays: 7,
  practiceSessionCapUsd: 0.5,
  practiceDailyCapUsd: 3,
  liveMinutesQuotaMonth: null,
  sessionMaxMinutes: 120,
} as const;

/** Practice time limit (D18): a warning at 13 minutes, the end at 15. */
export const PRACTICE_LIMIT_SECONDS = 15 * 60;
export const PRACTICE_WARNING_SECONDS = 13 * 60;
