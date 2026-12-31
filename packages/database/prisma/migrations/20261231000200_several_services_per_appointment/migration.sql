-- An appointment can hold several services, each with its own staff member and time.
-- Existing appointments become appointments with one service. Reviewed by hand: the data is
-- copied before the old columns are dropped.

CREATE TABLE "appointment_services" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "appointment_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "service_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "blocked_until" TIMESTAMPTZ(3) NOT NULL,
    "buffer_min" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "service_name" TEXT NOT NULL,
    "price_minor" INTEGER NOT NULL,
    CONSTRAINT "appointment_services_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "appointment_services_values" CHECK (position >= 0 AND buffer_min >= 0 AND price_minor >= 0 AND starts_at < ends_at AND ends_at <= blocked_until)
);

INSERT INTO appointment_services (id, business_id, appointment_id, position, service_id, staff_id, starts_at, ends_at, blocked_until, buffer_min, active, service_name, price_minor)
SELECT gen_random_uuid(), business_id, id, 0, service_id, staff_id, starts_at, ends_at, blocked_until,
       round(extract(epoch FROM blocked_until - ends_at) / 60)::int,
       status IN ('PENDING_CONFIRMATION', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS'), service_name, price_minor
FROM appointments;

-- The no-overlap rule moves to the services. It is deferrable only so that moving an appointment
-- can shift its own services past each other; the API checks it again before the move finishes.
ALTER TABLE appointments DROP CONSTRAINT appointments_no_overlap, DROP CONSTRAINT appointments_valid_range;
ALTER TABLE appointment_services ADD CONSTRAINT appointments_no_overlap EXCLUDE USING gist (
  staff_id WITH =,
  tstzrange(starts_at, blocked_until, '[)') WITH &&
) WHERE (active) DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "appointments" DROP CONSTRAINT "appointments_business_id_staff_id_fkey";
ALTER TABLE "appointments" DROP CONSTRAINT "appointments_business_id_service_id_fkey";
ALTER TABLE "appointments" DROP COLUMN "blocked_until", DROP COLUMN "service_id", DROP COLUMN "service_name", DROP COLUMN "staff_id";
ALTER TABLE appointments ADD CONSTRAINT appointments_valid_range CHECK (starts_at < ends_at);

CREATE INDEX "appointment_services_business_id_staff_id_starts_at_idx" ON "appointment_services"("business_id", "staff_id", "starts_at");
CREATE UNIQUE INDEX "appointment_services_appointment_id_position_key" ON "appointment_services"("appointment_id", "position");
CREATE UNIQUE INDEX "appointment_services_business_id_id_key" ON "appointment_services"("business_id", "id");
ALTER TABLE "appointment_services" ADD CONSTRAINT "appointment_services_business_id_appointment_id_fkey" FOREIGN KEY ("business_id", "appointment_id") REFERENCES "appointments"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "appointment_services" ADD CONSTRAINT "appointment_services_business_id_staff_id_fkey" FOREIGN KEY ("business_id", "staff_id") REFERENCES "staff_profiles"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "appointment_services" ADD CONSTRAINT "appointment_services_business_id_service_id_fkey" FOREIGN KEY ("business_id", "service_id") REFERENCES "services"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- "active" follows the appointment's status whatever code changes it.
CREATE FUNCTION is_active_status(s "AppointmentStatus") RETURNS boolean LANGUAGE sql IMMUTABLE AS
  $$ SELECT s IN ('PENDING_CONFIRMATION', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS') $$;
CREATE FUNCTION set_service_active() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT is_active_status(status) INTO STRICT NEW.active FROM appointments WHERE id = NEW.appointment_id;
  RETURN NEW;
END $$;
CREATE TRIGGER appointment_services_active BEFORE INSERT OR UPDATE ON appointment_services FOR EACH ROW EXECUTE FUNCTION set_service_active();
CREATE FUNCTION sync_service_active() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE appointment_services SET active = is_active_status(NEW.status) WHERE appointment_id = NEW.id;
  RETURN NULL;
END $$;
CREATE TRIGGER appointments_status_sync AFTER UPDATE OF status ON appointments FOR EACH ROW
  WHEN (is_active_status(OLD.status) IS DISTINCT FROM is_active_status(NEW.status)) EXECUTE FUNCTION sync_service_active();

-- Same tenant isolation as every other business table.
ALTER TABLE appointment_services ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON appointment_services TO salon_app USING (business_id = current_business()) WITH CHECK (business_id = current_business());
GRANT SELECT, INSERT, UPDATE ON appointment_services TO salon_app;
