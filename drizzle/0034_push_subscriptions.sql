CREATE TABLE `push_subscriptions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`endpoint` varchar(1000) NOT NULL,
	`endpointHash` varchar(64) NOT NULL,
	`p256dh` varchar(255) NOT NULL,
	`auth` varchar(64) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `push_subscriptions_id` PRIMARY KEY(`id`),
	CONSTRAINT `ps_endpoint` UNIQUE(`endpointHash`)
);
--> statement-breakpoint
CREATE INDEX `ps_user` ON `push_subscriptions` (`userId`);