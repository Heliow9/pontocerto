CREATE TABLE IF NOT EXISTS financial_nfse_production (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  charge_id BIGINT UNSIGNED NOT NULL,
  product_code VARCHAR(32) NOT NULL,
  cnpj CHAR(14) NOT NULL,
  dps_id CHAR(45) NULL,
  status ENUM('SENDING','REJECTED','UNKNOWN','ISSUED') NOT NULL,
  message VARCHAR(1000) NULL,
  access_key CHAR(50) NULL,
  number VARCHAR(20) NULL,
  authorized_xml MEDIUMTEXT NULL,
  actor_id BIGINT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY uq_nfse_production_dps(dps_id),
  UNIQUE KEY uq_nfse_production_access(access_key),
  KEY idx_nfse_production_charge(charge_id,id),
  CONSTRAINT fk_nfse_production_charge FOREIGN KEY (charge_id) REFERENCES financial_charges(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS financial_nfse_cancellations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  environment TINYINT UNSIGNED NOT NULL,
  invoice_id BIGINT UNSIGNED NOT NULL,
  access_key CHAR(50) NOT NULL,
  reason CHAR(1) NOT NULL,
  details VARCHAR(255) NOT NULL,
  actor_id BIGINT UNSIGNED NOT NULL,
  status ENUM('PENDING','DENIED','CANCELLED') NOT NULL,
  message VARCHAR(1000) NULL,
  event_xml MEDIUMTEXT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  KEY idx_nfse_cancel (environment,invoice_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
