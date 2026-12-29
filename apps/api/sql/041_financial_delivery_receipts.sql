ALTER TABLE financial_charge_deliveries
  ADD COLUMN receipt_hash CHAR(64) NULL,
  ADD COLUMN opened_at DATETIME NULL,
  ADD COLUMN confirmed_at DATETIME NULL,
  ADD UNIQUE KEY uq_financial_receipt_hash (receipt_hash);
