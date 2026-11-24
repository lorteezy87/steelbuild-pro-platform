CREATE TABLE `offline_operation_receipts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`operationId` varchar(36) NOT NULL,
	`kind` varchar(32) NOT NULL,
	`payloadHash` varchar(64) NOT NULL,
	`response` json,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `offline_operation_receipts_id` PRIMARY KEY(`id`),
	CONSTRAINT `offline_receipt_user_operation` UNIQUE(`userId`,`operationId`)
);
--> statement-breakpoint
ALTER TABLE `daily_reports` ADD `revision` int DEFAULT 1 NOT NULL;
