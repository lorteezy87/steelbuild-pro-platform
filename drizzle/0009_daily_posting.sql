CREATE TABLE `daily_report_postings` (
	`id` int AUTO_INCREMENT NOT NULL,
	`reportId` int NOT NULL,
	`action` varchar(16) NOT NULL,
	`requestId` varchar(64),
	`actorId` int NOT NULL,
	`reversesId` int,
	`recomputedAt` timestamp,
	`snapshot` json NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `daily_report_postings_id` PRIMARY KEY(`id`),
	CONSTRAINT `drposting_request` UNIQUE(`reportId`,`requestId`)
);
--> statement-breakpoint
CREATE INDEX `drposting_report` ON `daily_report_postings` (`reportId`);