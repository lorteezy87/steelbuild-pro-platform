CREATE TABLE `crew_roster` (
	`id` int AUTO_INCREMENT NOT NULL,
	`weekStart` date NOT NULL,
	`userId` int NOT NULL,
	`projectId` int NOT NULL,
	`createdBy` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `crew_roster_id` PRIMARY KEY(`id`),
	CONSTRAINT `crw_uq` UNIQUE(`weekStart`,`userId`,`projectId`)
);
--> statement-breakpoint
ALTER TABLE `crew_roster` ADD CONSTRAINT `crew_roster_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `crew_roster` ADD CONSTRAINT `crew_roster_projectId_projects_id_fk` FOREIGN KEY (`projectId`) REFERENCES `projects`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `crew_roster` ADD CONSTRAINT `crew_roster_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `crw_project` ON `crew_roster` (`projectId`,`weekStart`);