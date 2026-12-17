CREATE TABLE "control_check_operations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"actor" varchar(32) NOT NULL,
	"operation_id" uuid NOT NULL,
	"target_id" uuid NOT NULL,
	"action" varchar(6) NOT NULL,
	"expected_version" integer NOT NULL,
	"digest" varchar(64) NOT NULL,
	"phase" varchar(12) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "control_check_operations_actor_operation_id_unique" UNIQUE("actor","operation_id"),
	CONSTRAINT "control_check_action" CHECK ("control_check_operations"."action" in ('grant','revoke')),
	CONSTRAINT "control_check_phase" CHECK ("control_check_operations"."phase" in ('pending','committed','succeeded','failed'))
);
--> statement-breakpoint
CREATE TABLE "control_check_records" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"operation" uuid NOT NULL,
	"applied" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "control_check_records_operation_unique" UNIQUE("operation")
);
--> statement-breakpoint
CREATE TABLE "control_check_targets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"target_id" uuid NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"allowed" boolean DEFAULT false NOT NULL,
	"pending" uuid,
	CONSTRAINT "control_check_targets_target_id_unique" UNIQUE("target_id")
);
--> statement-breakpoint
ALTER TABLE "control_check_operations" ADD CONSTRAINT "control_check_operations_target_id_control_check_targets_target_id_fk" FOREIGN KEY ("target_id") REFERENCES "public"."control_check_targets"("target_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "control_check_records" ADD CONSTRAINT "control_check_records_operation_control_check_operations_id_fk" FOREIGN KEY ("operation") REFERENCES "public"."control_check_operations"("id") ON DELETE restrict ON UPDATE no action;