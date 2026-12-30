CREATE TABLE IF NOT EXISTS financial_nfse_portal (
  access_key CHAR(50) PRIMARY KEY,
  issuer CHAR(14) NOT NULL,
  number VARCHAR(20) NOT NULL,
  issued_on DATE NOT NULL,
  competence DATE NOT NULL,
  document VARCHAR(14) NULL,
  payer VARCHAR(180) NULL,
  amount DECIMAL(16,2) NOT NULL,
  description TEXT NOT NULL,
  authorized_xml MEDIUMTEXT NOT NULL,
  source ENUM('ADN','XML') NOT NULL,
  charge_id BIGINT UNSIGNED NULL,
  linked_by BIGINT UNSIGNED NULL,
  linked_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  UNIQUE KEY uq_nfse_portal_charge (charge_id),
  KEY idx_nfse_portal_payer (issuer,document,competence),
  CONSTRAINT fk_nfse_portal_charge FOREIGN KEY(charge_id) REFERENCES financial_charges(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS financial_nfse_portal_voids (
  access_key CHAR(50) PRIMARY KEY,
  issuer CHAR(14) NOT NULL,
  event_code CHAR(6) NOT NULL,
  event_xml MEDIUMTEXT NOT NULL,
  created_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS financial_nfse_distribution (
  issuer CHAR(14) PRIMARY KEY,
  last_nsu BIGINT UNSIGNED NOT NULL DEFAULT 0,
  checked_at DATETIME NULL,
  failure VARCHAR(420) NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
