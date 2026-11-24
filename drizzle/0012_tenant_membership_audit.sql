CREATE TABLE IF NOT EXISTS tenant_membership_audit (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    occurredAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    tenantId VARCHAR(128) NOT NULL, operatorName VARCHAR(255) NOT NULL,
    action VARCHAR(16) NOT NULL, openId VARCHAR(64) NOT NULL,
    reason TEXT NOT NULL, verificationReference TEXT NOT NULL,
    beforeState JSON NULL, afterState JSON NULL
  );
