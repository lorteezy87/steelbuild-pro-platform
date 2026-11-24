CREATE TABLE `dashboard_templates` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(200) NOT NULL,
	`description` text,
	`category` varchar(48),
	`widgets` json NOT NULL,
	`filters` json,
	`createdBy` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `dashboard_templates_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `equipment_bookings` (
	`id` int AUTO_INCREMENT NOT NULL,
	`equipmentId` int NOT NULL,
	`projectId` int NOT NULL,
	`taskId` int,
	`startDate` date NOT NULL,
	`endDate` date NOT NULL,
	`status` varchar(16) NOT NULL DEFAULT 'planned',
	`operator` varchar(200),
	`notes` varchar(1000),
	`createdBy` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `equipment_bookings_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `report_schedules` (
	`id` int AUTO_INCREMENT NOT NULL,
	`reportId` int NOT NULL,
	`ownerId` int NOT NULL,
	`frequency` varchar(16) NOT NULL,
	`dayOfWeek` int,
	`dayOfMonth` int,
	`hour` int NOT NULL DEFAULT 6,
	`recipientIds` json NOT NULL,
	`params` json,
	`isActive` boolean NOT NULL DEFAULT true,
	`lastRunAt` timestamp,
	`nextRunAt` timestamp,
	`lastError` varchar(500),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `report_schedules_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `report_snapshots` (
	`id` int AUTO_INCREMENT NOT NULL,
	`reportId` int NOT NULL,
	`scheduleId` int,
	`userId` int NOT NULL,
	`reportName` varchar(200) NOT NULL,
	`config` json NOT NULL,
	`params` json,
	`result` json NOT NULL,
	`rowCount` int NOT NULL DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `report_snapshots_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `saved_views` (
	`id` int AUTO_INCREMENT NOT NULL,
	`ownerId` int NOT NULL,
	`listKey` varchar(48) NOT NULL,
	`name` varchar(120) NOT NULL,
	`config` json NOT NULL,
	`isShared` boolean NOT NULL DEFAULT false,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `saved_views_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `user_prefs` (
	`userId` int NOT NULL,
	`prefs` json NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `user_prefs_userId` PRIMARY KEY(`userId`)
);
--> statement-breakpoint
ALTER TABLE `dashboards` ADD `description` text;--> statement-breakpoint
ALTER TABLE `dashboards` ADD `filters` json;--> statement-breakpoint
ALTER TABLE `dashboards` ADD `shareRoleIds` json;--> statement-breakpoint
ALTER TABLE `dashboards` ADD `templateKey` varchar(64);--> statement-breakpoint
CREATE INDEX `eb_equip` ON `equipment_bookings` (`equipmentId`,`startDate`);--> statement-breakpoint
CREATE INDEX `eb_project` ON `equipment_bookings` (`projectId`);--> statement-breakpoint
CREATE INDEX `rsch_report` ON `report_schedules` (`reportId`);--> statement-breakpoint
CREATE INDEX `rsch_next` ON `report_schedules` (`isActive`,`nextRunAt`);--> statement-breakpoint
CREATE INDEX `rsnap_user` ON `report_snapshots` (`userId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `rsnap_report` ON `report_snapshots` (`reportId`);--> statement-breakpoint
CREATE INDEX `sv_list` ON `saved_views` (`listKey`,`ownerId`);