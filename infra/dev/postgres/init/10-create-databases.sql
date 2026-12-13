-- Runs once, on first start with an empty data volume (docker-entrypoint-initdb.d).
-- The runtime database (POSTGRES_DB, default `nexus`) is created by the image itself.
-- The control plane has its own database (docs/04-MASTER-CONTROL-PLANE.md §2).
CREATE DATABASE nexus_control;
