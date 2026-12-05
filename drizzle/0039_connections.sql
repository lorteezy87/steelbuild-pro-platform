CREATE TABLE `calendar_events` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`provider` varchar(24) NOT NULL,
	`projectId` int NOT NULL,
	`sourceType` varchar(16) NOT NULL,
	`sourceId` int NOT NULL,
	`externalId` varchar(255) NOT NULL,
	`contentHash` varchar(64) NOT NULL,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `calendar_events_id` PRIMARY KEY(`id`),
	CONSTRAINT `ce_source` UNIQUE(`userId`,`provider`,`sourceType`,`sourceId`)
);
--> statement-breakpoint
CREATE TABLE `calendar_subscriptions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`provider` varchar(24) NOT NULL,
	`projectId` int NOT NULL,
	`lastSyncAt` timestamp,
	`lastSyncError` varchar(500),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `calendar_subscriptions_id` PRIMARY KEY(`id`),
	CONSTRAINT `cs_user_provider_project` UNIQUE(`userId`,`provider`,`projectId`)
);
--> statement-breakpoint
CREATE TABLE `oauth_connections` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`provider` varchar(24) NOT NULL,
	`sealedTokens` text NOT NULL,
	`account` varchar(320),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `oauth_connections_id` PRIMARY KEY(`id`),
	CONSTRAINT `oc_user_provider` UNIQUE(`userId`,`provider`)
);
--> statement-breakpoint
CREATE TABLE `oauth_states` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`provider` varchar(24) NOT NULL,
	`stateHash` varchar(64) NOT NULL,
	`sealedVerifier` text NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `oauth_states_id` PRIMARY KEY(`id`),
	CONSTRAINT `os_state` UNIQUE(`stateHash`)
);
--> statement-breakpoint
CREATE INDEX `ce_project` ON `calendar_events` (`projectId`);--> statement-breakpoint
CREATE INDEX `cs_project` ON `calendar_subscriptions` (`projectId`);--> statement-breakpoint
CREATE INDEX `os_user` ON `oauth_states` (`userId`);