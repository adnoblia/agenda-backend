import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * A business rule was violated (slot taken, cancellation window closed, ...).
 * `errorCode` is a stable, machine-readable identifier clients can branch on;
 * `message` is for humans and may change.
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
