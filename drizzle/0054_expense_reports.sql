CREATE TABLE `expense_reports` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`title` varchar(160) NOT NULL,
	`purpose` varchar(500),
	`periodStart` date NOT NULL,
	`periodEnd` date NOT NULL,
	`advance` double NOT NULL DEFAULT 0,
	`submittedAt` timestamp,
	`paidOn` date,
	`paidMethod` varchar(32),
	`paidRef` varchar(80),
	`paidBy` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `expense_reports_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `expense_codes` ADD `unit` varchar(8) DEFAULT 'amount' NOT NULL;--> statement-breakpoint
ALTER TABLE `expense_codes` ADD `rate` double;--> statement-breakpoint
ALTER TABLE `expenses` ADD `quantity` double;--> statement-breakpoint
ALTER TABLE `expenses` ADD `unit` varchar(8);--> statement-breakpoint
ALTER TABLE `expenses` ADD `unitRate` double;--> statement-breakpoint
ALTER TABLE `expenses` ADD `paidWith` varchar(16) DEFAULT 'personal' NOT NULL;--> statement-breakpoint
ALTER TABLE `expenses` ADD `reportId` int;--> statement-breakpoint
ALTER TABLE `expenses` ADD `noReceiptReason` varchar(300);--> statement-breakpoint
ALTER TABLE `expense_reports` ADD CONSTRAINT `expense_reports_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `expense_reports` ADD CONSTRAINT `expense_reports_paidBy_users_id_fk` FOREIGN KEY (`paidBy`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `er_user` ON `expense_reports` (`userId`);--> statement-breakpoint
ALTER TABLE `expenses` ADD CONSTRAINT `expenses_reportId_expense_reports_id_fk` FOREIGN KEY (`reportId`) REFERENCES `expense_reports`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `exp_report` ON `expenses` (`reportId`);--> statement-breakpoint
UPDATE `expense_codes` SET `unit` = 'mile', `rate` = 0.76 WHERE `name` = 'Mileage';--> statement-breakpoint
UPDATE `expense_codes` SET `unit` = 'day' WHERE `name` = 'Per Diem';
