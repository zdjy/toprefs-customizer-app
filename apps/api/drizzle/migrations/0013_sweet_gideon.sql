ALTER TABLE "designs" ADD COLUMN "status" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "designs" ADD COLUMN "trash_source" text;--> statement-breakpoint
ALTER TABLE "designs" ADD COLUMN "trash_generation" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "designs" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "designs" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "designs_owner_status_index" ON "designs" USING btree ("owner","status");