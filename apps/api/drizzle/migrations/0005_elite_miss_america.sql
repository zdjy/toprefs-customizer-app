CREATE TABLE "local_mall_accounts" (
	"key" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"external_id" integer NOT NULL,
	"legacy_id" text NOT NULL,
	"username" text NOT NULL,
	"email" text NOT NULL,
	"verified_phone" text NOT NULL,
	"display_name" text,
	"membership" jsonb,
	"enabled" boolean NOT NULL,
	"salt" text NOT NULL,
	"password_hash" text NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL,
	"blocked_until" timestamp with time zone,
	CONSTRAINT "local_mall_accounts_external_id_unique" UNIQUE("external_id"),
	CONSTRAINT "local_mall_accounts_legacy_id_unique" UNIQUE("legacy_id"),
	CONSTRAINT "local_mall_accounts_username_unique" UNIQUE("username"),
	CONSTRAINT "local_mall_accounts_email_unique" UNIQUE("email"),
	CONSTRAINT "local_mall_accounts_verified_phone_unique" UNIQUE("verified_phone")
);
--> statement-breakpoint
CREATE TABLE "local_mall_grants" (
	"key" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"account" integer NOT NULL,
	"digest" text NOT NULL,
	"expires" timestamp with time zone NOT NULL,
	CONSTRAINT "local_mall_grants_digest_unique" UNIQUE("digest")
);
--> statement-breakpoint
ALTER TABLE "local_mall_grants" ADD CONSTRAINT "local_mall_grants_account_local_mall_accounts_external_id_fk" FOREIGN KEY ("account") REFERENCES "public"."local_mall_accounts"("external_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "local_mall_grants_expires_index" ON "local_mall_grants" USING btree ("expires");