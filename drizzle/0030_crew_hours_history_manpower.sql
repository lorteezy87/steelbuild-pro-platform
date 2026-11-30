CREATE TABLE `manpower_needs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`projectId` int NOT NULL,
	`day` date NOT NULL,
	`headcount` int NOT NULL,
	`updatedBy` int,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `manpower_needs_id` PRIMARY KEY(`id`),
	CONSTRAINT `mpn_uq` UNIQUE(`projectId`,`day`)
);
--> statement-breakpoint
CREATE TABLE `manpower_out` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`day` date NOT NULL,
	`reason` varchar(120),
	`createdBy` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `manpower_out_id` PRIMARY KEY(`id`),
	CONSTRAINT `mpo_uq` UNIQUE(`userId`,`day`)
);
--> statement-breakpoint
CREATE TABLE `time_entry_history` (
	`id` int AUTO_INCREMENT NOT NULL,
	`batchId` varchar(32) NOT NULL,
	`action` varchar(8) NOT NULL,
	`source` varchar(16) NOT NULL,
	`entryId` int NOT NULL,
	`actorId` int NOT NULL,
	`actorName` varchar(200) NOT NULL,
	`workerId` int NOT NULL,
	`workerName` varchar(200) NOT NULL,
	`projectId` int NOT NULL,
	`projectLabel` varchar(300) NOT NULL,
	`timeCodeId` int,
	`timeCodeName` varchar(128),
	`entryDate` date NOT NULL,
	`hoursBefore` double,
	`hoursAfter` double,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `time_entry_history_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `manpower_needs` ADD CONSTRAINT `manpower_needs_projectId_projects_id_fk` FOREIGN KEY (`projectId`) REFERENCES `projects`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `manpower_needs` ADD CONSTRAINT `manpower_needs_updatedBy_users_id_fk` FOREIGN KEY (`updatedBy`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `manpower_out` ADD CONSTRAINT `manpower_out_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `manpower_out` ADD CONSTRAINT `manpower_out_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `mpn_day` ON `manpower_needs` (`day`);--> statement-breakpoint
CREATE INDEX `mpo_day` ON `manpower_out` (`day`);--> statement-breakpoint
CREATE INDEX `teh_date` ON `time_entry_history` (`entryDate`);--> statement-breakpoint
CREATE INDEX `teh_worker` ON `time_entry_history` (`workerId`,`entryDate`);--> statement-breakpoint
CREATE INDEX `teh_project` ON `time_entry_history` (`projectId`,`entryDate`);--> statement-breakpoint
CREATE INDEX `teh_created` ON `time_entry_history` (`createdAt`);