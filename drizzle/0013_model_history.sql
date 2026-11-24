CREATE TABLE `model_workspace_pieces` (
 `id` int AUTO_INCREMENT NOT NULL PRIMARY KEY, `projectId` int NOT NULL,
 `pieceKey` varchar(240) COLLATE utf8mb4_bin NOT NULL, `state` json NOT NULL,
 UNIQUE KEY `model_workspace_piece` (`projectId`,`pieceKey`)
);
--> statement-breakpoint
CREATE TABLE `model_workspace_events` (
 `id` int AUTO_INCREMENT NOT NULL PRIMARY KEY, `projectId` int NOT NULL,
 `pieceKey` varchar(240) COLLATE utf8mb4_bin NOT NULL, `event` json NOT NULL,
 KEY `model_workspace_history` (`projectId`,`id`), KEY `model_workspace_piece_history` (`projectId`,`pieceKey`,`id`)
);
--> statement-breakpoint
CREATE TABLE `model_workspace_receipts` (
 `id` int AUTO_INCREMENT NOT NULL PRIMARY KEY, `projectId` int NOT NULL,
 `requestId` varchar(36) NOT NULL, `payloadHash` varchar(64) NOT NULL, `version` int NOT NULL,
 UNIQUE KEY `model_workspace_request` (`projectId`,`requestId`)
);
