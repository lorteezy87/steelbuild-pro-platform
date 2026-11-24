CREATE TABLE `model_import_elements` (
	`id` int AUTO_INCREMENT NOT NULL,
	`importId` int NOT NULL,
	`projectId` int NOT NULL,
	`guid` varchar(32) NOT NULL,
	`ifcType` varchar(64) NOT NULL,
	`name` varchar(255),
	`pieceMark` varchar(120),
	`profile` varchar(120),
	`material` varchar(120),
	`lengthFt` double,
	`weightLb` double,
	`storey` varchar(120),
	`cx` double,
	`cy` double,
	`cz` double,
	CONSTRAINT `model_import_elements_id` PRIMARY KEY(`id`),
	CONSTRAINT `mie_import_guid` UNIQUE(`importId`,`guid`)
);
--> statement-breakpoint
CREATE TABLE `model_imports` (
	`id` int AUTO_INCREMENT NOT NULL,
	`projectId` int NOT NULL,
	`name` varchar(160) NOT NULL,
	`format` varchar(8) NOT NULL,
	`fileName` varchar(255) NOT NULL,
	`fileKey` varchar(500) NOT NULL,
	`sizeBytes` int NOT NULL,
	`sha256` varchar(64) NOT NULL,
	`status` varchar(12) NOT NULL DEFAULT 'processing',
	`elementCount` int NOT NULL DEFAULT 0,
	`meta` json,
	`transform` json,
	`visible` boolean NOT NULL DEFAULT true,
	`errorMessage` varchar(500),
	`version` int NOT NULL DEFAULT 1,
	`isDeleted` boolean NOT NULL DEFAULT false,
	`createdBy` int,
	`updatedBy` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `model_imports_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `mie_project_guid` ON `model_import_elements` (`projectId`,`guid`);--> statement-breakpoint
CREATE INDEX `mi_project` ON `model_imports` (`projectId`,`isDeleted`);