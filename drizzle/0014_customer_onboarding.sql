CREATE TABLE `tenant_invitations` (
  `id` int AUTO_INCREMENT NOT NULL PRIMARY KEY,
  `tokenHash` varchar(64) NOT NULL, `email` varchar(320) NOT NULL,
  `roleKey` varchar(64) NOT NULL, `projectId` int NOT NULL,
  `status` varchar(16) NOT NULL DEFAULT 'pending', `expiresAt` timestamp NOT NULL,
  `createdBy` int NOT NULL, `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `claimedOpenId` varchar(64), `claimedName` varchar(255), `claimedEmail` varchar(320), `claimedAt` timestamp NULL,
  `approvedBy` int, `approvedAt` timestamp NULL, `revokedAt` timestamp NULL,
  UNIQUE KEY `invite_token_hash` (`tokenHash`), KEY `invite_status` (`status`)
);
