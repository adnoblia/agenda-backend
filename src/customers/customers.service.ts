import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ILike, type FindOptionsWhere } from 'typeorm';
import { DatabaseContext } from '../database/database-context.js';
import { isPgError, PG_UNIQUE_VIOLATION } from '../database/pg-errors.js';
import { DomainError } from '../common/errors/domain.error.js';
import { AuditService } from '../audit/audit.service.js';
import { Customer } from './customer.entity.js';
import type { CreateCustomer, UpdateCustomer } from './customers.schemas.js';

export interface CustomerView {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  notes: string | null;
}

function toView(customer: Customer): CustomerView {
  return {
    id: customer.id,
    name: customer.name,
    email: customer.email,
    phone: customer.phone,
    notes: customer.notes,
  };
}

@Injectable()
export class CustomersService {
  constructor(
    private readonly db: DatabaseContext,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string, q?: string): Promise<CustomerView[]> {
    return this.db.withTenant(tenantId, async (manager) => {
      const where: FindOptionsWhere<Customer>[] = q
        ? [
            { tenantId, name: ILike(`%${escapeLike(q)}%`) },
            { tenantId, email: ILike(`%${escapeLike(q)}%`) },
          ]
        : [{ tenantId }];
      const customers = await manager.find(Customer, {
        where,
        order: { name: 'ASC' },
        take: 100,
      });
      return customers.map(toView);
    });
  }

  async create(tenantId: string, actorId: string, input: CreateCustomer): Promise<CustomerView> {
    const id = randomUUID();
    try {
      await this.db.withTenant(
        tenantId,
        async (manager) => {
          await manager.insert(Customer, {
            id,
            tenantId,
            name: input.name,
            email: input.email ?? null,
            phone: input.phone ?? null,
            notes: input.notes ?? null,
          });
          await this.audit.record(manager, {
            tenantId,
            actorUserId: actorId,
            entity: 'customer',
            entityId: id,
            action: 'create',
            diff: { ...input },
          });
        },
        actorId,
      );
    } catch (error) {
      if (isPgError(error, PG_UNIQUE_VIOLATION)) {
        throw new DomainError('CUSTOMER_EMAIL_TAKEN', 'A customer with this email already exists', 409);
      }
      throw error;
    }
    return this.get(tenantId, id);
  }

  async update(
    tenantId: string,
    actorId: string,
    customerId: string,
    input: UpdateCustomer,
  ): Promise<CustomerView> {
    try {
      await this.db.withTenant(
        tenantId,
        async (manager) => {
          const result = await manager.update(Customer, { id: customerId, tenantId }, input);
          if (result.affected !== 1) throw new NotFoundException('Customer not found');
          await this.audit.record(manager, {
            tenantId,
            actorUserId: actorId,
            entity: 'customer',
            entityId: customerId,
            action: 'update',
            diff: { ...input },
          });
        },
        actorId,
      );
    } catch (error) {
      if (isPgError(error, PG_UNIQUE_VIOLATION)) {
        throw new DomainError('CUSTOMER_EMAIL_TAKEN', 'A customer with this email already exists', 409);
      }
      throw error;
    }
    return this.get(tenantId, customerId);
  }

  private async get(tenantId: string, customerId: string): Promise<CustomerView> {
    const customer = await this.db.withTenant(tenantId, (manager) =>
      manager.findOne(Customer, { where: { id: customerId, tenantId } }),
    );
    if (!customer) throw new NotFoundException('Customer not found');
    return toView(customer);
  }
}

/** Escapa los comodines de LIKE para que una búsqueda de "50%" coincida literalmente. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}
