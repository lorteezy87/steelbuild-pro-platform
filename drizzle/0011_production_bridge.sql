CREATE TABLE `production_events` (
	`id` int AUTO_INCREMENT NOT NULL,
	`projectId` int NOT NULL,
	`reportId` int NOT NULL,
	`taskId` int NOT NULL,
	`requestId` varchar(64) NOT NULL,
	`pieceKey` varchar(240) NOT NULL,
	`activePieceKey` varchar(240),
	`fingerprint` varchar(100) NOT NULL,
	`name` varchar(250) NOT NULL,
	`workDate` date NOT NULL,
	`weightLb` double,
	`tons` double NOT NULL,
	`pieces` int NOT NULL DEFAULT 1,
	`status` varchar(16) NOT NULL DEFAULT 'draft',
	`sourceSnapshot` json NOT NULL,
	`createdBy` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`voidedBy` int,
	`voidedAt` timestamp,
	`voidReason` varchar(500),
	CONSTRAINT `production_events_id` PRIMARY KEY(`id`),
	CONSTRAINT `production_active_piece` UNIQUE(`projectId`,`activePieceKey`),
	CONSTRAINT `production_request_piece` UNIQUE(`projectId`,`requestId`,`pieceKey`)
);
--> statement-breakpoint
ALTER TABLE `daily_report_progress` ADD `productionEventId` int;
--> statement-breakpoint
ALTER TABLE `daily_report_progress` ADD CONSTRAINT `drp_production_event` UNIQUE(`productionEventId`);
--> statement-breakpoint
CREATE INDEX `production_report` ON `production_events` (`reportId`);
--> statement-breakpoint
-- IFC GlobalIds and drawing keys are case-sensitive identities. Drizzle's varchar snapshot does not encode this collation override.
ALTER TABLE `production_events`
 MODIFY `pieceKey` varchar(240) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
 MODIFY `activePieceKey` varchar(240) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
