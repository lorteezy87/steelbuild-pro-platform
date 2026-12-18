ALTER TABLE `agent_events` ADD `reason` varchar(24);--> statement-breakpoint
ALTER TABLE `agent_items` ADD `snoozedUntil` date;--> statement-breakpoint
ALTER TABLE `agent_items` ADD `assignedUserId` int;--> statement-breakpoint
ALTER TABLE `agent_items` ADD `assignedBy` int;--> statement-breakpoint
ALTER TABLE `agent_items` ADD `decisionReason` varchar(24);--> statement-breakpoint
ALTER TABLE `agent_items` ADD `decisionNote` varchar(255);--> statement-breakpoint
ALTER TABLE `agent_items` ADD `remindStage` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_items` ADD `remindedAt` timestamp;--> statement-breakpoint
ALTER TABLE `agent_items` ADD CONSTRAINT `agent_items_assignedUserId_users_id_fk` FOREIGN KEY (`assignedUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;