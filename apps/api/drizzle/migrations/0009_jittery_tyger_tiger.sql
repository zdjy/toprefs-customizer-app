CREATE TABLE "product_draft_assets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"product" uuid NOT NULL,
	"actor" integer NOT NULL,
	"purpose" text NOT NULL,
	"digest" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_draft_revisions" (
	"product" uuid NOT NULL,
	"revision" integer NOT NULL,
	"version" uuid NOT NULL,
	"actor" integer NOT NULL,
	"operation" uuid PRIMARY KEY NOT NULL,
	"input_digest" text NOT NULL,
	"draft" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_draft_revisions_product_revision_unique" UNIQUE("product","revision")
);
--> statement-breakpoint
CREATE TABLE "editing_policy_versions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"scope" text NOT NULL,
	"version" integer NOT NULL,
	"policy" jsonb,
	"actor" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "editing_policy_versions_scope_version_unique" UNIQUE("scope","version")
);
--> statement-breakpoint
ALTER TABLE "product_draft_assets" ADD CONSTRAINT "product_draft_assets_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_draft_revisions" ADD CONSTRAINT "product_draft_revisions_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_draft_revisions" ADD CONSTRAINT "product_draft_revisions_version_product_versions_id_fk" FOREIGN KEY ("version") REFERENCES "public"."product_versions"("id") ON DELETE no action ON UPDATE no action;