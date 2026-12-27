CREATE TYPE "public"."brand_tone" AS ENUM('friendly', 'formal');--> statement-breakpoint
CREATE TYPE "public"."channel" AS ENUM('web', 'eval', 'voice', 'twilio');--> statement-breakpoint
CREATE TYPE "public"."conversation_status" AS ENUM('active', 'awaiting_confirmation', 'resolved', 'rto', 'opted_out', 'handed_off', 'closed', 'no_reply');--> statement-breakpoint
CREATE TYPE "public"."event_type" AS ENUM('ndr_received', 'message_sent', 'message_received', 'outcome_extracted', 'pincode_checked', 'tms_write_attempt', 'tms_write_ok', 'tms_write_retry', 'tms_write_unknown', 'tms_write_failed', 'reminder_sent', 'voice_call_started', 'voice_call_ended', 'handoff', 'takeover_on', 'takeover_off', 'opt_out');--> statement-breakpoint
CREATE TYPE "public"."message_role" AS ENUM('customer', 'agent', 'ops', 'system');--> statement-breakpoint
CREATE TYPE "public"."voice_kind" AS ENUM('browser', 'twilio');--> statement-breakpoint
CREATE TYPE "public"."write_status" AS ENUM('pending', 'ok', 'unknown', 'failed');--> statement-breakpoint
CREATE TABLE "brand_configs" (
	"brand" text PRIMARY KEY NOT NULL,
	"tone" "brand_tone" NOT NULL,
	"allowed_actions" text[] NOT NULL,
	"languages" text[] NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "conversations" (
	"id" text PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"awb" text NOT NULL,
	"ndr_id" text NOT NULL,
	"tms_key_enc" text NOT NULL,
	"reason_code" text NOT NULL,
	"brand" text NOT NULL,
	"lang" text NOT NULL,
	"status" "conversation_status" DEFAULT 'active' NOT NULL,
	"outcome" text,
	"agent_state" jsonb NOT NULL,
	"human_takeover" boolean DEFAULT false NOT NULL,
	"channel" "channel" NOT NULL,
	"ndr" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"first_contact_at" timestamp with time zone,
	"last_customer_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"reminder_sent_at" timestamp with time zone,
	"voice_call_at" timestamp with time zone,
	CONSTRAINT "conversations_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "llm_usage" (
	"id" serial PRIMARY KEY NOT NULL,
	"conversation_id" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"cost_inr" numeric NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" serial PRIMARY KEY NOT NULL,
	"conversation_id" text NOT NULL,
	"role" "message_role" NOT NULL,
	"text" text NOT NULL,
	"channel" "channel" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "timeline_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"awb" text NOT NULL,
	"conversation_id" text NOT NULL,
	"type" "event_type" NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tms_writes" (
	"idempotency_key" text PRIMARY KEY NOT NULL,
	"awb" text NOT NULL,
	"action" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" "write_status" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "voice_calls" (
	"id" serial PRIMARY KEY NOT NULL,
	"conversation_id" text NOT NULL,
	"kind" "voice_kind" NOT NULL,
	"status" text NOT NULL,
	"twilio_sid" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "llm_usage" ADD CONSTRAINT "llm_usage_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timeline_events" ADD CONSTRAINT "timeline_events_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_calls" ADD CONSTRAINT "voice_calls_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversations_awb_idx" ON "conversations" USING btree ("awb");--> statement-breakpoint
CREATE INDEX "conversations_status_contact_idx" ON "conversations" USING btree ("status","first_contact_at");--> statement-breakpoint
CREATE INDEX "llm_usage_conversation_idx" ON "llm_usage" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "messages_conversation_idx" ON "messages" USING btree ("conversation_id","id");--> statement-breakpoint
CREATE INDEX "timeline_conversation_idx" ON "timeline_events" USING btree ("conversation_id","id");--> statement-breakpoint
CREATE INDEX "timeline_awb_idx" ON "timeline_events" USING btree ("awb","id");--> statement-breakpoint
CREATE INDEX "voice_calls_conversation_idx" ON "voice_calls" USING btree ("conversation_id");