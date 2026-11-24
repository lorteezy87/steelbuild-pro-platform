CREATE TABLE `lift_plans` (
	`id` int AUTO_INCREMENT NOT NULL,
	`projectId` int NOT NULL,
	`name` varchar(160) NOT NULL,
	`status` varchar(12) NOT NULL DEFAULT 'draft',
	`version` int NOT NULL DEFAULT 1,
	`data` json NOT NULL,
	`createdBy` int,
	`updatedBy` int,
	`issuedBy` int,
	`issuedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `lift_plans_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `lp_project` ON `lift_plans` (`projectId`,`updatedAt`);