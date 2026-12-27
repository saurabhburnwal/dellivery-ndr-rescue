CREATE TABLE "job_claims" (
	"name" text PRIMARY KEY NOT NULL,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "login_failures" (
	"email_hash" text PRIMARY KEY NOT NULL,
	"failures" integer NOT NULL,
	"window_start" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tms_buckets" (
	"key_hash" text PRIMARY KEY NOT NULL,
	"tokens" double precision NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"paused_until" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "finished_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "lock_token" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "locked_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "tts_calls" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "tts_characters" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "stt_seconds" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tms_writes" ADD COLUMN "conversation_id" text;--> statement-breakpoint
ALTER TABLE "tms_writes" ADD COLUMN "replays" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "voice_calls" ADD COLUMN "follow_up" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tms_writes" ADD CONSTRAINT "tms_writes_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tms_writes_status_updated_idx" ON "tms_writes" USING btree ("status","updated_at");--> statement-breakpoint
CREATE INDEX "voice_calls_status_started_idx" ON "voice_calls" USING btree ("status","started_at");
--> statement-breakpoint
-- Previously only successful rescues had an explicit finish time.
UPDATE conversations AS c
SET finished_at = coalesce(resolved_at,
  (SELECT max(created_at) FROM timeline_events WHERE conversation_id = c.id),
  last_customer_at, created_at)
WHERE status NOT IN ('active', 'awaiting_confirmation');
--> statement-breakpoint
UPDATE tms_writes AS w SET conversation_id = c.id
FROM conversations AS c
WHERE c.awb = w.awb AND w.idempotency_key = c.ndr_id || ':' || w.action;
