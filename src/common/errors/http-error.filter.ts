import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { DomainError } from './domain.error.js';

export interface ErrorBody {
  statusCode: number;
  errorCode: string;
  message: string;
  details?: unknown;
}

/**
 * El único formato de error de la API:
 * `{ statusCode, errorCode, message, details? }`.
 * Todo lo que no sea una HttpException se convierte en un 500 genérico: las trazas de pila
 * y los mensajes de la base de datos se registran, nunca se envían al cliente.
 */
@Catch()
export class HttpErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('HttpError');

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const body = this.toBody(exception);
    response.status(body.statusCode).json(body);
  }

  private toBody(exception: unknown): ErrorBody {
    if (exception instanceof HttpException) {
      return this.fromHttpException(exception);
    }

    this.logger.error(
      exception instanceof Error ? exception.message : 'Unknown error',
      exception instanceof Error ? exception.stack : undefined,
    );
    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      errorCode: 'INTERNAL_ERROR',
      message: 'Internal server error',
    };
  }

  private fromHttpException(exception: HttpException): ErrorBody {
    const statusCode = exception.getStatus();
    const raw = exception.getResponse();
    const rawMessage: unknown =
      typeof raw === 'string'
        ? raw
        : ((raw as { message?: unknown }).message ?? exception.message);
    const textMessage =
      typeof rawMessage === 'string' ? rawMessage : exception.message;

    if (exception instanceof DomainError) {
      return {
        statusCode,
        errorCode: exception.errorCode,
        message: exception.message,
        ...(exception.details !== undefined && { details: exception.details }),
      };
    }

    // Los pipes de validación informan cada regla fallida como un arreglo de mensajes.
    if (Array.isArray(rawMessage)) {
      return {
        statusCode,
        errorCode: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: rawMessage,
      };
    }

    return {
      statusCode,
      errorCode: HttpStatus[statusCode] ?? 'HTTP_ERROR',
      message: textMessage,
    };
  }
}
