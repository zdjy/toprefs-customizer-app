CREATE SEQUENCE "public"."practice_product_numbers" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9007199254740991 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "publication_checks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"operation" uuid NOT NULL,
	"product" uuid NOT NULL,
	"actor" integer NOT NULL,
	"authorization" integer NOT NULL,
	"generator" text NOT NULL,
	"result" jsonb NOT NULL,
	"photos" jsonb NOT NULL,
	CONSTRAINT "publication_checks_operation_unique" UNIQUE("operation")
);
--> statement-breakpoint
CREATE TABLE "product_releases" (
	"operation" uuid PRIMARY KEY NOT NULL,
	"actor" integer NOT NULL,
	"request_digest" text NOT NULL,
	"check_id" uuid NOT NULL,
	"version" uuid NOT NULL,
	"listed" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_releases_check_id_unique" UNIQUE("check_id"),
	CONSTRAINT "product_releases_version_unique" UNIQUE("version")
);
--> statement-breakpoint
ALTER TABLE "product_variants" ADD COLUMN "practice_label" text;--> statement-breakpoint
ALTER TABLE "publication_checks" ADD CONSTRAINT "publication_checks_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_releases" ADD CONSTRAINT "product_releases_check_id_publication_checks_id_fk" FOREIGN KEY ("check_id") REFERENCES "public"."publication_checks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_releases" ADD CONSTRAINT "product_releases_version_product_versions_id_fk" FOREIGN KEY ("version") REFERENCES "public"."product_versions"("id") ON DELETE no action ON UPDATE no action;