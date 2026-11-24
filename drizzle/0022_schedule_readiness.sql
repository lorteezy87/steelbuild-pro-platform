CREATE TABLE `readiness_records` (
	`id` int AUTO_INCREMENT NOT NULL,
	`projectId` int NOT NULL,
	`kind` varchar(12) NOT NULL,
	`ref` varchar(200) NOT NULL,
	`status` varchar(12) NOT NULL DEFAULT 'open',
	`forecastDate` date,
	`actualDate` date,
	`linkType` varchar(12) NOT NULL DEFAULT 'none',
	`linkId` int,
	`notes` varchar(1000),
	`createdBy` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `readiness_records_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `task_gates` (
	`id` int AUTO_INCREMENT NOT NULL,
	`projectId` int NOT NULL,
	`taskId` int NOT NULL,
	`recordId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `task_gates_id` PRIMARY KEY(`id`),
	CONSTRAINT `task_gate_uq` UNIQUE(`taskId`,`recordId`)
);
--> statement-breakpoint
ALTER TABLE `tasks` ADD `driver` varchar(48);--> statement-breakpoint
CREATE INDEX `readiness_project` ON `readiness_records` (`projectId`);--> statement-breakpoint
CREATE INDEX `task_gate_record` ON `task_gates` (`recordId`);--> statement-breakpoint
CREATE INDEX `task_gate_project` ON `task_gates` (`projectId`);