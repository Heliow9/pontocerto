SET @sql = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='employees'
      AND COLUMN_NAME='base_salary')=0,
  'ALTER TABLE employees ADD COLUMN base_salary DECIMAL(12,2) NULL',
  'SELECT 1'
);
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
