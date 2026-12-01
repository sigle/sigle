CREATE TABLE `post_revision` (
	`id` text PRIMARY KEY,
	`post_id` text NOT NULL,
	`revision` integer NOT NULL,
	`version` text NOT NULL,
	`arweave_tx_id` text NOT NULL CONSTRAINT `post_revision_arweave_tx_id_key` UNIQUE,
	`arweave_block_height` integer,
	`metadata_uri` text NOT NULL,
	`signature` text CONSTRAINT `post_revision_signature_key` UNIQUE,
	`content_hash` text NOT NULL,
	`user_id` text NOT NULL,
	`from_draft` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_post_revision_post_id_post_id_fk` FOREIGN KEY (`post_id`) REFERENCES `post`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_post_revision_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`)
);
--> statement-breakpoint
INSERT INTO `post_revision`(`id`, `post_id`, `revision`, `version`, `arweave_tx_id`, `arweave_block_height`, `metadata_uri`, `signature`, `content_hash`, `user_id`, `from_draft`, `created_at`) SELECT `post`.`id` || ':r1', `post`.`id`, 1, `post`.`version`, `post`.`arweave_tx_id`, `post`.`arweave_block_height`, `post`.`metadata_uri`, `post`.`signature`, COALESCE((SELECT `post_ots`.`content_hash` FROM `post_ots` WHERE `post_ots`.`post_id` = `post`.`id`), ''), `post`.`user_id`, CASE WHEN `post`.`draft_id` IS NOT NULL THEN 1 ELSE 0 END, `post`.`created_at` FROM `post`;--> statement-breakpoint
ALTER TABLE `draft` ADD `post_id` text REFERENCES post(id) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE `post` ADD `current_revision` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_post_ots` (
	`revision_id` text PRIMARY KEY,
	`post_id` text NOT NULL,
	`status` text DEFAULT 'PENDING' NOT NULL,
	`content_hash` text NOT NULL,
	`pending_proof` blob,
	`ots_tx_id` text,
	`bitcoin_block_height` integer,
	`bitcoin_block_hash` text,
	`bitcoin_timestamp` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_post_ots_revision_id_post_revision_id_fk` FOREIGN KEY (`revision_id`) REFERENCES `post_revision`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_post_ots_post_id_post_id_fk` FOREIGN KEY (`post_id`) REFERENCES `post`(`id`) ON DELETE CASCADE,
	CONSTRAINT "post_ots_status_check" CHECK("status" IN ('PENDING', 'UPGRADED', 'FAILED'))
);
--> statement-breakpoint
INSERT INTO `__new_post_ots`(`revision_id`, `post_id`, `status`, `content_hash`, `pending_proof`, `ots_tx_id`, `bitcoin_block_height`, `bitcoin_block_hash`, `bitcoin_timestamp`, `created_at`, `updated_at`) SELECT `post_id` || ':r1', `post_id`, `status`, `content_hash`, `pending_proof`, `ots_tx_id`, `bitcoin_block_height`, `bitcoin_block_hash`, `bitcoin_timestamp`, `created_at`, `updated_at` FROM `post_ots`;--> statement-breakpoint
DROP TABLE `post_ots`;--> statement-breakpoint
ALTER TABLE `__new_post_ots` RENAME TO `post_ots`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `post_ots_post_id_idx` ON `post_ots` (`post_id`);--> statement-breakpoint
CREATE INDEX `post_ots_status_idx` ON `post_ots` (`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `post_revision_post_id_revision_unique` ON `post_revision` (`post_id`,`revision`);--> statement-breakpoint
CREATE INDEX `post_revision_user_id_created_at_idx` ON `post_revision` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `post_revision_arweave_pending_idx` ON `post_revision` (`created_at`) WHERE arweave_block_height is null;