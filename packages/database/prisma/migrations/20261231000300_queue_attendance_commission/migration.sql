-- CreateEnum
CREATE TYPE "QueueStatus" AS ENUM ('WAITING', 'PAUSED', 'IN_SERVICE', 'COMPLETED', 'REMOVED');

-- CreateEnum
CREATE TYPE "CommissionKind" AS ENUM ('PERCENT', 'FIXED');

-- CreateEnum
CREATE TYPE "CommissionBasis" AS ENUM ('BEFORE_DISCOUNT', 'AFTER_DISCOUNT');

-- CreateEnum
CREATE TYPE "CommissionEntryType" AS ENUM ('EARNED', 'ADJUSTMENT');

-- AlterTable
ALTER TABLE "businesses" ADD COLUMN     "commission_basis" "CommissionBasis" NOT NULL DEFAULT 'BEFORE_DISCOUNT',
ADD COLUMN     "commission_refunds" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "queue_entries" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "number" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "status" "QueueStatus" NOT NULL DEFAULT 'WAITING',
    "customer_id" UUID NOT NULL,
    "staff_id" UUID,
    "service_ids" UUID[],
    "notes" TEXT,
    "appointment_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "queue_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "queue_events" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "reason" TEXT,
    "actor_id" UUID,
    "actor_name" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "queue_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_attendance" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "clock_in" TIMESTAMPTZ(3) NOT NULL,
    "clock_out" TIMESTAMPTZ(3),

    CONSTRAINT "staff_attendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_rules" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "staff_id" UUID,
    "service_id" UUID,
    "kind" "CommissionKind" NOT NULL,
    "value" INTEGER NOT NULL,

    CONSTRAINT "commission_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_entries" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "appointment_service_id" UUID,
    "type" "CommissionEntryType" NOT NULL,
    "amount_minor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "basis" "CommissionBasis",
    "basis_minor" INTEGER,
    "rule_kind" "CommissionKind",
    "rule_value" INTEGER,
    "rule_level" TEXT,
    "reason" TEXT,
    "actor_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commission_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "queue_entries_appointment_id_key" ON "queue_entries"("appointment_id");

-- CreateIndex
CREATE INDEX "queue_entries_business_id_date_status_idx" ON "queue_entries"("business_id", "date", "status");

-- CreateIndex
CREATE UNIQUE INDEX "queue_entries_business_id_id_key" ON "queue_entries"("business_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "queue_entries_business_id_appointment_id_key" ON "queue_entries"("business_id", "appointment_id");

-- CreateIndex
CREATE UNIQUE INDEX "queue_entries_branch_id_date_number_key" ON "queue_entries"("branch_id", "date", "number");

-- CreateIndex
CREATE INDEX "queue_events_business_id_entry_id_idx" ON "queue_events"("business_id", "entry_id");

-- CreateIndex
CREATE INDEX "staff_attendance_business_id_clock_in_idx" ON "staff_attendance"("business_id", "clock_in");

-- CreateIndex
CREATE INDEX "commission_rules_business_id_idx" ON "commission_rules"("business_id");

-- CreateIndex
CREATE INDEX "commission_entries_business_id_created_at_idx" ON "commission_entries"("business_id", "created_at");

-- CreateIndex
CREATE INDEX "commission_entries_business_id_staff_id_idx" ON "commission_entries"("business_id", "staff_id");

-- AddForeignKey
ALTER TABLE "queue_entries" ADD CONSTRAINT "queue_entries_business_id_branch_id_fkey" FOREIGN KEY ("business_id", "branch_id") REFERENCES "branches"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "queue_entries" ADD CONSTRAINT "queue_entries_business_id_customer_id_fkey" FOREIGN KEY ("business_id", "customer_id") REFERENCES "customers"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "queue_entries" ADD CONSTRAINT "queue_entries_business_id_staff_id_fkey" FOREIGN KEY ("business_id", "staff_id") REFERENCES "staff_profiles"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "queue_entries" ADD CONSTRAINT "queue_entries_business_id_appointment_id_fkey" FOREIGN KEY ("business_id", "appointment_id") REFERENCES "appointments"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "queue_events" ADD CONSTRAINT "queue_events_business_id_entry_id_fkey" FOREIGN KEY ("business_id", "entry_id") REFERENCES "queue_entries"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_attendance" ADD CONSTRAINT "staff_attendance_business_id_staff_id_fkey" FOREIGN KEY ("business_id", "staff_id") REFERENCES "staff_profiles"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_rules" ADD CONSTRAINT "commission_rules_business_id_staff_id_fkey" FOREIGN KEY ("business_id", "staff_id") REFERENCES "staff_profiles"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_rules" ADD CONSTRAINT "commission_rules_business_id_service_id_fkey" FOREIGN KEY ("business_id", "service_id") REFERENCES "services"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_entries" ADD CONSTRAINT "commission_entries_business_id_staff_id_fkey" FOREIGN KEY ("business_id", "staff_id") REFERENCES "staff_profiles"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_entries" ADD CONSTRAINT "commission_entries_business_id_appointment_service_id_fkey" FOREIGN KEY ("business_id", "appointment_service_id") REFERENCES "appointment_services"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------- Written by hand ----------

ALTER TABLE queue_entries ADD CONSTRAINT queue_entries_values CHECK (number > 0 AND cardinality(service_ids) BETWEEN 1 AND 8);

ALTER TABLE staff_attendance ADD CONSTRAINT staff_attendance_range CHECK (clock_out IS NULL OR clock_in < clock_out);
-- Nobody can be clocked in twice.
CREATE UNIQUE INDEX staff_attendance_one_open ON staff_attendance (staff_id) WHERE clock_out IS NULL;

ALTER TABLE commission_rules
  ADD CONSTRAINT commission_rules_level CHECK (service_id IS NULL OR staff_id IS NOT NULL),
  ADD CONSTRAINT commission_rules_value CHECK (value >= 0 AND (kind <> 'PERCENT' OR value <= 10000));
CREATE UNIQUE INDEX commission_rules_one_per_level ON commission_rules (business_id, staff_id, service_id) NULLS NOT DISTINCT;

-- Commission is earned once per service, whatever is retried.
CREATE UNIQUE INDEX commission_entries_earned_once ON commission_entries (appointment_service_id) WHERE type = 'EARNED';
ALTER TABLE commission_entries ADD CONSTRAINT commission_entries_shape CHECK (
  (type = 'EARNED' AND appointment_service_id IS NOT NULL AND amount_minor >= 0) OR
  (type = 'ADJUSTMENT' AND reason IS NOT NULL AND amount_minor <> 0)
);

CREATE TRIGGER queue_events_immutable BEFORE UPDATE OR DELETE ON queue_events FOR EACH ROW EXECUTE FUNCTION reject_change();
CREATE TRIGGER commission_entries_immutable BEFORE UPDATE OR DELETE ON commission_entries FOR EACH ROW EXECUTE FUNCTION reject_change();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['queue_entries', 'queue_events', 'staff_attendance', 'commission_rules', 'commission_entries'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I TO salon_app USING (business_id = current_business()) WITH CHECK (business_id = current_business())', t);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO salon_app', t);
  END LOOP;
END $$;
GRANT UPDATE ON queue_entries, staff_attendance, commission_rules TO salon_app;
GRANT DELETE ON commission_rules TO salon_app;

-- Live updates. A change tells listening API servers which salon to refresh, and nothing else:
-- no names or details travel in the message. Postgres delivers it only if the change commits.
CREATE FUNCTION notify_salon() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('salon_changed', NEW.business_id::text);
  RETURN NULL;
END $$;
CREATE TRIGGER queue_entries_notify AFTER INSERT OR UPDATE ON queue_entries FOR EACH ROW EXECUTE FUNCTION notify_salon();
CREATE TRIGGER appointments_notify AFTER INSERT OR UPDATE ON appointments FOR EACH ROW EXECUTE FUNCTION notify_salon();
