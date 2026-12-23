import type { EntityManager } from 'typeorm';
import { DomainError } from '../common/errors/domain.error.js';
import { BookableService } from '../services/bookable-service.entity.js';
import { TenantSettings } from './tenant-settings.entity.js';

/** Lo mínimo para cobrar por transferencia. Devuelve los nombres (en castellano) de lo que falta. */
export function missingPaymentDetails(
  settings: Pick<TenantSettings, 'paymentHolder' | 'paymentAccount' | 'paymentAlias' | 'whatsappPhone'>,
): string[] {
  const missing: string[] = [];
  if (!settings.paymentHolder?.trim()) missing.push('titular');
  if (!settings.paymentAccount?.trim()) missing.push('cuenta');
  if (!settings.paymentAlias?.trim()) missing.push('alias');
  if (!settings.whatsappPhone?.trim()) missing.push('WhatsApp del negocio');
  return missing;
}

/** Lanza PAYMENT_DETAILS_MISSING si el negocio no puede recibir comprobantes de pago. */
export async function assertPaymentReady(manager: EntityManager, tenantId: string): Promise<void> {
  const settings = await manager.findOne(TenantSettings, { where: { tenantId } });
  const missing = settings ? missingPaymentDetails(settings) : ['titular', 'cuenta', 'alias', 'WhatsApp del negocio'];
  if (missing.length > 0) {
    throw new DomainError(
      'PAYMENT_DETAILS_MISSING',
      `Para cobrar por transferencia completá antes: ${missing.join(', ')}`,
      422,
    );
  }
}

/** Quitar datos de cobro no puede dejar servicios activos que pidan pago. */
export async function assertPaymentServicesStillPayable(manager: EntityManager, tenantId: string): Promise<void> {
  const paying = await manager.count(BookableService, { where: { tenantId, active: true, requiresPayment: true } });
  if (paying > 0) await assertPaymentReady(manager, tenantId);
}
