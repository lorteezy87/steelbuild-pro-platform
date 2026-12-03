CREATE TABLE `procore_connections` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`sealedTokens` text NOT NULL,
	`procoreLogin` varchar(320),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `procore_connections_id` PRIMARY KEY(`id`),
	CONSTRAINT `pc_user` UNIQUE(`userId`)
);
--> statement-breakpoint
CREATE TABLE `procore_links` (
	`id` int AUTO_INCREMENT NOT NULL,
	`projectId` int NOT NULL,
	`procoreCompanyId` bigint NOT NULL,
	`procoreCompanyName` varchar(255),
	`procoreProjectId` bigint NOT NULL,
	`procoreProjectName` varchar(255),
	`linkedByUserId` int NOT NULL,
	`lastSyncAt` timestamp,
	`lastSyncError` varchar(500),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `procore_links_id` PRIMARY KEY(`id`),
	CONSTRAINT `pl_project` UNIQUE(`projectId`)
);
--> statement-breakpoint
CREATE TABLE `procore_oauth_states` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`stateHash` varchar(64) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `procore_oauth_states_id` PRIMARY KEY(`id`),
	CONSTRAINT `pos_state` UNIQUE(`stateHash`)
);
--> statement-breakpoint
CREATE TABLE `procore_records` (
	`id` int AUTO_INCREMENT NOT NULL,
	`projectId` int NOT NULL,
	`kind` varchar(16) NOT NULL,
	`externalId` varchar(32) NOT NULL,
	`number` varchar(64),
	`title` varchar(500),
	`status` varchar(64),
	`dueDate` date,
	`ballInCourt` varchar(255),
	`revision` varchar(64),
	`discipline` varchar(128),
	`externalUpdatedAt` timestamp,
	`syncedAt` timestamp NOT NULL,
	CONSTRAINT `procore_records_id` PRIMARY KEY(`id`),
	CONSTRAINT `pr_record` UNIQUE(`projectId`,`kind`,`externalId`)
);
--> statement-breakpoint
CREATE INDEX `pos_user` ON `procore_oauth_states` (`userId`);--> statement-breakpoint
CREATE INDEX `pr_project_kind` ON `procore_records` (`projectId`,`kind`);