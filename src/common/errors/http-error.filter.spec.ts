import {
  BadRequestException,
  HttpStatus,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import { DomainError } from './domain.error.js';
import { HttpErrorFilter } from './http-error.filter.js';

function setup() {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const host = {
    switchToHttp: () => ({ getResponse: () => ({ status }) }),
  } as unknown as ArgumentsHost;
  const filter = new HttpErrorFilter();
  // Silencia el logger que usa el filtro para los errores inesperados.
  vi.spyOn(filter['logger'], 'error').mockImplementation(() => undefined);
  return {
    filter,
    host,
    status,
    json,
    sentBody: () => json.mock.calls[0][0],
  };
}

describe('HttpErrorFilter', () => {
  it('maps a plain HttpException to its status and a default errorCode', () => {
    const { filter, host, status, sentBody } = setup();

    filter.catch(new NotFoundException('Route not found'), host);

    expect(status).toHaveBeenCalledWith(404);
    expect(sentBody()).toEqual({
      statusCode: 404,
      errorCode: 'NOT_FOUND',
      message: 'Route not found',
    });
  });

  it('keeps the stable errorCode and details of a DomainError', () => {
    const { filter, host, status, sentBody } = setup();

    filter.catch(
      new DomainError('SLOT_TAKEN', 'That slot is already booked', HttpStatus.CONFLICT, {
        resourceId: 'r1',
      }),
      host,
    );

    expect(status).toHaveBeenCalledWith(409);
    expect(sentBody()).toEqual({
      statusCode: 409,
      errorCode: 'SLOT_TAKEN',
      message: 'That slot is already booked',
      details: { resourceId: 'r1' },
    });
  });

  it('turns validation messages into a VALIDATION_FAILED body with details', () => {
    const { filter, host, sentBody } = setup();

    filter.catch(
      new BadRequestException(['name must be a string', 'name is required']),
      host,
    );

    expect(sentBody()).toEqual({
      statusCode: 400,
      errorCode: 'VALIDATION_FAILED',
      message: 'Validation failed',
      details: ['name must be a string', 'name is required'],
    });
  });

  it('answers a generic 500 for unexpected errors and never leaks their message', () => {
    const { filter, host, status, sentBody } = setup();

    filter.catch(new Error('password authentication failed for user "app"'), host);

    expect(status).toHaveBeenCalledWith(500);
    expect(sentBody()).toEqual({
      statusCode: 500,
      errorCode: 'INTERNAL_ERROR',
      message: 'Internal server error',
    });
  });

  it('treats an InternalServerErrorException as a regular HTTP error', () => {
    const { filter, host, sentBody } = setup();

    filter.catch(new InternalServerErrorException('boom'), host);

    expect(sentBody()).toMatchObject({
      statusCode: 500,
      errorCode: 'INTERNAL_SERVER_ERROR',
      message: 'boom',
    });
  });
});
