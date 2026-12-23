import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Teléfono obligatorio del cliente y datos de cobro por transferencia. El WhatsApp del negocio
 * es el número al que el cliente envía el comprobante; se guarda en E.164.
 */
export class BookingPolicies1796000000013 implements MigrationInterface {
  name = 'BookingPolicies1796000000013';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE tenant_settings
        ADD COLUMN require_customer_phone boolean NOT NULL DEFAULT true,
        ADD COLUMN payment_holder text NULL CHECK (length(btrim(payment_holder)) BETWEEN 1 AND 120),
        ADD COLUMN payment_account text NULL CHECK (length(btrim(payment_account)) BETWEEN 1 AND 120),
        ADD COLUMN payment_alias text NULL CHECK (length(btrim(payment_alias)) BETWEEN 1 AND 120),
        ADD COLUMN whatsapp_phone text NULL CHECK (whatsapp_phone ~ '^\\+[1-9][0-9]{7,14}$')
    `);
    // Los servicios con pago previo avisan con su propio mensaje.
    await queryRunner.query(`ALTER TABLE outbox_messages DROP CONSTRAINT IF EXISTS outbox_messages_type_check`);
    await queryRunner.query(`
      ALTER TABLE outbox_messages ADD CONSTRAINT outbox_messages_type_check CHECK (type IN
        ('booking.confirmed', 'booking.requested', 'booking.payment_requested', 'booking.rescheduled', 'booking.cancelled'))
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM outbox_messages WHERE type = 'booking.payment_requested'`);
    await queryRunner.query(`ALTER TABLE outbox_messages DROP CONSTRAINT IF EXISTS outbox_messages_type_check`);
    await queryRunner.query(`
      ALTER TABLE outbox_messages ADD CONSTRAINT outbox_messages_type_check CHECK (type IN
        ('booking.confirmed', 'booking.requested', 'booking.rescheduled', 'booking.cancelled'))
    `);
    await queryRunner.query(`
      ALTER TABLE tenant_settings
        DROP COLUMN IF EXISTS whatsapp_phone,
        DROP COLUMN IF EXISTS payment_alias,
        DROP COLUMN IF EXISTS payment_account,
        DROP COLUMN IF EXISTS payment_holder,
        DROP COLUMN IF EXISTS require_customer_phone
    `);
  }
}
