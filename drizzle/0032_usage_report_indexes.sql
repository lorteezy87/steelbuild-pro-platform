CREATE INDEX `act_created` ON `activities` (`createdAt`,`userId`);--> statement-breakpoint
CREATE INDEX `dr_date` ON `daily_reports` (`reportDate`,`status`);