CREATE TABLE `agent_job_mutes` (
	`id` int AUTO_INCREMENT NOT NULL,
	`projectId` int NOT NULL,
	`agent` varchar(16) NOT NULL,
	`rule` varchar(32),
	`until` date,
	`mutedBy` int,
	`at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `agent_job_mutes_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `agent_rule_changes` (
	`id` int AUTO_INCREMENT NOT NULL,
	`kind` varchar(12) NOT NULL,
	`subject` varchar(80) NOT NULL,
	`before` json,
	`after` json,
	`userId` int,
	`at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `agent_rule_changes_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `agent_rule_settings` (
	`id` int AUTO_INCREMENT NOT NULL,
	`agent` varchar(16) NOT NULL,
	`rule` varchar(32) NOT NULL,
	`enabled` boolean NOT NULL DEFAULT true,
	`updatedBy` int,
	`updatedAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `agent_rule_settings_id` PRIMARY KEY(`id`),
	CONSTRAINT `agent_rule_setting_key` UNIQUE(`agent`,`rule`)
);
--> statement-breakpoint
ALTER TABLE `agent_job_mutes` ADD CONSTRAINT `agent_job_mutes_projectId_projects_id_fk` FOREIGN KEY (`projectId`) REFERENCES `projects`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `agent_job_mutes` ADD CONSTRAINT `agent_job_mutes_mutedBy_users_id_fk` FOREIGN KEY (`mutedBy`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `agent_rule_changes` ADD CONSTRAINT `agent_rule_changes_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `agent_rule_settings` ADD CONSTRAINT `agent_rule_settings_updatedBy_users_id_fk` FOREIGN KEY (`updatedBy`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `agent_job_mute_project` ON `agent_job_mutes` (`projectId`);--> statement-breakpoint
CREATE INDEX `agent_rule_change_at` ON `agent_rule_changes` (`at`);