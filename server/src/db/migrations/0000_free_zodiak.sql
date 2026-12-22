CREATE TABLE `balls` (
	`id` text PRIMARY KEY NOT NULL,
	`match_id` text NOT NULL,
	`seq` integer NOT NULL,
	`cycle` integer NOT NULL,
	`innings` integer NOT NULL,
	`over` integer NOT NULL,
	`ball_in_over` integer NOT NULL,
	`batter` text NOT NULL,
	`bowler` text NOT NULL,
	`runs` integer NOT NULL,
	`extra_type` text DEFAULT 'none' NOT NULL,
	`extra_runs` integer DEFAULT 0 NOT NULL,
	`is_legal` integer DEFAULT true NOT NULL,
	`is_wicket` integer DEFAULT false NOT NULL,
	`wicket_type` text,
	`commentary` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`match_id`) REFERENCES `matches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `chat_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`match_id` text NOT NULL,
	`user_id` text NOT NULL,
	`text` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`match_id`) REFERENCES `matches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `matches` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'live' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE `over_results` (
	`id` text PRIMARY KEY NOT NULL,
	`match_id` text NOT NULL,
	`cycle` integer NOT NULL,
	`innings` integer NOT NULL,
	`over` integer NOT NULL,
	`actual_runs` integer NOT NULL,
	`actual_bucket` text NOT NULL,
	`scored_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`match_id`) REFERENCES `matches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `predictions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`match_id` text NOT NULL,
	`cycle` integer NOT NULL,
	`innings` integer NOT NULL,
	`over` integer NOT NULL,
	`bucket` text NOT NULL,
	`points` integer,
	`scored_at` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`match_id`) REFERENCES `matches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`password_hash` text NOT NULL,
	`name` text NOT NULL,
	`role` text DEFAULT 'fan' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `balls_match_seq_unique` ON `balls` (`match_id`,`seq`);--> statement-breakpoint
CREATE INDEX `balls_match_cycle_innings_over_ball_idx` ON `balls` (`match_id`,`cycle`,`innings`,`over`,`ball_in_over`);--> statement-breakpoint
CREATE INDEX `chat_messages_match_created_idx` ON `chat_messages` (`match_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `over_results_match_cycle_innings_over_unique` ON `over_results` (`match_id`,`cycle`,`innings`,`over`);--> statement-breakpoint
CREATE UNIQUE INDEX `predictions_user_match_cycle_innings_over_unique` ON `predictions` (`user_id`,`match_id`,`cycle`,`innings`,`over`);--> statement-breakpoint
CREATE INDEX `predictions_match_user_idx` ON `predictions` (`match_id`,`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);