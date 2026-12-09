DO $$
DECLARE v_service_bypass boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  SELECT rolbypassrls INTO v_service_bypass FROM pg_roles WHERE rolname='service_role';
  IF NOT FOUND THEN
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
  ELSIF NOT v_service_bypass THEN
    RAISE EXCEPTION 'El clúster no aislado ya tiene service_role sin BYPASSRLS; no se modificará el rol existente';
  END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY);
CREATE SCHEMA IF NOT EXISTS storage;
CREATE TABLE IF NOT EXISTS storage.buckets (id text PRIMARY KEY,name text NOT NULL,public boolean NOT NULL DEFAULT false);
