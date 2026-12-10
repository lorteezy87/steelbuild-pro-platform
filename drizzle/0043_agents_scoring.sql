CREATE TABLE `agent_events` (
	`id` int AUTO_INCREMENT NOT NULL,
	`itemId` int NOT NULL,
	`agent` varchar(16) NOT NULL,
	`rule` varchar(32) NOT NULL,
	`event` varchar(12) NOT NULL,
	`userId` int,
	`score` int NOT NULL DEFAULT 0,
	`at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `agent_events_id` PRIMARY KEY(`id`),
	CONSTRAINT `agent_events_itemId_agent_items_id_fk` FOREIGN KEY (`itemId`) REFERENCES `agent_items`(`id`) ON DELETE cascade ON UPDATE no action,
	CONSTRAINT `agent_events_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action,
	INDEX `agent_event_rule` (`agent`,`rule`,`at`),
	INDEX `agent_event_item` (`itemId`)
);
--> statement-breakpoint
ALTER TABLE `agent_items`
	ADD `score` int DEFAULT 0 NOT NULL,
	ADD `scoreWhy` varchar(255),
	ADD `floatDays` double,
	ADD `ownerUserId` int,
	ADD `ownerName` varchar(120),
	ADD `costPerDay` double,
	ADD `dollarsAtRisk` double,
	ADD `chainKey` varchar(32),
	ADD `links` json,
	ADD `ignoredAt` timestamp;
