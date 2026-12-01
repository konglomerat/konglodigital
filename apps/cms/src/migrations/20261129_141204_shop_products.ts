import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_shop_products_category" AS ENUM('schwibboegen', 'merch');
  CREATE TYPE "public"."enum_shop_products_status" AS ENUM('available', 'soon', 'soldout');
  CREATE TYPE "public"."enum_shop_products_cost_center" AS ENUM('50', '51', '52', '53', '54', '55', '56', '57', '59', '61', '62', '63', '64');
  CREATE TABLE "shop_products_variants" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"label" varchar NOT NULL,
  	"image_id" integer
  );
  
  CREATE TABLE "shop_products_specs" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"label" varchar NOT NULL,
  	"value" varchar NOT NULL
  );
  
  CREATE TABLE "shop_products_faq" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"question" varchar NOT NULL,
  	"answer" varchar NOT NULL
  );
  
  CREATE TABLE "shop_products_build_steps" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"title" varchar NOT NULL,
  	"text" varchar,
  	"image_id" integer
  );
  
  CREATE TABLE "shop_products" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"title" varchar NOT NULL,
  	"subtitle" varchar,
  	"teaser" varchar,
  	"category" "enum_shop_products_category" DEFAULT 'schwibboegen' NOT NULL,
  	"status" "enum_shop_products_status" DEFAULT 'soon' NOT NULL,
  	"price" numeric,
  	"stock" numeric,
  	"max_per_order" numeric DEFAULT 10,
  	"cost_center" "enum_shop_products_cost_center",
  	"description" varchar,
  	"build_intro" varchar,
  	"build_pdf_id" integer,
  	"safety_note" varchar,
  	"slug" varchar,
  	"slug_lock" boolean DEFAULT true,
  	"published" boolean DEFAULT false,
  	"sort_order" numeric DEFAULT 0,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "shop_products_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"media_id" integer
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "shop_products_id" integer;
  ALTER TABLE "shop_products_variants" ADD CONSTRAINT "shop_products_variants_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "shop_products_variants" ADD CONSTRAINT "shop_products_variants_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."shop_products"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "shop_products_specs" ADD CONSTRAINT "shop_products_specs_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."shop_products"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "shop_products_faq" ADD CONSTRAINT "shop_products_faq_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."shop_products"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "shop_products_build_steps" ADD CONSTRAINT "shop_products_build_steps_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "shop_products_build_steps" ADD CONSTRAINT "shop_products_build_steps_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."shop_products"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "shop_products" ADD CONSTRAINT "shop_products_build_pdf_id_media_id_fk" FOREIGN KEY ("build_pdf_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "shop_products_rels" ADD CONSTRAINT "shop_products_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."shop_products"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "shop_products_rels" ADD CONSTRAINT "shop_products_rels_media_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "shop_products_variants_order_idx" ON "shop_products_variants" USING btree ("_order");
  CREATE INDEX "shop_products_variants_parent_id_idx" ON "shop_products_variants" USING btree ("_parent_id");
  CREATE INDEX "shop_products_variants_image_idx" ON "shop_products_variants" USING btree ("image_id");
  CREATE INDEX "shop_products_specs_order_idx" ON "shop_products_specs" USING btree ("_order");
  CREATE INDEX "shop_products_specs_parent_id_idx" ON "shop_products_specs" USING btree ("_parent_id");
  CREATE INDEX "shop_products_faq_order_idx" ON "shop_products_faq" USING btree ("_order");
  CREATE INDEX "shop_products_faq_parent_id_idx" ON "shop_products_faq" USING btree ("_parent_id");
  CREATE INDEX "shop_products_build_steps_order_idx" ON "shop_products_build_steps" USING btree ("_order");
  CREATE INDEX "shop_products_build_steps_parent_id_idx" ON "shop_products_build_steps" USING btree ("_parent_id");
  CREATE INDEX "shop_products_build_steps_image_idx" ON "shop_products_build_steps" USING btree ("image_id");
  CREATE INDEX "shop_products_build_pdf_idx" ON "shop_products" USING btree ("build_pdf_id");
  CREATE INDEX "shop_products_slug_idx" ON "shop_products" USING btree ("slug");
  CREATE INDEX "shop_products_updated_at_idx" ON "shop_products" USING btree ("updated_at");
  CREATE INDEX "shop_products_created_at_idx" ON "shop_products" USING btree ("created_at");
  CREATE INDEX "shop_products_rels_order_idx" ON "shop_products_rels" USING btree ("order");
  CREATE INDEX "shop_products_rels_parent_idx" ON "shop_products_rels" USING btree ("parent_id");
  CREATE INDEX "shop_products_rels_path_idx" ON "shop_products_rels" USING btree ("path");
  CREATE INDEX "shop_products_rels_media_id_idx" ON "shop_products_rels" USING btree ("media_id");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_shop_products_fk" FOREIGN KEY ("shop_products_id") REFERENCES "public"."shop_products"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_shop_products_id_idx" ON "payload_locked_documents_rels" USING btree ("shop_products_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "shop_products_variants" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "shop_products_specs" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "shop_products_faq" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "shop_products_build_steps" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "shop_products" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "shop_products_rels" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "shop_products_variants" CASCADE;
  DROP TABLE "shop_products_specs" CASCADE;
  DROP TABLE "shop_products_faq" CASCADE;
  DROP TABLE "shop_products_build_steps" CASCADE;
  DROP TABLE "shop_products" CASCADE;
  DROP TABLE "shop_products_rels" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_shop_products_fk";
  
  DROP INDEX "payload_locked_documents_rels_shop_products_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "shop_products_id";
  DROP TYPE "public"."enum_shop_products_category";
  DROP TYPE "public"."enum_shop_products_status";
  DROP TYPE "public"."enum_shop_products_cost_center";`)
}
