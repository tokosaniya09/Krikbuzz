CREATE TABLE IF NOT EXISTS "balls" (
		"id" text PRIMARY KEY NOT NULL,
		"match_id" text NOT NULL,
		"seq" integer NOT NULL,
		"cycle" integer NOT NULL,
		"innings" integer NOT NULL,
		"over" integer NOT NULL,
		"ball_in_over" integer NOT NULL,
		"batter" text NOT NULL,
		"bowler" text NOT NULL,
		"runs" integer NOT NULL,
		"extra_type" text DEFAULT 'none' NOT NULL,
		"extra_runs" integer DEFAULT 0 NOT NULL,
		"is_legal" boolean DEFAULT true NOT NULL,
		"is_wicket" boolean DEFAULT false NOT NULL,
		"wicket_type" text,
		"commentary" text,
		"created_at" timestamp with time zone DEFAULT now() NOT NULL,
		CHECK ("runs" >= 0 AND "runs" <= 6),
		CHECK ("ball_in_over" >= 1 AND "ball_in_over" <= 6),
		CHECK ("extra_runs" >= 0),
		CHECK ("innings" IN (1, 2))
	);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "chat_messages" (
		"id" text PRIMARY KEY NOT NULL,
		"match_id" text NOT NULL,
		"user_id" text NOT NULL,
		"text" text NOT NULL,
		"created_at" timestamp with time zone DEFAULT now() NOT NULL
	);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "matches" (
		"id" text PRIMARY KEY NOT NULL,
		"name" text NOT NULL,
		"status" text DEFAULT 'live' NOT NULL,
		"created_at" timestamp with time zone DEFAULT now() NOT NULL
	);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "over_results" (
		"id" text PRIMARY KEY NOT NULL,
		"match_id" text NOT NULL,
		"cycle" integer NOT NULL,
		"innings" integer NOT NULL,
		"over" integer NOT NULL,
		"actual_runs" integer NOT NULL,
		"actual_bucket" text NOT NULL,
		"scored_at" timestamp with time zone DEFAULT now() NOT NULL,
		CHECK ("innings" IN (1, 2))
	);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "predictions" (
		"id" text PRIMARY KEY NOT NULL,
		"user_id" text NOT NULL,
		"match_id" text NOT NULL,
		"cycle" integer NOT NULL,
		"innings" integer NOT NULL,
		"over" integer NOT NULL,
		"bucket" text NOT NULL,
		"points" integer,
		"scored_at" timestamp with time zone,
		"created_at" timestamp with time zone DEFAULT now() NOT NULL,
		CHECK ("innings" IN (1, 2))
	);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "users" (
		"id" text PRIMARY KEY NOT NULL,
		"email" text NOT NULL,
		"password_hash" text NOT NULL,
		"name" text NOT NULL,
		"role" text DEFAULT 'fan' NOT NULL,
		"created_at" timestamp with time zone DEFAULT now() NOT NULL,
		CONSTRAINT "users_email_unique" UNIQUE("email"),
		CHECK ("role" IN ('fan', 'admin'))
	);
--> statement-breakpoint
DO $$ BEGIN
	 ALTER TABLE "balls" ADD CONSTRAINT "balls_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	 ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	 ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	 ALTER TABLE "over_results" ADD CONSTRAINT "over_results_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	 ALTER TABLE "predictions" ADD CONSTRAINT "predictions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	 ALTER TABLE "predictions" ADD CONSTRAINT "predictions_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "balls_match_seq_unique" ON "balls" ("match_id","seq");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "balls_match_cycle_innings_over_ball_idx" ON "balls" ("match_id","cycle","innings","over","ball_in_over");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "chat_messages_match_created_idx" ON "chat_messages" ("match_id","created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "over_results_match_cycle_innings_over_unique" ON "over_results" ("match_id","cycle","innings","over");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "predictions_user_match_cycle_innings_over_unique" ON "predictions" ("user_id","match_id","cycle","innings","over");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "predictions_match_user_idx" ON "predictions" ("match_id","user_id");