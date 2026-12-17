CREATE TABLE "editing_contexts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"version" uuid NOT NULL,
	"variant" uuid NOT NULL,
	"created" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"source" text NOT NULL,
	"external" text NOT NULL,
	"listed" boolean DEFAULT true NOT NULL,
	CONSTRAINT "products_source_external_unique" UNIQUE("source","external")
);
--> statement-breakpoint
CREATE TABLE "product_publications" (
	"product" uuid PRIMARY KEY NOT NULL,
	"version" uuid NOT NULL,
	CONSTRAINT "product_publications_version_unique" UNIQUE("version")
);
--> statement-breakpoint
CREATE TABLE "product_variants" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"product" uuid NOT NULL,
	"external" text NOT NULL,
	"sku" text,
	CONSTRAINT "product_variants_product_external_unique" UNIQUE("product","external")
);
--> statement-breakpoint
CREATE TABLE "product_versions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"product" uuid NOT NULL,
	"digest" text NOT NULL,
	"item" jsonb NOT NULL,
	"templates" jsonb NOT NULL,
	CONSTRAINT "product_versions_product_digest_unique" UNIQUE("product","digest")
);
--> statement-breakpoint
ALTER TABLE "editing_contexts" ADD CONSTRAINT "editing_contexts_version_product_versions_id_fk" FOREIGN KEY ("version") REFERENCES "public"."product_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editing_contexts" ADD CONSTRAINT "editing_contexts_variant_product_variants_id_fk" FOREIGN KEY ("variant") REFERENCES "public"."product_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_publications" ADD CONSTRAINT "product_publications_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_publications" ADD CONSTRAINT "product_publications_version_product_versions_id_fk" FOREIGN KEY ("version") REFERENCES "public"."product_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_versions" ADD CONSTRAINT "product_versions_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "editing_contexts_version_index" ON "editing_contexts" USING btree ("version");--> statement-breakpoint
CREATE INDEX "editing_contexts_variant_index" ON "editing_contexts" USING btree ("variant");