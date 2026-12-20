CREATE TABLE "design_trash_operations" (
	"operation_id" uuid PRIMARY KEY NOT NULL,
	"target_id" uuid NOT NULL,
	"actor" integer NOT NULL,
	"source" text NOT NULL,
	"action" text NOT NULL,
	"expected_version" integer NOT NULL,
	"revision" integer NOT NULL,
	"phase" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "designs" ADD COLUMN "pending" uuid;--> statement-breakpoint
ALTER TABLE "design_trash_operations" ADD CONSTRAINT "design_trash_operations_target_id_designs_id_fk" FOREIGN KEY ("target_id") REFERENCES "public"."designs"("id") ON DELETE no action ON UPDATE no action;