ALTER TABLE `drawing_reviews` ADD `status` varchar(12) DEFAULT 'done' NOT NULL;--> statement-breakpoint
ALTER TABLE `drawing_reviews` ADD `error` varchar(500);