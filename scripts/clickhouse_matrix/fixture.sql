

CREATE TABLE IF NOT EXISTS default.orders (id UInt32, region String, city Nullable(String), customer String, created_at DateTime, order_date Date, amount Decimal(38, 6)) ENGINE = MergeTree ORDER BY id;
CREATE TABLE IF NOT EXISTS default.regions (code String, manager String) ENGINE = MergeTree ORDER BY code;
TRUNCATE TABLE default.orders;
TRUNCATE TABLE default.regions;
INSERT INTO default.orders VALUES (1, 'east', 'Shanghai', 'c1', '2026-11-30 17:00:00', '2026-11-30', 1234567890123.456789);
INSERT INTO default.orders VALUES (2, 'east', 'Hangzhou', 'c2', '2026-12-01 03:00:00', '2026-12-01', 10.5);
INSERT INTO default.orders VALUES (3, 'west', 'Chengdu', 'c1', '2026-12-02 20:00:00', '2026-12-02', 0.000001);
INSERT INTO default.orders VALUES (4, 'west', NULL, 'c3', '2026-12-10 00:00:00', '2026-12-10', 100);
INSERT INTO default.orders VALUES (5, 'north', 'Beijing', 'c4', '2025-12-01 02:00:00', '2025-12-01', 7.25);
INSERT INTO default.orders VALUES (6, 'south', 'Guangzhou', 'c2', '2026-10-15 12:00:00', '2026-10-15', 3);
INSERT INTO default.regions VALUES ('east', 'Alice'), ('west', 'Bob'), ('north', 'Carol');

CREATE TABLE IF NOT EXISTS default.far (id UInt32, created_at DateTime, d Date, amount Decimal(38, 6)) ENGINE = MergeTree ORDER BY id;
CREATE TABLE IF NOT EXISTS default.far_all AS default.far ENGINE = Distributed(matrix, default, far);
CREATE TABLE IF NOT EXISTS default.late (id UInt32, d Date, amount Decimal(38, 6)) ENGINE = MergeTree ORDER BY id;
TRUNCATE TABLE default.far;
TRUNCATE TABLE default.late;
INSERT INTO default.far VALUES (1, '2026-11-30 17:00:00', '2026-11-30', 10);

INSERT INTO default.late SELECT 1, CAST(toUInt16(65535), 'Date'), 5;
INSERT INTO default.late VALUES (2, '2026-12-10', 1);

CREATE TABLE IF NOT EXISTS default.z70 (id UInt32, d Date, dt DateTime, amount Decimal(38, 6)) ENGINE = MergeTree ORDER BY id;
TRUNCATE TABLE default.z70;
INSERT INTO default.z70 VALUES (1, 0, 0, 1);
INSERT INTO default.z70 VALUES (2, '2026-12-01', '2026-12-01 10:00:00', 2);

SET allow_suspicious_low_cardinality_types = 1;
CREATE TABLE IF NOT EXISTS default.lcd (id UInt32, city Nullable(String), d LowCardinality(Date)) ENGINE = MergeTree ORDER BY id;
TRUNCATE TABLE default.lcd;
INSERT INTO default.lcd SELECT id, city, order_date FROM default.orders;

CREATE TABLE IF NOT EXISTS default.zip (id UInt32, t3 DateTime64(3, 'UTC'), t6 DateTime64(6, 'UTC'), amount Decimal(38, 6)) ENGINE = MergeTree ORDER BY id;
TRUNCATE TABLE default.zip;
INSERT INTO default.zip SELECT id, toDateTime64(created_at, 3, 'UTC'), toDateTime64(created_at, 6, 'UTC'), amount FROM default.orders;
INSERT INTO default.zip SELECT 7, fromUnixTimestamp64Milli(toInt64(253402271999000), 'UTC'), fromUnixTimestamp64Micro(toInt64(253402271999000000), 'UTC'), 1;
