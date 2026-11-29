ALTER TABLE "answer_evaluations" ADD COLUMN "guidance" text;--> statement-breakpoint
ALTER TABLE "answer_evaluations" ADD COLUMN "interviewer_supplied" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "answer_evaluations" ADD CONSTRAINT "answer_evaluations_guidance" CHECK ("answer_evaluations"."guidance" IS NULL OR "answer_evaluations"."guidance" IN ('none', 'light', 'substantial'));