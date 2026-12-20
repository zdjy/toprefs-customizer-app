CREATE TABLE "product_availability_changes" (
	"operation" uuid PRIMARY KEY NOT NULL,
	"actor" integer NOT NULL,
	"product" uuid NOT NULL,
	"version" uuid NOT NULL,
	"listed" boolean NOT NULL,
	"revision" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "availability_revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "publication_checks" ADD COLUMN "availability_revision" integer;--> statement-breakpoint
ALTER TABLE "product_availability_changes" ADD CONSTRAINT "product_availability_changes_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_availability_changes" ADD CONSTRAINT "product_availability_changes_version_product_versions_id_fk" FOREIGN KEY ("version") REFERENCES "public"."product_versions"("id") ON DELETE no action ON UPDATE no action;