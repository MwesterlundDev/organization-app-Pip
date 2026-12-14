CREATE TABLE `events` (
	`event_id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`type` text NOT NULL,
	`hlc` text NOT NULL,
	`device_id` text NOT NULL,
	`created_at` text NOT NULL,
	`schema_version` integer NOT NULL,
	`payload` text NOT NULL,
	`conversation` text,
	`ingest_id` text,
	`synced` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE INDEX `events_task_idx` ON `events` (`task_id`,`hlc`);--> statement-breakpoint
CREATE INDEX `events_outbox_idx` ON `events` (`synced`,`created_at`);--> statement-breakpoint
CREATE TABLE `sync_state` (
	`id` integer PRIMARY KEY NOT NULL,
	`device_id` text NOT NULL,
	`cursor` text,
	`hlc_wall_ms` integer NOT NULL,
	`hlc_counter` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `tasks` (
	`task_id` text PRIMARY KEY NOT NULL,
	`raw_text` text NOT NULL,
	`source` text NOT NULL,
	`title` text,
	`attachments` text NOT NULL,
	`status` text NOT NULL,
	`closed_at` text,
	`drop_reason` text,
	`scheduled_for` text,
	`first_step` text,
	`deadline` text,
	`is_desk_job` integer NOT NULL,
	`is_urgent` integer NOT NULL,
	`start_count` integer NOT NULL,
	`last_started_at` text,
	`created_at` text NOT NULL,
	`field_clocks` text NOT NULL,
	`latest_version` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `tasks_status_deadline_idx` ON `tasks` (`status`,`deadline`);