CREATE TABLE "practice_audit" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"actor" integer NOT NULL,
	"target" text NOT NULL,
	"action" text NOT NULL,
	"outcome" text NOT NULL,
	"correlation" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "practice_design_limits" (
	"scope" text PRIMARY KEY NOT NULL,
	"value" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "practice_permissions" (
	"operation_id" uuid PRIMARY KEY NOT NULL,
	"actor" integer NOT NULL,
	"target_id" uuid NOT NULL,
	"action" text NOT NULL,
	"expected_version" integer NOT NULL,
	"phase" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "practice_permissions_target_id_expected_version_unique" UNIQUE("target_id","expected_version")
);
--> statement-breakpoint
ALTER TABLE "practice_permissions" ADD CONSTRAINT "practice_permissions_target_id_local_mall_accounts_key_fk" FOREIGN KEY ("target_id") REFERENCES "public"."local_mall_accounts"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "practice_single_owner" ON "practice_permissions" USING btree ("action") WHERE "practice_permissions"."action" = 'initialize';