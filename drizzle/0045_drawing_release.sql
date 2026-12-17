-- Signing off and issuing drawing revisions, marking sheets approved, releasing holds and deleting sheets move from
-- document.upload to their own privilege, drawing.release. Grant it to every role that could do those things before
-- except the Foreman preset, so nothing changes for the office and the field loses only the release steps.
INSERT INTO `role_privileges` (`roleId`, `privilege`, `effect`)
SELECT r.`id`, 'drawing.release', 'grant'
FROM `security_roles` r
WHERE r.`key` <> 'foreman'
	AND EXISTS (SELECT 1 FROM `role_privileges` p WHERE p.`roleId` = r.`id` AND p.`privilege` = 'document.upload' AND p.`effect` = 'grant')
	AND NOT EXISTS (SELECT 1 FROM `role_privileges` p WHERE p.`roleId` = r.`id` AND p.`privilege` = 'drawing.release');
