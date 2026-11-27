# Agenda API

Backend de reservas **multitenant** para negocios con agenda (clínicas, consultorios, salas, canchas). Cada empresa administra sus sedes, recursos (personas, salas, canchas), servicios, horarios, roles y clientes. Sus clientes reservan desde una página pública sin crear cuenta.

- **Stack:** NestJS 12 · PostgreSQL 16 (TypeORM) · Redis + BullMQ · Zod · Swagger
- **Documentación interactiva:** `http://localhost:3000/docs` (OpenAPI en `/docs-json`)
- **Prefijo de la API:** `/api/v1` (salvo `/health` y `/ready`)

---

## Índice

1. [Puesta en marcha](#1-puesta-en-marcha)
2. [Configuración](#2-configuración)
3. [Arquitectura](#3-arquitectura)
4. [Conceptos del dominio](#4-conceptos-del-dominio)
5. [Flujos principales](#5-flujos-principales)
6. [Convenciones de la API](#6-convenciones-de-la-api)
7. [Endpoints](#7-endpoints)
8. [Permisos y roles](#8-permisos-y-roles)
9. [Errores de negocio](#9-errores-de-negocio)
10. [Límites de peticiones](#10-límites-de-peticiones)
11. [Pruebas](#11-pruebas)
12. [Despliegue y operación](#12-despliegue-y-operación)
13. [Limitaciones conocidas](#13-limitaciones-conocidas)

---

## 1. Puesta en marcha

**Requisitos:** Node.js 24, Docker (para PostgreSQL y Redis).

```bash
# 1. Dependencias
npm ci

# 2. Base de datos y Redis (PostgreSQL en el puerto 5435 para no chocar con otros servicios)
docker compose up -d --wait postgres redis

# 3. Configuración
cp .env.example .env
#    Genera JWT_SECRET (≥ 32 bytes):  openssl rand -base64 48

# 4. Migraciones (como rol dueño; la app nunca cambia el esquema)
npm run migration:run

# 5. Arranque
npm run start:dev          # desarrollo, con recarga
# o: npm run build && npm run start:prod
```

Comprobación rápida:

```bash
curl http://localhost:3000/health     # {"status":"ok",...}
curl http://localhost:3000/ready      # además comprueba la base de datos
open http://localhost:3000/docs       # Swagger
```

**Tests:** `npm test` (unitarios, sin dependencias) · `npm run test:e2e` (necesita PostgreSQL y Redis de `docker compose`; las migraciones de la base de pruebas se aplican solas).

---

## 2. Configuración

Las variables se validan al arrancar: si falta una o es inválida, la app no inicia y te dice cuál.

| Variable | Por defecto | Para qué |
|---|---|---|
| `DATABASE_URL` | — | Conexión de la **aplicación** (`postgres://agenda_app:…`). Rol sin privilegios, sujeto a RLS. |
| `MIGRATION_DATABASE_URL` | = `DATABASE_URL` | Conexión del **dueño**, solo para migraciones. |
| `JWT_SECRET` | — | Clave HS256 de los tokens de acceso. Mínimo 32 bytes. |
| `PORT` | `3000` | Puerto HTTP. |
| `NODE_ENV` | `development` | `production` activa logs JSON y telemetría de Observe. |
| `CORS_ORIGINS` | vacío | Orígenes del front permitidos, separados por coma. Vacío = ninguno. |
| `TRUST_PROXY` | `0` | Número de proxies delante (para leer la IP real). |
| `REDIS_URL` | `redis://localhost:6379` | Colas, límites de peticiones. |
| `WORKERS_ENABLED` | `true` | Ejecuta colas, recordatorios y barridos en este proceso. |
| `MAIL_TRANSPORT` | `log` | `smtp` (envía), `log` (escribe en consola), `memory` (tests). |
| `SMTP_URL` | — | Obligatoria si `MAIL_TRANSPORT=smtp`. |
| `MAIL_FROM` | `Agenda <no-reply@localhost>` | Remitente de los correos. |
| `APP_URL` | `http://localhost:3000` | URL pública de la app. |
| `RATE_LIMIT_PER_MINUTE` | `120` | Peticiones por minuto y por IP, en general. |
| `AUTH_RATE_LIMIT_PER_MINUTE` | `10` | Igual, para registro, login, refresh y cierre de sesión. |
| `DATABASE_SSL` | `false` | TLS hacia la base de datos. |
| `OBSERVE_APP_KEY` / `OBSERVE_APP_SECRET` | — | Telemetría (solo en producción). Se escriben con `npx @nestjs/observe link`. |

---

## 3. Arquitectura

Monolito modular: cada dominio es un módulo NestJS con su controlador (HTTP), su servicio (reglas) y sus entidades. La base de datos aplica el aislamiento entre empresas.

```mermaid
flowchart LR
  subgraph Clientes
    FrontPublico[Página de reservas<br/>sin cuenta]
    FrontAdmin[Panel de la empresa<br/>con cuenta]
  end

  FrontPublico -->|/public/:slug/*| API
  FrontAdmin -->|Bearer JWT /tenants/:id/*| API

  subgraph API[API NestJS]
    Guards[Autenticación · Autorización · Límite de peticiones]
    Modulos[Identidad · Empresas · Personal · Roles<br/>Recursos · Servicios · Horarios · Clientes<br/>Disponibilidad · Reservas · Panel]
    Guards --> Modulos
  end

  Modulos -->|transacción con<br/>app.tenant_id| PG[(PostgreSQL<br/>RLS por empresa)]
  Modulos -->|outbox| PG
  Modulos -->|límite por IP| Redis[(Redis)]

  subgraph Workers[Workers, mismo código]
    Relay[Relé del outbox] --> Cola[(BullMQ)]
    Cola --> Envio[Correos y .ics]
    Recordatorios[Recordatorios programados]
    Barrido[Barrido de holds]
  end
  PG --> Relay
  Barrido --> PG
  Envio -->|SMTP| Correo[(Servidor de correo)]
```

**Ideas clave**

- **Aislamiento entre empresas en la base de datos:** cada transacción fija `app.tenant_id`, y PostgreSQL (RLS) solo devuelve las filas de esa empresa, aunque una consulta olvide el filtro.
- **Sin dobles reservas garantizadas por la base:** una restricción `EXCLUDE` impide que dos reservas activas del mismo recurso se solapen (incluidos sus márgenes).
- **Outbox transaccional:** el aviso al cliente se escribe en la misma transacción que la reserva. Si la reserva se revierte, el aviso también.
- **Reglas en un solo sitio:** el motor de disponibilidad (`src/availability/engine`) es código puro, sin base de datos. Lo usan la consulta pública y la validación de cada reserva, así que siempre coinciden.

---

## 4. Conceptos del dominio

```mermaid
erDiagram
  TENANT ||--o{ LOCATION : tiene
  TENANT ||--o{ ROLE : define
  TENANT ||--o{ MEMBERSHIP : contrata
  USER ||--o{ MEMBERSHIP : "es parte de"
  ROLE ||--o{ MEMBERSHIP : asigna
  LOCATION ||--o{ RESOURCE : aloja
  MEMBERSHIP |o--o| RESOURCE : "agenda de la persona"
  RESOURCE ||--o{ WORKING_HOURS : "horario semanal"
  RESOURCE ||--o{ SCHEDULE_EXCEPTION : excepciones
  RESOURCE }o--o{ SERVICE : ofrece
  RESOURCE ||--o{ BOOKING : recibe
  SERVICE ||--o{ BOOKING : "es reservado"
  CUSTOMER ||--o{ BOOKING : hace
```

| Concepto | Qué es |
|---|---|
| **Empresa (tenant)** | Un negocio. Tiene URL pública (`slug`), zona horaria, configuración de reservas y estado (`active`, `suspended`, `deleted`). |
| **Usuario** | Una persona con cuenta. Puede pertenecer a varias empresas. |
| **Membresía** | Vínculo usuario–empresa con un rol. Empieza `invited` y pasa a `active` al aceptar. |
| **Rol** | Conjunto de permisos que define la empresa. Owner es fijo; los demás se editan. |
| **Sede (location)** | Sucursal con su propia zona horaria. Se desactiva, nunca se borra. |
| **Recurso** | Lo que se reserva: la agenda de una persona, una sala, una cancha. Tiene `acceptsBookings` (interruptor). |
| **Servicio** | Lo que se contrata: duración, precio en centavos y márgenes antes y después. |
| **Horario** | Bloques semanales por recurso, en hora local (ej.: lunes 09:00–13:00 y 15:00–19:00). |
| **Excepción** | Vacaciones, feriados, bloqueos (aplican a un recurso o a toda la empresa) y horas extra. |
| **Reserva** | Una cita de un cliente con un recurso y un servicio. Ocupa su tiempo más los márgenes. |
| **Cliente** | Persona que reserva, por empresa. Se identifica por email. |

**Zona horaria de un recurso:** la suya propia, si la tiene; si no, la de su sede; si no, la de la empresa. Todas las horas de la agenda se leen en esa zona, incluido el cambio de horario de verano.

---

## 5. Flujos principales

### 5.1 Reserva de un cliente (sin cuenta)

```mermaid
sequenceDiagram
  autonumber
  participant F as Front público
  participant A as API
  participant DB as PostgreSQL

  F->>A: GET /public/{slug}/availability?serviceId&from&to
  A->>DB: horarios, excepciones, reservas vigentes
  A-->>F: slots (startsAt, localTime, timezone)

  F->>A: POST /public/{slug}/bookings (+ Idempotency-Key)
  A->>DB: valida hueco, límite del cliente, crea HOLD
  A-->>F: 201 { booking (hold), manageToken }
  Note over F,A: El hold reserva el hueco durante holdMinutes (10 por defecto)

  F->>A: POST /public/{slug}/bookings/{id}/confirm<br/>X-Booking-Token
  A->>DB: hold → confirmed (o pending si la empresa confirma a mano)
  A-->>F: 200 { booking }
  Note over A: Correo con .ics y recordatorios a 24 h y 1 h
```

El **manageToken** es el único acceso del cliente a su reserva: se devuelve una vez, se guarda solo en forma de hash y debe enviarse en la cabecera `X-Booking-Token`. Sin él, la reserva responde 404.

### 5.2 Estados de una reserva

```mermaid
stateDiagram-v2
  [*] --> hold: cliente reserva
  [*] --> confirmed: staff crea (walk-in)
  [*] --> pending: staff crea sin confirmar
  hold --> pending: cliente confirma (auto_confirm = false)
  hold --> confirmed: cliente confirma (auto_confirm = true)
  hold --> expired: vence el tiempo
  pending --> confirmed: staff confirma
  confirmed --> completed: staff completa (tras la hora de inicio)
  confirmed --> no_show: staff marca ausencia (tras la hora de inicio)
  hold --> cancelled
  pending --> cancelled
  confirmed --> cancelled
  completed --> [*]
  no_show --> [*]
  cancelled --> [*]
  expired --> [*]
```

Los estados `hold`, `pending` y `confirmed` **ocupan** el recurso. Cualquier otra transición responde `422 INVALID_TRANSITION`.

### 5.3 Notificaciones

```mermaid
sequenceDiagram
  autonumber
  participant API
  participant DB as PostgreSQL (outbox)
  participant Relay as Relé (cada 2 s)
  participant Q as BullMQ
  participant W as Worker
  participant M as Correo

  API->>DB: misma transacción: reserva + mensaje (pending)
  Relay->>DB: toma mensajes pendientes
  Relay->>Q: encola envío (jobId único)
  Relay->>Q: programa recordatorios (24 h y 1 h antes)
  W->>DB: carga la reserva y el cliente
  W->>M: correo + .ics (REQUEST o CANCEL)
  W->>DB: registra notificación (deduplicada)
```

Los recordatorios se cancelan al cancelar o reprogramar. Un recordatorio que ya no corresponde a la cita vigente no se envía. Un reintento nunca envía el mismo correo dos veces.

### 5.4 Reprogramar

Reprogramar **cancela la reserva anterior y crea una nueva** en la misma transacción, así el hueco viejo se libera y el nuevo se valida como una reserva cualquiera. La nueva reserva enlaza a la anterior con `rescheduledFromId`, y el cliente recibe un nuevo `manageToken`.

---

## 6. Convenciones de la API

**Autenticación**

| Quién | Cómo |
|---|---|
| Usuario con cuenta | `Authorization: Bearer <accessToken>` (expira en 15 min) |
| Cliente anónimo | `X-Booking-Token: <manageToken>` (solo sobre su reserva) |
| Reintento seguro | `Idempotency-Key: <clave>` en `POST /public/{slug}/bookings` |

**Tokens:** el `accessToken` dura 15 minutos. El `refreshToken` dura 14 días (90 días absolutos) y **rota en cada uso**. Si un refresh ya usado vuelve a presentarse, se revoca toda la sesión: el cliente debe volver a iniciar sesión.

**Fechas y horas**

- Instantes: ISO 8601 con offset, por ejemplo `2027-01-04T09:00:00-03:00`. Las respuestas vienen en UTC (`…Z`).
- Días locales (en la disponibilidad): `YYYY-MM-DD`, interpretados en la zona del recurso.
- Horas de horario: `HH:MM` local (`24:00` es el fin del día).

**Errores.** Todas las respuestas de error tienen el mismo formato:

```json
{ "statusCode": 422, "errorCode": "CANCELLATION_WINDOW_CLOSED", "message": "Cancellations are free until 24 hours before the appointment" }
```

Los errores de validación traen `errorCode: "VALIDATION_FAILED"` y la lista en `details`. Usa `errorCode` para decidir qué mostrar; `message` es texto para personas y puede cambiar.

**Códigos HTTP habituales:** `200`/`201` éxito · `204` sin contenido · `400` validación · `401` sin credenciales o credenciales malas · `403` sin permiso · `404` no existe (o no es tuyo) · `409` conflicto (hueco tomado, correo repetido) · `422` regla de negocio · `429` demasiadas peticiones.

**Paginación:** la búsqueda de clientes devuelve hasta 100 resultados; el resto de listas devuelve todos sus elementos (la API aún no pagina). Las consultas de reservas admiten como máximo 31 días, y el panel 366.

---

## 7. Endpoints

Todas las rutas van bajo `/api/v1`. "Miembro" = membresía activa en la empresa. Los permisos se detallan en la sección 8.

### 7.1 Cuenta y sesión

| Método | Ruta | Acceso | Descripción |
|---|---|---|---|
| POST | `/auth/sign-up` | Público | Crea una cuenta. Body: `{email, password (≥10), name}`. Devuelve tokens y usuario. |
| POST | `/auth/sign-in` | Público | Inicia sesión. Body: `{email, password}`. Misma respuesta que sign-up. |
| POST | `/auth/refresh` | Público | Body: `{refreshToken}`. Devuelve un par nuevo (el anterior queda gastado). |
| POST | `/auth/sign-out` | Público | Body: `{refreshToken}`. Cierra esa sesión. `204`. |
| GET | `/me` | Autenticado | Usuario y sus membresías (con `tenantStatus`). |
| POST | `/me/memberships/{membershipId}/accept` | Autenticado | Acepta una invitación. |

### 7.2 Empresas

| Método | Ruta | Acceso | Descripción |
|---|---|---|---|
| POST | `/tenants` | Autenticado | Crea una empresa; quien la crea queda como dueño. Body: `{name, slug, timezone, currency?, locale?}`. |
| GET | `/tenants/{tenantId}` | Miembro | Datos de la empresa. |
| PATCH | `/tenants/{tenantId}` | `tenant.settings.manage` | Body: `{name?, timezone?}`. |
| GET | `/tenants/{tenantId}/settings` | `tenant.settings.manage` | Políticas de reserva. |
| PATCH | `/tenants/{tenantId}/settings` | `tenant.settings.manage` | Body parcial: `minLeadMinutes`, `maxAdvanceDays`, `cancelFreeUntilHours`, `rescheduleFreeUntilHours`, `maxActiveBookingsPerCustomer`, `autoConfirm`, `holdMinutes`, `slotGranularityMinutes` (5, 10, 15, 20, 30 o 60). |
| POST | `/tenants/{tenantId}/suspend` | `tenant.account.manage` | Suspende temporalmente (reversible). Body opcional: `{reason?}`. |
| POST | `/tenants/{tenantId}/reactivate` | `tenant.account.manage` | Reactiva una empresa suspendida. |
| POST | `/tenants/{tenantId}/delete` | `tenant.account.manage` | Baja permanente (lógica). Body: `{confirmSlug}` (la URL exacta). Los datos se conservan. |

### 7.3 Sedes, personal y roles

| Método | Ruta | Acceso | Descripción |
|---|---|---|---|
| GET | `/tenants/{tenantId}/locations` | Miembro | Sedes. |
| POST | `/tenants/{tenantId}/locations` | `resources.manage` | Body: `{name, timezone}`. |
| PATCH | `/tenants/{tenantId}/locations/{locationId}` | `resources.manage` | Body: `{name?, timezone?, active?}`. |
| GET | `/tenants/{tenantId}/staff` | `staff.manage` | Personal y estado de cada membresía. |
| POST | `/tenants/{tenantId}/staff` | `staff.manage` | Invita a una cuenta existente. Body: `{email, roleId, jobTitle?}`. |
| PATCH | `/tenants/{tenantId}/staff/{membershipId}` | `staff.manage` | Body: `{roleId?, jobTitle?, status?: "active" \| "disabled"}`. |
| GET | `/tenants/{tenantId}/roles` | `roles.manage` | Roles de la empresa. |
| POST | `/tenants/{tenantId}/roles` | `roles.manage` | Body: `{name, permissions[]}`. |
| PATCH | `/tenants/{tenantId}/roles/{roleId}` | `roles.manage` | Body: `{name?, permissions?}`. Owner no se modifica. |
| DELETE | `/tenants/{tenantId}/roles/{roleId}` | `roles.manage` | Solo roles propios sin personas asignadas. |

### 7.4 Recursos, servicios y horarios

| Método | Ruta | Acceso | Descripción |
|---|---|---|---|
| GET | `/tenants/{tenantId}/resources` | Miembro | Recursos con sus servicios. |
| POST | `/tenants/{tenantId}/resources` | `resources.manage` | Body: `{type: staff\|room\|court\|equipment, name, membershipId?, locationId?, acceptsBookings?, timezone?, color?}`. Un `staff` exige `membershipId`. |
| PATCH | `/tenants/{tenantId}/resources/{resourceId}` | `resources.manage` | Body parcial: `name, acceptsBookings, active, timezone, color, locationId`. |
| PUT | `/tenants/{tenantId}/resources/{resourceId}/services` | `resources.manage` | Reemplaza los servicios: `{services: [{serviceId, durationOverrideMinutes?, priceOverrideCents?}]}`. |
| GET | `/tenants/{tenantId}/services` | Miembro | Servicios. |
| POST | `/tenants/{tenantId}/services` | `services.manage` | Body: `{name, durationMinutes, priceCents?, currency?, bufferBeforeMinutes?, bufferAfterMinutes?, active?, requiresPayment?}`. |
| PATCH | `/tenants/{tenantId}/services/{serviceId}` | `services.manage` | Body parcial. |
| GET | `/tenants/{tenantId}/resources/{resourceId}/working-hours` | Miembro | Horario semanal. |
| PUT | `/tenants/{tenantId}/resources/{resourceId}/working-hours` | Propio o `schedules.manage.any` | Reemplaza todo el horario: `{hours: [{weekday: 1–7, start: "09:00", end: "13:00"}]}`. Bloques solapados → `409 HOURS_OVERLAP`. |
| GET | `/tenants/{tenantId}/schedule-exceptions?resourceId=` | Miembro | Excepciones (incluye las de toda la empresa). |
| POST | `/tenants/{tenantId}/schedule-exceptions` | Propio o `schedules.manage.any` | Body: `{resourceId \| null, kind: vacation\|holiday\|block\|extra_hours, startsAt, endsAt, reason?}`. `null` = toda la empresa. |
| DELETE | `/tenants/{tenantId}/schedule-exceptions/{exceptionId}` | Propio o `schedules.manage.any` | Borra una excepción. |

### 7.5 Clientes

| Método | Ruta | Acceso | Descripción |
|---|---|---|---|
| GET | `/tenants/{tenantId}/customers?q=` | `customers.read` | Busca por nombre o email (máx. 100). |
| POST | `/tenants/{tenantId}/customers` | `customers.manage` | Body: `{name, email?, phone?, notes?}`. Email único por empresa. |
| PATCH | `/tenants/{tenantId}/customers/{customerId}` | `customers.manage` | Body parcial (acepta `null` para vaciar campos). |

### 7.6 Reservas (personal)

| Método | Ruta | Acceso | Descripción |
|---|---|---|---|
| GET | `/tenants/{tenantId}/bookings?from=&to=&resourceId=` | `bookings.read.any` o `.own` | Reservas en la ventana `[from, to)`. Con `.own` solo ve su agenda. |
| POST | `/tenants/{tenantId}/bookings` | `bookings.manage.*` del recurso | Reserva de mostrador. Body: `{serviceId, resourceId, startsAt, customerId \| customer, status?: confirmed\|pending, notes?}`. |
| GET | `/tenants/{tenantId}/bookings/{bookingId}` | `bookings.read.*` | Detalle. |
| POST | `/tenants/{tenantId}/bookings/{bookingId}/confirm` | `bookings.manage.*` | `pending` → `confirmed`. |
| POST | `/tenants/{tenantId}/bookings/{bookingId}/cancel` | `bookings.manage.*` | Body opcional `{reason?}`. Fuera de plazo queda marcada como tardía. |
| POST | `/tenants/{tenantId}/bookings/{bookingId}/complete` | `bookings.manage.*` | Solo después de la hora de inicio. |
| POST | `/tenants/{tenantId}/bookings/{bookingId}/no-show` | `bookings.manage.*` | Solo después de la hora de inicio. |
| PATCH | `/tenants/{tenantId}/bookings/{bookingId}` | `bookings.manage.*` | Reprograma: body `{startsAt}`. |

### 7.7 Panel

| Método | Ruta | Acceso | Descripción |
|---|---|---|---|
| GET | `/tenants/{tenantId}/calendar?from=&to=` | Miembro | Recursos visibles y sus reservas en la ventana (máx. 366 días). |
| GET | `/tenants/{tenantId}/metrics?from=&to=` | `reports.read` | Ocupación (reservado / abierto), tasa de cancelación, tasa de no-show y desglose por recurso. |

### 7.8 Reservas públicas (sin cuenta)

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/public/{tenantSlug}/locations` | Sedes activas (para un selector). |
| GET | `/public/{tenantSlug}/availability?serviceId=&from=&to=&resourceId=&locationId=` | Huecos reservables. Respuesta: `{slots: [{resourceId, startsAt, endsAt, timezone, localDate, localTime}]}`. |
| POST | `/public/{tenantSlug}/bookings` | Crea un **hold** y devuelve `{booking, manageToken}`. Admite `Idempotency-Key`. |
| GET | `/public/{tenantSlug}/bookings/{bookingId}` | Detalle (requiere `X-Booking-Token`). |
| POST | `/public/{tenantSlug}/bookings/{bookingId}/confirm` | Confirma el hold (requiere token). |
| POST | `/public/{tenantSlug}/bookings/{bookingId}/cancel` | Cancela dentro de la ventana gratuita (requiere token). |
| POST | `/public/{tenantSlug}/bookings/{bookingId}/reschedule` | Cambia la hora: body `{startsAt}`; devuelve nueva reserva y nuevo token. |

Cuerpo de una reserva pública:

```json
{
  "serviceId": "…uuid…",
  "resourceId": "…uuid…",
  "startsAt": "2027-01-04T09:00:00-03:00",
  "customer": { "name": "María Pérez", "email": "maria@example.com", "phone": "+54 11 5555-0100" },
  "notes": "Primera consulta"
}
```

### 7.9 Operación

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/health` | Liveness: el proceso responde. Sin límite de peticiones. |
| GET | `/ready` | Readiness: además, la base de datos responde. |
| GET | `/docs` | Swagger UI. `/docs-json` devuelve el OpenAPI. |

---

## 8. Permisos y roles

Permisos (catálogo fijo, se combinan en roles):

| Permiso | Permite |
|---|---|
| `tenant.settings.manage` | Datos y políticas de la empresa. |
| `tenant.account.manage` | Suspender, reactivar y dar de baja la empresa. |
| `staff.manage` | Invitar y gestionar personal. |
| `roles.manage` | Crear y editar roles. |
| `resources.manage` | Recursos, sedes y servicios de cada recurso. |
| `services.manage` | Catálogo de servicios. |
| `schedules.manage.any` / `.own` | Horarios y excepciones de cualquier recurso / solo del propio. |
| `bookings.read.any` / `.own` | Ver reservas de toda la empresa / solo las propias. |
| `bookings.manage.any` / `.own` | Gestionar reservas de cualquier recurso / solo las propias. |
| `customers.read` / `customers.manage` | Ver / gestionar clientes. |
| `reports.read` | Panel de métricas. |
| `payments.manage` | Reservado para pagos (aún sin endpoints). |

**Roles que se crean con cada empresa** (editables salvo Owner):

| Rol | Permisos |
|---|---|
| **Owner** | Todos. No se puede modificar ni borrar. |
| **Admin** | Todos menos `payments.manage`. Puede suspender y dar de baja la empresa. |
| **Profesional** | `schedules.manage.own`, `bookings.read.own`, `bookings.manage.own`, `customers.read`. |
| **Recepción** | `bookings.read.any`, `bookings.manage.any`, `customers.read`, `customers.manage`. |

Reglas: la empresa siempre conserva al menos un dueño activo (`422 LAST_OWNER`). Un rol con personas asignadas no se puede borrar (`409 ROLE_IN_USE`). Los permisos se leen de la base en cada petición, así que un cambio de rol surte efecto de inmediato.

---

## 9. Errores de negocio

| `errorCode` | HTTP | Cuándo |
|---|---|---|
| `SLOT_UNAVAILABLE` / `SLOT_TAKEN` | 409 | El hueco no está libre (otro cliente llegó antes). |
| `HOURS_OVERLAP` | 409 | Bloques de horario solapados. |
| `HOLD_EXPIRED` | 422 | La retención venció; elige el horario de nuevo. |
| `CANCELLATION_WINDOW_CLOSED` | 422 | Fuera del plazo gratuito de cancelación. |
| `RESCHEDULE_WINDOW_CLOSED` | 422 | Fuera del plazo gratuito para cambiar la hora. |
| `CUSTOMER_LIMIT_REACHED` | 422 | El cliente ya tiene el máximo de reservas activas. |
| `SERVICE_NOT_OFFERED` | 422 | El recurso no ofrece ese servicio. |
| `RESOURCE_UNAVAILABLE` | 422 | El recurso no está activo o no recibe reservas. |
| `INVALID_TRANSITION` | 422 | Cambio de estado no permitido. |
| `TOO_EARLY` | 422 | Completar o marcar no-show antes de la hora de inicio. |
| `LAST_OWNER` | 422 | La empresa quedaría sin dueño activo. |
| `OWNER_ROLE_LOCKED` / `SYSTEM_ROLE_PROTECTED` | 422 | Intento de modificar Owner o borrar un rol del sistema. |
| `LOCATION_NOT_FOUND` / `ROLE_NOT_FOUND` / `MEMBERSHIP_NOT_FOUND` | 422 | Referencia inexistente o de otra empresa. |
| `INVALID_TENANT_STATE` | 422 | Suspender una empresa ya suspendida, reactivar una activa, etc. |
| `SLUG_CONFIRMATION_MISMATCH` | 422 | Al borrar, la URL escrita no coincide. |
| `EMAIL_TAKEN` / `SLUG_TAKEN` / `ROLE_NAME_TAKEN` / `CUSTOMER_EMAIL_TAKEN` / `ALREADY_MEMBER` / `RESOURCE_EXISTS` | 409 | Valor único repetido. |
| `INVALID_CREDENTIALS` | 401 | Email o contraseña incorrectos (misma respuesta en ambos casos). |
| `REFRESH_TOKEN_INVALID` | 401 | Refresh vencido, inválido o reutilizado. Vuelve a iniciar sesión. |
| `USER_NOT_FOUND` | 404 | Al invitar, la persona aún no tiene cuenta. |
| `VALIDATION_FAILED` | 400 | El body no cumple el esquema (ver `details`). |

---

## 10. Límites de peticiones

- **General:** `RATE_LIMIT_PER_MINUTE` por IP (120 por defecto).
- **Sensibles** (registro, login, refresh, cierre de sesión): `AUTH_RATE_LIMIT_PER_MINUTE` por IP (10 por defecto).
- Al superarlo: `429` con la cabecera `Retry-After` (segundos).
- Los contadores viven en Redis, así que son comunes a todas las instancias. Si Redis no responde, las peticiones pasan y se registra el error.

---

## 11. Pruebas

| Comando | Qué cubre |
|---|---|
| `npm test` | Unitarios: motor de disponibilidad (incluido el cambio de horario de verano), máquina de estados, permisos, mensajes y `.ics`. |
| `npm run test:e2e` | Flujos completos contra PostgreSQL y Redis reales: cuentas, permisos, RLS, reservas concurrentes, notificaciones, sedes, panel, límites. |
| `npm run lint` | Oxlint con reglas de tipos. |

Las pruebas de e2e aplican las migraciones de la base de pruebas al arrancar, como rol dueño, y ejecutan la app con el rol de aplicación, igual que en producción.

---

## 12. Despliegue y operación

**Imagen Docker**

```bash
docker build -t agenda-api .
docker run --env-file .env -p 3000:3000 agenda-api
```

La imagen corre como usuario no root, solo con dependencias de producción, y tiene un healthcheck sobre `/health`.

**Orden de un despliegue**

1. Aplicar migraciones con el rol dueño: `node node_modules/typeorm/cli.js migration:run -d dist/database/data-source.js` (o `npm run migration:run`).
2. Arrancar las instancias nuevas. Con varias instancias, deja `WORKERS_ENABLED=true` en una y `false` en el resto (o usa procesos separados): los barridos ya son seguros, pero no hace falta repetirlos.
3. Comprobar `/ready`.

**Copias de seguridad**

- `scripts/backup-db.sh`: volcado comprimido con retención. Usa el rol dueño y necesita el cliente de PostgreSQL en el host.
- `scripts/restore-check.sh`: restaura la última copia en una base vacía y verifica tablas y políticas RLS. Ejecútalo periódicamente.

**Observabilidad:** logs en JSON en producción; telemetría con NestJS Observe (`npx @nestjs/observe link`).

**CI:** `.github/workflows/ci.yml` ejecuta lint, build, unitarios y e2e con PostgreSQL y Redis.

---

## 13. Limitaciones conocidas

- **Sin pagos** (Mercado Pago/Stripe) ni integración con Google Calendar. El permiso `payments.manage` está reservado.
- **Invitaciones sin correo:** la persona debe tener cuenta; la invitación se acepta desde `/me`. El envío por correo de la invitación queda pendiente.
- **Enlace de gestión en los correos:** el correo al cliente no incluye un enlace para gestionar la cita, porque el token solo se entrega en la respuesta de la reserva.
- **Límites por IP:** no por usuario. Detrás de un proxy hace falta `TRUST_PROXY` con el número correcto.
- **Reprogramar** conserva el mismo recurso y servicio.
- **SMTP** está validado solo con el transporte en memoria y el de consola; el envío real conviene probarlo con tu proveedor antes de producción.
# agenda-backend
