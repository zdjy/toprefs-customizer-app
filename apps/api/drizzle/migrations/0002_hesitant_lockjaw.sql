CREATE TABLE "design_assets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"owner" text NOT NULL,
	"local" uuid NOT NULL,
	"digest" text NOT NULL,
	"mime" text NOT NULL,
	"created" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "design_assets_owner_local_unique" UNIQUE("owner","local")
);
--> statement-breakpoint
CREATE TABLE "designs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"owner" text NOT NULL,
	"context" uuid NOT NULL,
	"revision" integer NOT NULL,
	"updated" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "designs_context_unique" UNIQUE("context")
);
--> statement-breakpoint
CREATE TABLE "design_asset_links" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"revision" uuid NOT NULL,
	"asset" uuid NOT NULL,
	CONSTRAINT "design_asset_links_revision_asset_unique" UNIQUE("revision","asset")
);
--> statement-breakpoint
CREATE TABLE "design_revisions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"owner" text NOT NULL,
	"design" uuid NOT NULL,
	"revision" integer NOT NULL,
	"document" jsonb NOT NULL,
	"operation" uuid NOT NULL,
	"digest" text NOT NULL,
	CONSTRAINT "design_revisions_design_revision_unique" UNIQUE("design","revision"),
	CONSTRAINT "design_revisions_owner_operation_unique" UNIQUE("owner","operation")
);
--> statement-breakpoint
ALTER TABLE "designs" ADD CONSTRAINT "designs_context_editing_contexts_id_fk" FOREIGN KEY ("context") REFERENCES "public"."editing_contexts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_asset_links" ADD CONSTRAINT "design_asset_links_revision_design_revisions_id_fk" FOREIGN KEY ("revision") REFERENCES "public"."design_revisions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_asset_links" ADD CONSTRAINT "design_asset_links_asset_design_assets_id_fk" FOREIGN KEY ("asset") REFERENCES "public"."design_assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_revisions" ADD CONSTRAINT "design_revisions_design_designs_id_fk" FOREIGN KEY ("design") REFERENCES "public"."designs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "design_assets_created_index" ON "design_assets" USING btree ("created");--> statement-breakpoint
CREATE INDEX "designs_owner_updated_index" ON "designs" USING btree ("owner","updated");--> statement-breakpoint
CREATE INDEX "design_asset_links_asset_index" ON "design_asset_links" USING btree ("asset");