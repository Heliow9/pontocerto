CREATE TABLE IF NOT EXISTS control_id_face_images (
  tenant_id BIGINT UNSIGNED NOT NULL,
  employee_id BIGINT UNSIGNED NOT NULL,
  image MEDIUMBLOB NULL,
  mime_type VARCHAR(50) NULL,
  updated_by BIGINT UNSIGNED NOT NULL,
  updated_at DATETIME NOT NULL,
  PRIMARY KEY (tenant_id, employee_id),
  CONSTRAINT fk_control_id_face_employee FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
