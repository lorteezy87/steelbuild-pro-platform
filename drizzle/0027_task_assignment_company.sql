ALTER TABLE `task_assignments` ADD `companyId` int;--> statement-breakpoint
ALTER TABLE `task_assignments` ADD CONSTRAINT `task_assignments_companyId_companies_id_fk` FOREIGN KEY (`companyId`) REFERENCES `companies`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `ta_company` ON `task_assignments` (`companyId`);