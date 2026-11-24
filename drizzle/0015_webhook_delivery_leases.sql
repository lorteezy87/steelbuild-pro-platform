ALTER TABLE `webhook_deliveries` ADD `claimToken` varchar(64);
--> statement-breakpoint
ALTER TABLE `webhook_deliveries` ADD `leaseExpiresAt` timestamp NULL;
--> statement-breakpoint
ALTER TABLE `webhook_deliveries` ADD `claimedAt` timestamp NULL;
