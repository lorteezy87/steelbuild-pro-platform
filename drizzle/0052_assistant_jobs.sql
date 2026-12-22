CREATE TABLE `assistant_jobs` (
	`id` varchar(36) NOT NULL,
	`userId` int NOT NULL,
	`kind` varchar(32) NOT NULL,
	`activeKey` varchar(64),
	`startedAt` bigint NOT NULL,
	`beatAt` bigint NOT NULL,
	`finishedAt` bigint,
	`result` json,
	`error` json,
	CONSTRAINT `assistant_jobs_id` PRIMARY KEY(`id`),
	CONSTRAINT `aj_active` UNIQUE(`activeKey`)
);
--> statement-breakpoint
CREATE INDEX `aj_finished` ON `assistant_jobs` (`finishedAt`);