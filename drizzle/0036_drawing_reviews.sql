CREATE TABLE `drawing_reviews` (
	`id` int AUTO_INCREMENT NOT NULL,
	`projectId` int NOT NULL,
	`userId` int NOT NULL,
	`title` varchar(255) NOT NULL,
	`stage` varchar(16) NOT NULL DEFAULT 'unknown',
	`focus` varchar(1000),
	`sheets` json NOT NULL,
	`findings` json NOT NULL,
	`summary` text,
	`model` varchar(64),
	`costUsd` double NOT NULL DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `drawing_reviews_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `drw_review_project` ON `drawing_reviews` (`projectId`,`createdAt`);