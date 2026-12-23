import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Se violó una regla de negocio (horario ocupado, ventana de cancelación cerrada, ...).
 * `errorCode` es un identificador estable y legible por máquina con el que los clientes
 * pueden decidir; `message` es para personas y puede cambiar.
 */
export class DomainError extends HttpException {
  constructor(
    readonly errorCode: string,
    message: string,
    status: HttpStatus = HttpStatus.UNPROCESSABLE_ENTITY,
    readonly details?: unknown,
  ) {
    super(message, status);
  }
}
