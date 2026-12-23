import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit.service.js';

/** Global: toda funcionalidad que cambia la configuración lo registra en la auditoría. */
@Global()
@Module({
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
