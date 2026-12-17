CREATE TABLE "effect_jobs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"owner" text NOT NULL,
	"operation" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"generator" text NOT NULL,
	"font" text NOT NULL,
	"status" text NOT NULL,
	"files" jsonb NOT NULL,
	"expires" timestamp with time zone DEFAULT now() + interval '24 hours' NOT NULL,
	CONSTRAINT "effect_jobs_owner_operation_unique" UNIQUE("owner","operation")
);
--> statement-breakpoint
ALTER TABLE "effect_jobs" ADD CONSTRAINT "effect_jobs_revision_id_design_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."design_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "effect_jobs_expires_index" ON "effect_jobs" USING btree ("expires");