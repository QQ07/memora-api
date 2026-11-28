CREATE TABLE `album_photos` (
	`owner_id` text NOT NULL,
	`album_id` text NOT NULL,
	`photo_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`album_id`, `photo_id`),
	FOREIGN KEY (`owner_id`,`album_id`) REFERENCES `albums`(`owner_id`,`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`owner_id`,`photo_id`) REFERENCES `photos`(`owner_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `album_photos_owner_photo_idx` ON `album_photos` (`owner_id`,`photo_id`);--> statement-breakpoint
CREATE TABLE `albums` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `albums_owner_id_unique` ON `albums` (`owner_id`,`id`);--> statement-breakpoint
CREATE INDEX `albums_owner_created_at_idx` ON `albums` (`owner_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `journal_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`photo_owner_id` text,
	`photo_id` text,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`photo_owner_id`,`photo_id`) REFERENCES `photos`(`owner_id`,`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "journal_entries_photo_owner_matches_entry_owner" CHECK(("journal_entries"."photo_id" IS NULL AND "journal_entries"."photo_owner_id" IS NULL) OR ("journal_entries"."photo_id" IS NOT NULL AND "journal_entries"."photo_owner_id" = "journal_entries"."owner_id"))
);
--> statement-breakpoint
CREATE INDEX `journal_entries_owner_created_at_idx` ON `journal_entries` (`owner_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `journal_entries_photo_id_idx` ON `journal_entries` (`photo_id`);--> statement-breakpoint
CREATE TABLE `photos` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`storage_key` text NOT NULL,
	`content_type` text NOT NULL,
	`byte_size` integer NOT NULL,
	`caption` text,
	`location` text,
	`taken_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `photos_storage_key_unique` ON `photos` (`storage_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `photos_owner_id_unique` ON `photos` (`owner_id`,`id`);--> statement-breakpoint
CREATE INDEX `photos_owner_created_at_idx` ON `photos` (`owner_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `photos_owner_taken_at_idx` ON `photos` (`owner_id`,`taken_at`);--> statement-breakpoint
CREATE TABLE `user_preferences` (
	`user_id` text PRIMARY KEY NOT NULL,
	`week_starts_monday` integer DEFAULT true NOT NULL,
	`compact_gallery` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
