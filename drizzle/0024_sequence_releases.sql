CREATE TABLE `sequence_releases` (
	`id` int AUTO_INCREMENT NOT NULL,
	`projectId` int NOT NULL,
	`sequenceTaskId` int NOT NULL,
	`reviewDate` date,
	`gates` json NOT NULL,
	`blockerOwner` varchar(120),
	`nextAction` varchar(500),
	`actionDue` date,
	`released` boolean NOT NULL DEFAULT false,
	`releasedBy` varchar(120),
	`releasedByUserId` int,
	`releaseDate` date,
	`reference` varchar(200),
	`createdBy` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `sequence_releases_id` PRIMARY KEY(`id`),
	CONSTRAINT `seq_release_uq` UNIQUE(`sequenceTaskId`)
);
--> statement-breakpoint
CREATE INDEX `seq_release_project` ON `sequence_releases` (`projectId`);