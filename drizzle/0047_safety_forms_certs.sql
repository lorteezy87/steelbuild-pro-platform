CREATE TABLE `certifications` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`kind` varchar(32) NOT NULL,
	`name` varchar(128) NOT NULL DEFAULT '',
	`number` varchar(64) NOT NULL DEFAULT '',
	`issuer` varchar(128) NOT NULL DEFAULT '',
	`issuedOn` date,
	`expiresOn` date,
	`createdBy` int,
	`updatedBy` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `certifications_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `safety_form_signatures` (
	`id` int AUTO_INCREMENT NOT NULL,
	`formId` int NOT NULL,
	`userId` int,
	`name` varchar(128) NOT NULL,
	`company` varchar(128) NOT NULL DEFAULT '',
	`signedAt` timestamp NOT NULL DEFAULT (now()),
	`signedBy` int,
	CONSTRAINT `safety_form_signatures_id` PRIMARY KEY(`id`),
	CONSTRAINT `sfs_form_user` UNIQUE(`formId`,`userId`)
);
--> statement-breakpoint
CREATE TABLE `safety_forms` (
	`id` int AUTO_INCREMENT NOT NULL,
	`projectId` int NOT NULL,
	`kind` varchar(12) NOT NULL,
	`formDate` date NOT NULL,
	`title` varchar(200) NOT NULL,
	`taskId` int,
	`location` varchar(160) NOT NULL DEFAULT '',
	`notes` text,
	`steps` json NOT NULL,
	`ppe` json NOT NULL,
	`permits` json NOT NULL,
	`stopWork` text,
	`status` varchar(8) NOT NULL DEFAULT 'draft',
	`leaderId` int,
	`createdBy` int,
	`updatedBy` int,
	`completedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `safety_forms_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `certifications` ADD CONSTRAINT `certifications_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `safety_form_signatures` ADD CONSTRAINT `safety_form_signatures_formId_safety_forms_id_fk` FOREIGN KEY (`formId`) REFERENCES `safety_forms`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `safety_form_signatures` ADD CONSTRAINT `safety_form_signatures_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `safety_forms` ADD CONSTRAINT `safety_forms_projectId_projects_id_fk` FOREIGN KEY (`projectId`) REFERENCES `projects`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `safety_forms` ADD CONSTRAINT `safety_forms_taskId_tasks_id_fk` FOREIGN KEY (`taskId`) REFERENCES `tasks`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `cert_user` ON `certifications` (`userId`);--> statement-breakpoint
CREATE INDEX `cert_expires` ON `certifications` (`expiresOn`);--> statement-breakpoint
CREATE INDEX `sfs_form` ON `safety_form_signatures` (`formId`);--> statement-breakpoint
CREATE INDEX `sf_project_date` ON `safety_forms` (`projectId`,`formDate`);