CREATE TABLE `agent_events` (
	`id` int AUTO_INCREMENT NOT NULL,
	`itemId` int NOT NULL,
	`agent` varchar(16) NOT NULL,
	`rule` varchar(32) NOT NULL,
	`event` varchar(12) NOT NULL,
	`userId` int,
	`score` int NOT NULL DEFAULT 0,
	`at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `agent_events_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `agent_items` ADD `score` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_items` ADD `scoreWhy` varchar(255);--> statement-breakpoint
ALTER TABLE `agent_items` ADD `floatDays` double;--> statement-breakpoint
ALTER TABLE `agent_items` ADD `ownerUserId` int;--> statement-breakpoint
ALTER TABLE `agent_items` ADD `ownerName` varchar(120);--> statement-breakpoint
ALTER TABLE `agent_items` ADD `costPerDay` double;--> statement-breakpoint
ALTER TABLE `agent_items` ADD `dollarsAtRisk` double;--> statement-breakpoint
ALTER TABLE `agent_items` ADD `chainKey` varchar(32);--> statement-breakpoint
ALTER TABLE `agent_items` ADD `links` json;--> statement-breakpoint
ALTER TABLE `agent_items` ADD `ignoredAt` timestamp;--> statement-breakpoint
ALTER TABLE `agent_events` ADD CONSTRAINT `agent_events_itemId_agent_items_id_fk` FOREIGN KEY (`itemId`) REFERENCES `agent_items`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `agent_events` ADD CONSTRAINT `agent_events_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `agent_event_rule` ON `agent_events` (`agent`,`rule`,`at`);--> statement-breakpoint
CREATE INDEX `agent_event_item` ON `agent_events` (`itemId`);