import type { OpenAPIObject, OperationObject, PathItemObject, ResponseObject } from '@nestjs/swagger';
import { z } from 'zod';
import { OPERATIONS, type Success } from './catalog.js';
import { RESPONSE_SCHEMAS } from './schemas.js';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
const METHODS: Method[] = ['get', 'post', 'put', 'patch', 'delete'];
const MUTATING: Method[] = ['post', 'put', 'patch', 'delete'];

/** Un esquema Zod como objeto de esquema OpenAPI 3.0, sin la cabecera de JSON Schema. */
function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, {
    target: 'openapi-3.0',
    io: 'output',
    unrepresentable: 'any',
  }) as Record<string, unknown>;
  return rest;
}

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

function successResponse(success: Success): ResponseObject {
  if (!success.schema) return { description: success.description };
  const schema = success.list ? { type: 'array', items: ref(success.schema) } : ref(success.schema);
  return {
    description: success.description,
    content: { 'application/json': { schema } },
  };
}

function errorResponse(description: string): ResponseObject {
  return { description, content: { 'application/json': { schema: ref('ApiError') } } };
}

/**
 * Completa el documento generado: esquemas de respuesta con nombre, resúmenes y
 * respuestas de éxito para cada operación, y los errores que cada una puede devolver.
 */
export function applyApiCatalog(document: OpenAPIObject): OpenAPIObject {
  document.components = document.components ?? {};
  document.components.schemas = {
    ...document.components.schemas,
    ...Object.fromEntries(
      Object.entries(RESPONSE_SCHEMAS).map(([name, schema]) => [name, jsonSchemaOf(schema)]),
    ),
  };

  for (const [path, item] of Object.entries(document.paths) as [string, PathItemObject][]) {
    for (const method of METHODS) {
      const operation = item[method] as OperationObject | undefined;
      if (!operation) continue;
      const doc = OPERATIONS[operation.operationId ?? ''];
      const isHealth = path === '/health' || path === '/ready';
      const secured = Array.isArray(operation.security) && operation.security.length > 0;
      const hasBody = Boolean(operation.requestBody);
      const hasPathId = /\{[a-zA-Z]+\}/.test(path);

      if (doc) {
        operation.summary = doc.summary;
        operation.responses = { ...operation.responses };
        // Quita la respuesta de éxito genérica y vacía que creó Swagger y pone la real.
        for (const code of Object.keys(operation.responses)) {
          if (/^2\d\d$/.test(code)) delete operation.responses[code];
        }
        operation.responses[String(doc.success.status)] = successResponse(doc.success);
      }

      const responses = operation.responses as Record<string, ResponseObject>;
      if (secured) {
        responses['401'] ??= errorResponse('Falta el token o es inválido (errorCode: UNAUTHORIZED).');
        responses['403'] ??= errorResponse('Tu rol no tiene el permiso o no eres miembro de la empresa.');
      }
      if (hasBody) responses['400'] ??= errorResponse('El cuerpo no cumple el esquema (errorCode: VALIDATION_FAILED, ver details).');
      if (hasPathId && !isHealth) responses['404'] ??= errorResponse('No existe, o no es visible para ti.');
      if (MUTATING.includes(method) && !isHealth) {
        responses['422'] ??= errorResponse('Regla de negocio incumplida. Usa errorCode para saber cuál (ver README, sección 9).');
      }
      if (!isHealth) responses['429'] ??= errorResponse('Demasiadas peticiones. Espera Retry-After segundos.');
    }
  }
  return document;
}
