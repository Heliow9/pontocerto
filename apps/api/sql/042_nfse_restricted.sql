CREATE TABLE IF NOT EXISTS saas_nfse_settings (
  id TINYINT UNSIGNED PRIMARY KEY,
  cnpj CHAR(14) NOT NULL,
  city CHAR(7) NOT NULL,
  series CHAR(5) NOT NULL,
  tax_code CHAR(6) NOT NULL,
  nbs CHAR(9) NOT NULL,
  expires DATE NULL,
  credential MEDIUMTEXT NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  updated_by BIGINT UNSIGNED NOT NULL,
  updated_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS financial_nfse_tests (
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
  UNIQUE KEY uq_nfse_test_dps(dps_id),
  UNIQUE KEY uq_nfse_test_access(access_key),
  KEY idx_nfse_test_charge(charge_id,id),
  CONSTRAINT fk_nfse_test_charge FOREIGN KEY (charge_id) REFERENCES financial_charges(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
