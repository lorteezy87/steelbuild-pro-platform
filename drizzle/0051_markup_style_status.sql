ALTER TABLE `drawing_marks` ADD `style` json;--> statement-breakpoint
ALTER TABLE `drawing_marks` ADD `status` varchar(12) DEFAULT 'open' NOT NULL;--> statement-breakpoint
ALTER TABLE `drawing_marks` ADD `statusBy` int;--> statement-breakpoint
ALTER TABLE `drawing_marks` ADD `statusAt` timestamp;--> statement-breakpoint
ALTER TABLE `drawing_marks` ADD `deletedAt` timestamp;