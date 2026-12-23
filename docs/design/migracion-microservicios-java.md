# Migración de agenda-backend: monolito modular NestJS → microservicios Java

| | |
|---|---|
| **Estado** | Borrador para revisión |
| **Fecha** | 2026-12-07 |
| **Origen** | `agenda-backend` (NestJS 12, TypeORM, PostgreSQL 16 con RLS, BullMQ/Redis) |
| **Destino** | Microservicios Java (Java 25 LTS, Spring Boot 4.x, Spring Cloud) |
| **Estrategia** | Strangler Fig: extracción incremental detrás de un API Gateway, sin big-bang |

---

## 1. Resumen y recomendación

El backend es un monolito modular de unas 8.100 líneas en 22 módulos NestJS. Los límites entre módulos existen en las carpetas, pero **no en los datos**: todos los módulos comparten una única base PostgreSQL, se leen las entidades entre sí (`bookings.service.ts` importa entidades de 6 módulos) y la garantía más importante del negocio, "no se puede reservar dos veces el mismo recurso", vive en una restricción `EXCLUDE USING gist` de PostgreSQL (`migrations/1796000000006-Bookings.ts:54`).

Propuesta: **6 servicios de negocio + 1 API Gateway**, extraídos uno a uno empezando por los más periféricos (notificaciones, auditoría) y dejando el núcleo de reservas para el final.

> 🎓 **Motivo de la migración: aprendizaje.** El objetivo es dominar arquitectura de microservicios con Java de forma profesional sobre un sistema real. Por eso el diseño aplica a propósito el conjunto completo de patrones (gateway, config server, outbox, sagas, proyecciones, resiliencia y observabilidad), aunque un sistema de este tamaño, con un solo equipo, podría funcionar en producción como monolito modular. Cada decisión se documenta con su *trade-off*, porque saber **cuándo no** usar un patrón es tan importante como saber aplicarlo.
>
> 📘 **Guía complementaria:** [`comunicacion-entre-microservicios.md`](./comunicacion-entre-microservicios.md) explica, con diagramas de cada flujo, cómo se comunica cada servicio con los demás, los escenarios de fallo, la configuración centralizada, la observabilidad, código Java de referencia y una ruta de aprendizaje con ejercicios.

---

## 2. Estado actual

### 2.1 Módulos y dependencias reales

Dependencias obtenidas de los `import` entre carpetas de `src/` (sin contar `common`, `config` ni `database`):

```mermaid
flowchart LR
    subgraph IAM["🔐 Identidad y acceso"]
        identity[identity]
        staff[staff]
        roles[roles]
        tenancy["tenancy<br/>TenantPolicy"]
    end
    subgraph ORG["🏢 Organización"]
        tenants[tenants]
        locations[locations]
        padmin[platform-admin]
    end
    subgraph CAT["📚 Catálogo"]
        services[services]
        resources[resources]
        schedules[schedules]
    end
    subgraph BK["📅 Reservas"]
        bookings[bookings]
        availability[availability]
        customers[customers]
        panel[panel]
    end
    subgraph BG["⚙️ Segundo plano"]
        notifications["notifications<br/>workers"]
        outbox[outbox]
    end
    audit[📝 audit]

    bookings --> availability
    bookings --> customers
    bookings --> resources
    bookings --> services
    bookings --> tenants
    bookings --> locations
    bookings --> tenancy
    bookings --> outbox
    availability --> schedules
    availability --> resources
    availability --> services
    availability --> tenants
    availability --> locations
    panel --> bookings
    panel --> availability
    tenancy --> staff
    tenancy --> roles
    tenancy --> resources
    tenancy --> locations
    tenancy --> tenants
    tenants --> roles
    tenants --> staff
    staff --> roles
    staff --> resources
    roles --> resources
    roles --> services
    identity --> staff
    padmin --> tenants
    notifications --> bookings
    notifications --> customers
    notifications --> services
    notifications --> tenants
    notifications --> outbox
    bookings --> audit
    tenants --> audit

    classDef iam fill:#FFE4B5,stroke:#333,stroke-width:2px,color:black
    classDef org fill:#E6E6FA,stroke:#333,stroke-width:2px,color:darkblue
    classDef cat fill:#90EE90,stroke:#333,stroke-width:2px,color:darkgreen
    classDef bk fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    classDef bg fill:#D3D3D3,stroke:#333,stroke-width:2px,color:black
    class identity,staff,roles,tenancy iam
    class tenants,locations,padmin org
    class services,resources,schedules cat
    class bookings,availability,customers,panel bk
    class notifications,outbox,audit bg
```

### 2.2 Hallazgos que condicionan el diseño

| # | Hallazgo | Evidencia | Consecuencia |
|---|---|---|---|
| H1 | Antidoble reserva con `EXCLUDE USING gist (resource_id WITH =, blocked_period WITH &&)` | `migrations/…-Bookings.ts:54` | `bookings` debe quedarse en **una sola base** con su restricción. No se puede repartir. |
| H2 | Aislamiento multi-inquilino con RLS: `set_config('app.tenant_id', …, true)` por transacción | `database/database-context.ts` | Cada servicio Java debe replicar este patrón. Va en una librería compartida. |
| H3 | `TenantPolicy` consulta memberships, roles, resources, locations y tenants **en cada petición** ("los roles nunca se leen del token") | `tenancy/tenant.policy.ts` | Es el acoplamiento más caro. Ver §5. |
| H4 | Reservar lee en la misma transacción: tenant, settings, service, resource, resource_service, working_hours, exceptions y customers (con `FOR UPDATE`) | `bookings.service.ts:458-700` | Reservas necesita **proyecciones locales** del catálogo y la organización. |
| H5 | Ya hay un **outbox transaccional** (`outbox_messages`) y un relay hacia BullMQ | `outbox/outbox.service.ts`, `notifications/outbox-relay.service.ts` | Es la base del bus de eventos y reduce mucho el riesgo. |
| H6 | El alta de un negocio inserta tenant, settings, roles sembrados y la membresía del dueño en **una sola transacción** | `tenants.service.ts:83-130` | Se convierte en una **saga** (§6.2). |
| H7 | Los workers ya son un proceso aparte (`WORKERS_ENABLED`) | `app.module.ts`, `workers.module.ts` | Notificaciones es el primer candidato natural. |
| H8 | Locks con `pg_try_advisory_xact_lock` para tareas de una sola instancia | `outbox-relay.service.ts` | En Java: ShedLock. |
| H9 | Las FK cruzan contextos (`bookings.resource_id → resources`, `customers.user_id → users`, todo → `tenants`) | migraciones | Hay que eliminar las FK entre servicios y sustituirlas por IDs y validación por eventos. |

---

## 3. Arquitectura objetivo

### 3.1 Servicios (bounded contexts)

| Servicio | Módulos de origen | Tablas propias | Publica | Consume |
|---|---|---|---|---|
| **iam-service** 🔐 | identity, staff, roles, tenancy | users, refresh_tokens, refresh_token_families, memberships, roles, role_services | `membership.*`, `role.*`, `user.disabled` | `tenant.created`, `resource.linked`, `location.suspended` |
| **organization-service** 🏢 | tenants, locations, platform-admin | tenants, tenant_settings, locations | `tenant.created/status_changed/settings_updated`, `location.*` | `tenant.access_provisioned` |
| **catalog-service** 📚 | services, resources, schedules | services, resources, resource_services, working_hours, schedule_exceptions | `service.*`, `resource.*`, `schedule.changed` | `location.*`, `membership.deactivated` |
| **booking-service** 📅 | bookings, availability, customers, panel, hold-sweeper, outbox | bookings, booking_events, customers, outbox, **proyecciones** de catálogo, organización y acceso | `booking.requested/confirmed/payment_requested/rescheduled/cancelled/expired` | `service.*`, `resource.*`, `schedule.changed`, `tenant.*`, `location.*`, `membership.*`, `role.*` |
| **notification-service** 📨 | notifications (workers) | notifications, scheduled_reminders, proyección de contacto | `notification.sent/failed` | `booking.*` |
| **audit-service** 📝 | audit | audit_log | — | todos los eventos `*.changed` y de auditoría |
| **api-gateway** 🌐 | throttling, enrutamiento | — (rate limit en Redis) | — | — |
| **config-server** ⚙️ *(plataforma)* | `config/env.ts`, `.env` | — (repositorio Git `agenda-config`) | refrescos por Spring Cloud Bus | — |
| **observabilidad** 📊 *(plataforma)* | NestJS Observe | Tempo, Prometheus y Loki | — | OTLP de todos los servicios |

**Por qué estas fronteras:**
- **Disponibilidad va con reservas**, no con catálogo: el cálculo de huecos lee las reservas vivas, y la validación final se hace en la misma transacción que la inserción (H1, H4).
- **Horarios (schedules) va con catálogo**: es la configuración de un recurso, cambia poco y la gestiona el personal. Reservas la recibe como proyección.
- **Customers va con reservas**: se crea o actualiza dentro de la reserva y su límite de reservas usa `FOR UPDATE` en la misma transacción.
- **Panel** es una vista de lectura sobre reservas y disponibilidad: va como un endpoint del booking-service y no como un servicio aparte.

### 3.2 Vista de componentes

```mermaid
flowchart TB
    Client["👤 Clientes públicos<br/>y panel del personal"] --> GW

    subgraph Edge["🌐 Borde"]
        GW["API Gateway<br/>Spring Cloud Gateway<br/>JWT + rate limit"]
    end

    GW -->|"/auth, /me, /staff, /roles"| IAM
    GW -->|"/tenants, /locations, /admin"| ORG
    GW -->|"/services, /resources, /working-hours"| CAT
    GW -->|"/public/*, /bookings, /customers, /panel"| BK
    GW -.->|"rutas aún no migradas"| MONO["🟨 Monolito NestJS<br/>en retirada"]

    IAM["🔐 iam-service"] --> DB1[("💾 iam_db")]
    ORG["🏢 organization-service"] --> DB2[("💾 org_db")]
    CAT["📚 catalog-service"] --> DB3[("💾 catalog_db")]
    BK["📅 booking-service"] --> DB4[("💾 booking_db<br/>EXCLUDE gist + RLS")]
    NOT["📨 notification-service"] --> DB5[("💾 notification_db")]
    AUD["📝 audit-service"] --> DB6[("💾 audit_db")]

    IAM -->|outbox| MQ
    ORG -->|outbox| MQ
    CAT -->|outbox| MQ
    BK -->|outbox| MQ
    MQ{{"🐰 RabbitMQ<br/>exchange agenda.events"}}
    MQ --> BK
    MQ --> IAM
    MQ --> CAT
    MQ --> NOT
    MQ --> AUD

    NOT --> SMTP["📧 SMTP"]
    NOT --> WA["💬 WhatsApp API"]
    GW --> REDIS[("⚡ Redis")]

    classDef svc fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    classDef db fill:#E6E6FA,stroke:#333,stroke-width:2px,color:darkblue
    classDef edge fill:#90EE90,stroke:#333,stroke-width:2px,color:darkgreen
    classDef legacy fill:#FFFACD,stroke:#B8860B,stroke-width:2px,stroke-dasharray:5 5,color:black
    classDef ext fill:#FFE4B5,stroke:#333,stroke-width:2px,color:black
    class IAM,ORG,CAT,BK,NOT,AUD svc
    class DB1,DB2,DB3,DB4,DB5,DB6,REDIS db
    class GW,MQ edge
    class MONO legacy
    class SMTP,WA ext
```

### 3.3 Propiedad de los datos

```mermaid
erDiagram
    ORG_TENANTS ||--|| ORG_TENANT_SETTINGS : "configura"
    ORG_TENANTS ||--o{ ORG_LOCATIONS : "tiene"
    IAM_USERS ||--o{ IAM_MEMBERSHIPS : "pertenece"
    IAM_ROLES ||--o{ IAM_MEMBERSHIPS : "asigna"
    CAT_RESOURCES ||--o{ CAT_RESOURCE_SERVICES : "ofrece"
    CAT_SERVICES ||--o{ CAT_RESOURCE_SERVICES : "se ofrece en"
    CAT_RESOURCES ||--o{ CAT_WORKING_HOURS : "trabaja"
    BK_CUSTOMERS ||--o{ BK_BOOKINGS : "reserva"
    BK_BOOKINGS ||--o{ BK_BOOKING_EVENTS : "historial"
    BK_BOOKINGS ||--o{ BK_OUTBOX : "anuncia"
    BK_CATALOG_PROJECTION ||--o{ BK_BOOKINGS : "valida"
    BK_ACCESS_PROJECTION ||--o{ BK_BOOKINGS : "autoriza"

    BK_BOOKINGS {
        uuid id PK
        uuid tenant_id "sin FK: id de otro servicio"
        uuid resource_id "sin FK: viene de catalog"
        uuid service_id "sin FK: viene de catalog"
        uuid customer_id FK
        tstzrange blocked_period "EXCLUDE gist"
        text status
    }
    BK_CATALOG_PROJECTION {
        uuid resource_id
        uuid service_id
        int duration_minutes
        int price_cents
        bool active
        jsonb working_hours
        bigint source_version "orden de eventos"
    }
    BK_ACCESS_PROJECTION {
        uuid membership_id
        uuid user_id
        uuid tenant_id
        text_array permissions
        bool active
    }
```

Reglas:
1. **Una base por servicio.** Al principio puede ser el mismo clúster PostgreSQL con **un esquema y un rol de BD por servicio** (`GRANT` solo sobre su esquema). Así la propiedad se aplica desde el primer día sin pagar varias instancias.
2. **Ninguna FK entre servicios.** Las referencias son UUID. La integridad se mantiene con eventos: por ejemplo, `resource.deleted` hace que reservas rechace nuevas reservas sobre ese recurso.
3. **RLS en todos los servicios con datos de inquilino**: se mantienen las políticas `tenant_isolation` actuales.
4. **Las proyecciones son de solo lectura** y guardan `source_version`. Un evento más antiguo que la versión guardada se descarta, porque los eventos pueden llegar desordenados.

---

## 4. Stack Java y equivalencias

| Necesidad                  | Hoy (NestJS)                             | Java (propuesta)                                                                                                                                       |
| -------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Runtime                    | Node 24, ESM                             | **Java 25 LTS**, hilos virtuales activados                                                                                                             |
| Framework                  | NestJS 12                                | **Spring Boot 4.x** (Spring Web MVC)                                                                                                                   |
| ORM / migraciones          | TypeORM + migraciones TS                 | **Spring Data JPA (Hibernate)** + **Flyway**                                                                                                           |
| RLS por transacción        | `DatabaseContext.run()`                  | Librería `agenda-tenancy`: `TenantScope` + un aspecto en `@Transactional` que ejecuta `set_config('app.tenant_id', ?, true)` al empezar la transacción |
| Validación                 | Zod                                      | Jakarta Bean Validation (`@Valid`, records)                                                                                                            |
| Autenticación              | `@nestjs/authentication`, JWT HS256      | iam-service emite **JWT RS256 con JWKS**; los demás usan **Spring Security OAuth2 Resource Server** y solo verifican                                   |
| Autorización               | `@nestjs/authorization` + `TenantPolicy` | `@PreAuthorize("@tenantPolicy.can(#tenantId,'bookings.manage.any')")` sobre la proyección local (§5)                                                   |
| Rate limiting              | `@nestjs/throttler` + Redis              | **Spring Cloud Gateway** `RedisRateLimiter`                                                                                                            |
| Outbox                     | Tabla propia + relay a BullMQ            | Tabla `outbox` + relay con `@Scheduled` + **ShedLock** (o Debezium CDC si se quiere evitar polling)                                                    |
| Mensajería                 | BullMQ (cola interna)                    | **RabbitMQ + Spring AMQP**: exchange `topic` `agenda.events`, una cola por consumidor con DLQ                                                          |
| Tareas programadas y locks | `@nestjs/schedule` + advisory locks      | `@Scheduled` + **ShedLock** (JDBC)                                                                                                                     |
| Recordatorios diferidos    | Trabajos retrasados de BullMQ            | Tabla `scheduled_reminders` y un poller con ShedLock (o Quartz con JDBC JobStore)                                                                      |
| Resiliencia                | —                                        | **Resilience4j**: circuit breaker, retry con backoff y bulkhead para SMTP, WhatsApp y llamadas síncronas                                               |
| Correo / ICS               | `@nestjs/mail`, nodemailer, `ics`        | Spring Mail + **ical4j**                                                                                                                               |
| Fechas y zonas horarias    | Luxon                                    | `java.time` (`ZonedDateTime`, `ZoneId`)                                                                                                                |
| OpenAPI                    | `@nestjs/swagger`                        | **springdoc-openapi**                                                                                                                                  |
| Salud                      | `@nestjs/terminus`                       | Spring Boot Actuator (`/actuator/health/liveness`, `/readiness`)                                                                                       |
| Configuración              | `@nestjs/config` + `.env` validado con Zod | **Spring Cloud Config Server** (repo Git, perfiles, `{cipher}`) + **Spring Cloud Bus** sobre RabbitMQ para recargar en caliente; `@ConfigurationProperties` validadas |
| Observabilidad             | NestJS Observe                           | **Micrometer + OpenTelemetry (OTLP)** → Collector → **Tempo** (trazas), **Prometheus** (métricas), **Loki** (logs JSON) y **Grafana** (paneles y alertas). En local, todo en `grafana/otel-lgtm` |
| Pruebas                    | Vitest, supertest                        | JUnit 5, **Testcontainers** (Postgres, RabbitMQ), **Spring Cloud Contract** o Pact                                                                     |
| Errores                    | `DomainError` + filtro                   | `@RestControllerAdvice` con **ProblemDetail (RFC 9457)**, manteniendo los mismos `code` (`HOLD_EXPIRED`, `PHONE_REQUIRED`, …)                          |

**Librerías internas compartidas** (artefactos Maven versionados; nunca contienen lógica de negocio):
- `agenda-tenancy`: `TenantScope`, el aspecto RLS, `system()` y `global()`.
- `agenda-events`: los sobres de evento (`EventEnvelope<T>` con `eventId`, `type`, `tenantId`, `occurredAt`, `version`), el outbox y la deduplicación de consumidores.
- `agenda-security`: la configuración del resource server y el `TenantPolicy` sobre la proyección.

---

## 5. Autorización: la decisión más delicada

Hoy `TenantPolicy` resuelve los permisos con 4 o 5 consultas en la misma base y en cada petición, de modo que un cambio de rol se aplica en la siguiente petición (H3). Opciones:

| Opción | Latencia | Frescura | Acoplamiento | Veredicto |
|---|---|---|---|---|
| A. Cada servicio llama a `iam-service /authorize` | +1 salto por petición | Inmediata | iam pasa a ser un punto único de fallo | ❌ Solo como respaldo |
| B. Permisos dentro del JWT | 0 | Hasta 15 min de retraso | Bajo | ❌ Contradice la regla actual |
| C. **Proyección de acceso local** alimentada por eventos de iam | 0 (consulta local) | Segundos | Bajo | ✅ **Recomendada** |

Con la opción C, iam-service publica `membership.activated/deactivated/role_changed`, `role.permissions_changed` y `resource.linked_to_membership`, y organization publica `location.suspended`. Cada servicio que autoriza mantiene una tabla `access_projection` y la librería `agenda-security` evalúa allí las mismas reglas de `tenant.policy.ts` (`can`, `canManageBooking`, `canConfirmBooking`, `bookingReadScope`).

**Coste asumido:** una baja de personal tarda unos segundos en aplicarse, en vez de aplicarse en la siguiente petición. Para acciones críticas (desactivar un usuario) iam-service además **revoca las familias de refresh tokens**, y el access token caduca en 15 minutos como máximo.

---

## 6. Flujos clave

### 6.1 Reserva pública: retención, confirmación y notificación

```mermaid
sequenceDiagram
    autonumber
    actor C as 👤 Cliente
    participant GW as 🌐 Gateway
    participant BK as 📅 booking-service
    participant DB as 💾 booking_db
    participant R as 🔁 Outbox relay
    participant MQ as 🐰 RabbitMQ
    participant N as 📨 notification-service
    participant WA as 💬 WhatsApp

    C->>GW: POST /public/{slug}/bookings con Idempotency-Key
    GW->>GW: Rate limit por IP
    GW->>BK: Reenvía la petición
    BK->>DB: BEGIN y set_config app.tenant_id
    BK->>DB: Lee la proyección de catálogo y los ajustes
    BK->>DB: Upsert del cliente con FOR UPDATE y límite
    BK->>DB: INSERT booking con status hold
    alt Solapamiento detectado por EXCLUDE gist
        DB-->>BK: 23P01 exclusion_violation
        BK-->>C: 409 SLOT_TAKEN
    else Hueco libre
        DB-->>BK: OK y COMMIT
        BK-->>C: 201 con booking y manageToken
    end

    C->>BK: POST .../confirm con manageToken
    BK->>DB: BEGIN, transición a confirmed y booking_event
    BK->>DB: INSERT en outbox de booking.confirmed
    BK->>DB: COMMIT atómico de reserva y mensaje
    BK-->>C: 200 confirmed

    loop Cada 2 segundos con ShedLock
        R->>DB: SELECT pending FOR UPDATE SKIP LOCKED
        R->>MQ: publish booking.confirmed con publisher confirms
        R->>DB: Marca published
    end
    MQ->>N: booking.confirmed
    N->>N: Deduplica por eventId
    N->>WA: Envía la plantilla con circuit breaker y reintento
    N->>N: Programa los recordatorios
```

### 6.2 Alta de un negocio (saga coreografiada)

Hoy es una sola transacción (H6). En microservicios pasa a ser una saga con estado `provisioning`:

```mermaid
sequenceDiagram
    autonumber
    actor U as 👤 Dueño
    participant ORG as 🏢 organization-service
    participant MQ as 🐰 RabbitMQ
    participant IAM as 🔐 iam-service
    participant BK as 📅 booking-service
    participant CAT as 📚 catalog-service

    U->>ORG: POST /tenants
    ORG->>ORG: INSERT tenant en provisioning, settings y outbox
    ORG-->>U: 202 con tenantId y status provisioning
    ORG->>MQ: tenant.created con ownerUserId
    MQ->>IAM: tenant.created
    MQ->>BK: tenant.created para la proyección
    MQ->>CAT: tenant.created para la proyección
    alt Siembra correcta
        IAM->>IAM: Siembra roles y membresía owner en una transacción
        IAM->>MQ: tenant.access_provisioned
        MQ->>ORG: tenant.access_provisioned
        ORG->>ORG: status pasa a active
    else Fallo tras los reintentos
        IAM->>MQ: tenant.provisioning_failed
        MQ->>ORG: tenant.provisioning_failed
        ORG->>ORG: Compensa con status failed
    end
    U->>ORG: GET /tenants/id hasta ver active
```

Hay que adaptar el frontend: tras crear el negocio, consultar el estado (o recibirlo por SSE) hasta que pase a `active`.

### 6.3 Ciclo de vida de una reserva

```mermaid
stateDiagram-v2
    [*] --> hold: holdForClient
    hold --> expired: HoldSweeper o confirmación tardía
    hold --> confirmed: confirm con autoConfirm y sin pago previo
    hold --> pending: confirm con confirmación manual o pago previo
    pending --> confirmed: confirmForStaff
    pending --> cancelled: cancel
    confirmed --> cancelled: cancel
    confirmed --> completed: completeForStaff
    confirmed --> no_show: noShowForStaff
    confirmed --> rescheduled: reschedule crea una reserva nueva
    expired --> [*]
    cancelled --> [*]
    completed --> [*]
    no_show --> [*]
    rescheduled --> [*]
```

La máquina de estados (`booking-state.ts`) se porta tal cual a un `enum` Java con `canTransition`. Las transiciones que generan eventos son: `confirmed`, `pending` con pago (`payment_requested`), `cancelled`, `rescheduled` y `expired`.

---

## 7. Catálogo de eventos (contratos)

Sobre común (JSON y versionado):

```json
{
  "eventId": "uuid",
  "type": "booking.confirmed",
  "version": 1,
  "tenantId": "uuid",
  "aggregateId": "uuid",
  "aggregateVersion": 7,
  "occurredAt": "2026-12-07T10:00:00Z",
  "traceparent": "00-…",
  "payload": { }
}
```

| Evento | Productor | Consumidores | Payload mínimo |
|---|---|---|---|
| `booking.requested / confirmed / payment_requested / rescheduled / cancelled` | booking | notification, audit | bookingId, resourceId, serviceId, customer (nombre, email, teléfono), startsAt, endsAt, previousBookingId |
| `booking.expired` | booking | audit | bookingId |
| `service.upserted / deactivated` | catalog | booking | serviceId, durationMinutes, priceCents, currency, requiresPayment, active |
| `resource.upserted / deleted` | catalog | booking, iam | resourceId, locationId, membershipId, serviceLinks[] |
| `schedule.changed` | catalog | booking | resourceId, workingHours[], exceptions[] |
| `tenant.created / status_changed / settings_updated` | organization | iam, catalog, booking | tenantId, slug, status, settings (holdMinutes, autoConfirm, requireCustomerPhone, …) |
| `location.upserted / suspended` | organization | booking, catalog, iam | locationId, timezone, suspendedAt |
| `membership.* / role.permissions_changed` | iam | booking, catalog | membershipId, userId, roleId, permissions[], status |

Reglas: los consumidores son **idempotentes** (tabla `processed_events(event_id)` en la misma transacción que el efecto), un cambio incompatible exige `version + 1` y convivencia de ambas versiones, y los mensajes envenenados van a una **DLQ** con alerta.

---

## 8. Resiliencia

| Patrón | Dónde | Configuración inicial |
|---|---|---|
| Transactional outbox | Todo servicio que publica | Relay cada 1–2 s, `FOR UPDATE SKIP LOCKED`, ShedLock |
| Consumidor idempotente | Todo consumidor | `processed_events`, con retención de 30 días |
| Retry con backoff exponencial | notification hacia SMTP y WhatsApp | 5 intentos: 2 s, 8 s, 30 s, 2 min, 10 min, y después la DLQ |
| Circuit breaker | notification hacia WhatsApp | Se abre con un 50 % de fallos en 20 llamadas y prueba de nuevo a los 30 s |
| Bulkhead | notification (correo y WhatsApp en pools separados) | Una caída de WhatsApp no frena el correo |
| Timeouts | Toda llamada síncrona | 2 s por defecto |
| Rate limiting | Gateway | Mantener `RATE_LIMIT_PER_MINUTE` y `AUTH_RATE_LIMIT_PER_MINUTE` |
| Reconciliación | booking: proyecciones | Un job nocturno compara el recuento y el hash de la proyección con el endpoint `/internal/snapshot` de catalog y org, y la reconstruye si difieren |

La ruta de reservar es **100 % local** (proyecciones y BD propia), así que una caída de catálogo, organización o iam **no impide reservar**.

---

## 9. Plan de migración (Strangler Fig)

```mermaid
flowchart LR
    F0["F0 · Plataforma<br/>Gateway delante del monolito<br/>Config Server y RabbitMQ<br/>observabilidad LGTM<br/>tests de contrato"] --> F1
    F1["F1 · notification-service<br/>consume booking.*<br/>WORKERS_ENABLED=false"] --> F2
    F2["F2 · audit-service<br/>el monolito publica eventos<br/>de auditoría"] --> F3
    F3["F3 · iam-service<br/>JWT RS256 y JWKS<br/>migración de refresh tokens"] --> F4
    F4["F4 · organization-service<br/>saga de alta"] --> F5
    F5["F5 · catalog-service<br/>los eventos alimentan<br/>las proyecciones"] --> F6
    F6["F6 · booking-service<br/>núcleo, con shadow traffic"] --> F7
    F7["F7 · Retirada<br/>del monolito"]

    classDef safe fill:#90EE90,stroke:#333,stroke-width:2px,color:darkgreen
    classDef mid fill:#FFD700,stroke:#333,stroke-width:2px,color:black
    classDef risky fill:#FFB6C1,stroke:#DC143C,stroke-width:2px,color:black
    class F0,F1,F2 safe
    class F3,F4,F5 mid
    class F6,F7 risky
```

| Fase | Qué se hace | Criterio de salida |
|---|---|---|
| **F0 · Plataforma** | Spring Cloud Gateway delante de NestJS, con todas las rutas hacia el monolito. **Config Server** con el repo `agenda-config` y Spring Cloud Bus. RabbitMQ y **`grafana/otel-lgtm`** en `docker-compose`. El relay del monolito publica **también** en RabbitMQ con el sobre de §7. Se congela el OpenAPI actual como contrato y se escriben tests de contrato sobre él. OpenTelemetry en el monolito, para que las trazas unan Node y Java. Paneles y alertas base (guía §10). | El tráfico pasa por el gateway sin regresiones. El gateway toma su configuración del Config Server y la recarga con `busrefresh`. Los eventos de `booking.*` están visibles en RabbitMQ. Una traza gateway → NestJS es visible en Grafana. |
| **F1 · Notificaciones** | Servicio Java que consume `booking.*`, envía correo y WhatsApp, y programa los recordatorios. Necesita los datos de contacto en el payload (hoy `notification-sender` los lee de la BD, así que hay que **enriquecer el evento en el monolito**). Se ejecuta en modo sombra (sin enviar) comparando con el worker de Node, y después se cambia. | Una semana con la misma tasa de envíos. `WORKERS_ENABLED=false` en Node, salvo el HoldSweeper, que se mueve a un `@Scheduled` mínimo del monolito. |
| **F2 · Auditoría** | `AuditService` del monolito escribe en el outbox en lugar de `audit_log`. El servicio Java guarda y expone `GET /tenants/{id}/audit`. | `audit_log` se escribe solo desde el servicio. |
| **F3 · IAM** | Se portan `/auth`, `/me`, `/staff` y `/roles`. Se pasa a firma RS256 y el monolito valida con JWKS. Se migran `users`, `refresh_token_families` y `refresh_tokens` sin cerrar sesiones (mismo formato de hash). iam publica `membership.*` y `role.*`; el monolito mantiene su `TenantPolicy` leyendo **vistas** sobre las tablas de iam durante la transición. | Login, refresco y revocación funcionan. El gateway enruta las rutas de IAM a Java. |
| **F4 · Organización** | Tenants, settings, locations y admin. Saga de alta (§6.2). | Alta de negocio de extremo a extremo con estado `provisioning → active`. |
| **F5 · Catálogo** | Services, resources y schedules. Publica eventos. El monolito, que aún reserva, **sigue leyendo las mismas tablas** (esquema compartido de solo lectura) hasta F6. | El CRUD de catálogo funciona desde Java. Los eventos se publican con `aggregateVersion`. |
| **F6 · Reservas** | Se porta el motor (`availability/engine/*`: `intervals`, `working-time`, `slots`) con **tests dorados**: los mismos casos de entrada se ejecutan en Node y en Java y la salida tiene que ser idéntica, incluidos cambios de hora y zonas. Se construyen las proyecciones con un backfill inicial más eventos. Se envía *shadow traffic* de `GET /public/*/availability` comparando respuestas. Después se cambian las escrituras por inquilino (flag en el gateway por `tenantId`). | Cero diferencias de disponibilidad durante 2 semanas. Las escrituras van al 100 % a Java. |
| **F7 · Retirada** | Se quitan las rutas del monolito, se eliminan las FK cruzadas y se separan los esquemas en bases distintas si hace falta. | El monolito está apagado. |

**Regla de oro en cada fase:** el gateway permite **volver atrás cambiando una ruta**, y ningún dato se mueve sin que haya un camino de vuelta.

---

## 10. Riesgos

| Riesgo | Impacto | Mitigación |
|---|---|---|
| Diferencias de cálculo de huecos entre el motor Node y el Java (zonas horarias, DST) | Reservas en horas incorrectas | Tests dorados, tráfico sombra, `java.time` con `ZoneId` del local, nunca offsets fijos |
| Proyecciones desfasadas: un servicio desactivado sigue reservable unos segundos | Reserva inválida ocasional | Versión del agregado, reconciliación nocturna, y el personal puede cancelar. Es aceptable para el negocio. |
| Doble envío de notificaciones durante F1 | Mala experiencia del cliente | Modo sombra y deduplicación por `eventId` antes de activar |
| Romper sesiones al migrar IAM | Usuarios deslogueados | Mantener el formato de hash de los refresh tokens y una ventana con HS256 y RS256 aceptados a la vez |
| Complejidad operativa (7 despliegues, broker, trazas) | Más incidencias | Plataforma lista en F0: CI por servicio, Helm o Compose, dashboards y alertas de DLQ |
| Saga de alta a medias | Negocio atascado en `provisioning` | Timeout de la saga, compensación a `failed` y reintento manual desde admin |

---

## 11. Decisiones abiertas

1. ~~¿Migración completa o monolito modular Java + workers?~~ **Decidido:** migración completa, porque el objetivo es el aprendizaje (§1).
2. **Broker:** RabbitMQ (más simple, encaja con el volumen actual) frente a Kafka (replay y retención de eventos). Recomendación: RabbitMQ; reconsiderar Kafka solo si se necesita reprocesar el historial.
3. **Outbox:** polling con ShedLock (simple) frente a Debezium CDC (sin polling, pero con Kafka Connect que operar). Recomendación: polling.
4. **Monorepo** (Gradle multi-proyecto con las librerías compartidas) frente a **un repo por servicio**. Recomendación: monorepo mientras haya un solo equipo.
5. **Autorización:** confirmar que el retraso de segundos de la opción C (§5) es aceptable para el negocio.
6. **Descubrimiento de servicios:** DNS de Docker Compose o Kubernetes (recomendado, menos piezas) frente a **Eureka** (Spring Cloud Netflix). Para aprender, se puede añadir Eureka como ejercicio en F1 y comparar.
7. **Secretos:** cifrado `{cipher}` del Config Server en local frente a **Vault** en un entorno de producción simulado.
