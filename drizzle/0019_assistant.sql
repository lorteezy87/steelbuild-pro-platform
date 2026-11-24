CREATE TABLE `assistant_memories` (
	`id` int AUTO_INCREMENT NOT NULL,
	`kind` varchar(16) NOT NULL,
	`scope` varchar(8) NOT NULL,
	`ownerUserId` int,
	`projectId` int,
	`body` varchar(600) NOT NULL,
	`source` varchar(12) NOT NULL,
	`status` varchar(12) NOT NULL DEFAULT 'active',
	`financial` boolean NOT NULL DEFAULT false,
	`createdBy` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`lastUsedAt` timestamp,
	`dueDate` date,
	`notifiedAt` timestamp,
	`reviewAfter` date,
	CONSTRAINT `assistant_memories_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `assistant_memory_links` (
	`id` int AUTO_INCREMENT NOT NULL,
	`memoryId` int NOT NULL,
	`relation` varchar(16) NOT NULL,
	`targetId` varchar(64) NOT NULL,
	CONSTRAINT `assistant_memory_links_id` PRIMARY KEY(`id`),
	CONSTRAINT `aml_uq` UNIQUE(`memoryId`,`relation`,`targetId`)
);
--> statement-breakpoint
CREATE TABLE `assistant_usage` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`month` varchar(7) NOT NULL,
	`model` varchar(64) NOT NULL,
	`inputTokens` int NOT NULL,
	`outputTokens` int NOT NULL,
	`costUsd` double NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `assistant_usage_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `am_user` ON `assistant_memories` (`ownerUserId`,`status`,`kind`);--> statement-breakpoint
CREATE INDEX `am_job` ON `assistant_memories` (`projectId`,`status`,`kind`);--> statement-breakpoint
CREATE INDEX `am_due` ON `assistant_memories` (`status`,`kind`,`dueDate`);--> statement-breakpoint
CREATE INDEX `aml_target` ON `assistant_memory_links` (`relation`,`targetId`);--> statement-breakpoint
CREATE INDEX `au_month` ON `assistant_usage` (`month`);