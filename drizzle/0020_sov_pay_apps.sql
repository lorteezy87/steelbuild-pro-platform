CREATE TABLE `pay_app_lines` (
	`id` int AUTO_INCREMENT NOT NULL,
	`payAppId` int NOT NULL,
	`sovLineId` int NOT NULL,
	`thisPeriod` double NOT NULL DEFAULT 0,
	`stored` double NOT NULL DEFAULT 0,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `pay_app_lines_id` PRIMARY KEY(`id`),
	CONSTRAINT `payappline_app_line` UNIQUE(`payAppId`,`sovLineId`)
);
--> statement-breakpoint
CREATE TABLE `pay_apps` (
	`id` int AUTO_INCREMENT NOT NULL,
	`projectId` int NOT NULL,
	`number` int NOT NULL,
	`periodTo` date NOT NULL,
	`applicationDate` date,
	`status` varchar(16) NOT NULL DEFAULT 'draft',
	`retainagePct` double NOT NULL DEFAULT 0,
	`storedRetainagePct` double NOT NULL DEFAULT 0,
	`notes` varchar(1000),
	`createdBy` int,
	`submittedBy` int,
	`submittedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `pay_apps_id` PRIMARY KEY(`id`),
	CONSTRAINT `payapp_project_number` UNIQUE(`projectId`,`number`)
);
--> statement-breakpoint
CREATE TABLE `sov_lines` (
	`id` int AUTO_INCREMENT NOT NULL,
	`projectId` int NOT NULL,
	`section` varchar(16) NOT NULL DEFAULT 'base',
	`itemNo` int NOT NULL,
	`description` varchar(300) NOT NULL,
	`scheduledValue` double NOT NULL DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `sov_lines_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `payappline_line` ON `pay_app_lines` (`sovLineId`);--> statement-breakpoint
CREATE INDEX `sov_project` ON `sov_lines` (`projectId`);