CREATE TABLE `crew_members` (
	`id` int AUTO_INCREMENT NOT NULL,
	`crewId` int NOT NULL,
	`userId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `crew_members_id` PRIMARY KEY(`id`),
	CONSTRAINT `crew_members_uq` UNIQUE(`crewId`,`userId`)
);
--> statement-breakpoint
CREATE TABLE `crews` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(128) NOT NULL,
	`leadUserId` int,
	`createdBy` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `crews_id` PRIMARY KEY(`id`),
	CONSTRAINT `crews_name_uq` UNIQUE(`name`)
);
--> statement-breakpoint
ALTER TABLE `task_assignments` ADD `crewId` int;--> statement-breakpoint
ALTER TABLE `crew_members` ADD CONSTRAINT `crew_members_crewId_crews_id_fk` FOREIGN KEY (`crewId`) REFERENCES `crews`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `crew_members` ADD CONSTRAINT `crew_members_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `crews` ADD CONSTRAINT `crews_leadUserId_users_id_fk` FOREIGN KEY (`leadUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `crews` ADD CONSTRAINT `crews_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `crew_members_user` ON `crew_members` (`userId`);--> statement-breakpoint
ALTER TABLE `task_assignments` ADD CONSTRAINT `task_assignments_crewId_crews_id_fk` FOREIGN KEY (`crewId`) REFERENCES `crews`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `ta_crew` ON `task_assignments` (`crewId`);