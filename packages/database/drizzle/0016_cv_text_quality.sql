ALTER TABLE "candidate_documents" ADD COLUMN "text_source" text;--> statement-breakpoint
ALTER TABLE "candidate_documents" ADD COLUMN "text_quality" jsonb;--> statement-breakpoint
ALTER TABLE "candidate_documents" ADD CONSTRAINT "candidate_documents_text_source_check" CHECK ("candidate_documents"."text_source" IS NULL OR "candidate_documents"."text_source" IN ('extracted', 'ocr'));