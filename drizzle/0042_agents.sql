CREATE TABLE `agent_items` (
	`id` int AUTO_INCREMENT NOT NULL,
	`agent` varchar(16) NOT NULL,
	`dedupeKey` varchar(160) NOT NULL,
	`rule` varchar(32) NOT NULL,
	`projectId` int,
	`severity` varchar(8) NOT NULL,
	`title` varchar(255) NOT NULL,
	`detail` varchar(500),
	`why` text NOT NULL,
	`link` varchar(500),
	`needBy` date,
	`action` json,
	`status` varchar(12) NOT NULL DEFAULT 'open',
	`viewPriv` varchar(32) NOT NULL DEFAULT 'project.view',
	`decidePriv` varchar(32) NOT NULL DEFAULT 'project.edit',
	`financial` boolean NOT NULL DEFAULT false,
	`firstSeenAt` timestamp NOT NULL DEFAULT (now()),
	`lastSeenAt` timestamp NOT NULL DEFAULT (now()),
	`decision` varchar(12),
	`decidedBy` int,
	`decidedAt` timestamp,
	`result` varchar(500),
	`resolvedAt` timestamp,
	CONSTRAINT `agent_items_id` PRIMARY KEY(`id`),
	CONSTRAINT `agent_item_key` UNIQUE(`dedupeKey`)
);
--> statement-breakpoint
ALTER TABLE `agent_items` ADD CONSTRAINT `agent_items_projectId_projects_id_fk` FOREIGN KEY (`projectId`) REFERENCES `projects`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `agent_item_status` ON `agent_items` (`status`,`agent`);--> statement-breakpoint
CREATE INDEX `agent_item_project` ON `agent_items` (`projectId`,`status`);--> statement-breakpoint
CREATE INDEX `agent_item_decided` ON `agent_items` (`decidedAt`);