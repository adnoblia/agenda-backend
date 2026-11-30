import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Un business rule was violated (slot taken, cancellation window closed, ...).
 * `errorCode` is un stable, machine-readable identifier clients can branch on;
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
