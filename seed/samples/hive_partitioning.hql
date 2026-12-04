-- Hive partitioning + bucketing DDL; no output -> Ghost + "Mark as run".
-- Sample only; no real data, no secrets.

CREATE DATABASE IF NOT EXISTS cdac_lab;
USE cdac_lab;

CREATE TABLE IF NOT EXISTS sales (
  order_id BIGINT,
  customer_id STRING,
  product_id INT,
  amount DOUBLE,
  sale_date STRING
)
PARTITIONED BY (region STRING, dt STRING)
CLUSTERED BY (product_id) SORTED BY (product_id) INTO 8 BUCKETS
STORED AS ORC
TBLPROPERTIES ('orc.compress'='SNAPPY');

ALTER TABLE sales ADD IF NOT EXISTS PARTITION (region='NOIDA', dt='2026-12-02');

INSERT OVERWRITE TABLE sales PARTITION (region='NOIDA', dt='2026-12-02')
SELECT order_id, customer_id, product_id, amount, sale_date
FROM sales_raw
WHERE region = 'NOIDA' AND dt = '2026-12-02';

-- Partition pruning: only region=NOIDA/dt=2026-12-02 is scanned.
SELECT product_id, SUM(amount)
FROM sales
WHERE region = 'NOIDA' AND dt = '2026-12-02'
GROUP BY product_id;
