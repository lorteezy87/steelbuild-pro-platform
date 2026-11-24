ALTER TABLE `equipment` ADD `chargeBasis` varchar(16) DEFAULT 'hour' NOT NULL;--> statement-breakpoint
ALTER TABLE `equipment` ADD `dailyRate` double DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `equipment` ADD `weeklyRate` double DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `equipment` ADD `monthlyRate` double DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `equipment` ADD `quantity` int DEFAULT 1 NOT NULL;