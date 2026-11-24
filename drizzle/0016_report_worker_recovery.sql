CREATE TABLE `report_schedule_runs` (
 `id` int AUTO_INCREMENT PRIMARY KEY,
 `scheduleId` int NOT NULL, `dueAt` timestamp NOT NULL,
 `revision` varchar(64) NOT NULL, `token` varchar(36) NOT NULL,
 `leaseUntil` timestamp NOT NULL, `attempts` int NOT NULL DEFAULT 0, `status` varchar(16) NOT NULL DEFAULT 'pending',
 `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY `report_run_occurrence` (`scheduleId`,`dueAt`,`revision`)
);
--> statement-breakpoint
CREATE TABLE `report_schedule_receipts` (
 `id` int AUTO_INCREMENT PRIMARY KEY, `runId` int NOT NULL, `userId` int NOT NULL,
 `snapshotId` int, `notificationId` int, `status` varchar(16) NOT NULL,
 `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY `report_run_recipient` (`runId`,`userId`)
);

