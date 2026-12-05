CREATE TABLE `document_folders` (
	`id` int AUTO_INCREMENT NOT NULL,
	`projectId` int NOT NULL,
	`parentId` int,
	`name` varchar(120) NOT NULL,
	`createdBy` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `document_folders_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `documents` ADD `folderId` int;--> statement-breakpoint
CREATE INDEX `docfolder_project` ON `document_folders` (`projectId`,`parentId`);--> statement-breakpoint
CREATE INDEX `doc_folder` ON `documents` (`projectId`,`folderId`);