ALTER TABLE "editing_contexts" ADD COLUMN "copy_owner" text;--> statement-breakpoint
ALTER TABLE "editing_contexts" ADD COLUMN "copy_policy" jsonb;--> statement-breakpoint
ALTER TABLE "designs" ADD COLUMN "design_name" text;