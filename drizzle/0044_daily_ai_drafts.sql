CREATE TABLE `daily_ai_drafts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`projectId` int NOT NULL,
	`reportId` int,
	`userId` int,
	`lines` json NOT NULL,
	`photosRead` int NOT NULL DEFAULT 0,
	`costUsd` double NOT NULL DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`submittedAt` timestamp,
	`hoursKept` boolean,
	`tonsKept` boolean,
	`outcome` json,
	CONSTRAINT `daily_ai_drafts_id` PRIMARY KEY(`id`),
	CONSTRAINT `daily_ai_drafts_projectId_projects_id_fk` FOREIGN KEY (`projectId`) REFERENCES `projects`(`id`) ON DELETE cascade ON UPDATE no action,
	CONSTRAINT `daily_ai_drafts_reportId_daily_reports_id_fk` FOREIGN KEY (`reportId`) REFERENCES `daily_reports`(`id`) ON DELETE set null ON UPDATE no action,
	INDEX `dad_project` (`projectId`,`createdAt`),
	INDEX `dad_report` (`reportId`)
);
