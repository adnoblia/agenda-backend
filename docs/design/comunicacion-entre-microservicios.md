# Guía didáctica: cómo se comunican los microservicios de Agenda

| | |
|---|---|
| **Documento** | Guía de aprendizaje y diseño de la comunicación entre servicios |
| **Complementa a** | [`migracion-microservicios-java.md`](./migracion-microservicios-java.md): fronteras, datos, stack y plan de fases |
| **Fecha** | 2026-12-07 |
| **Stack destino** | Java 25 LTS · Spring Boot 4.x · Spring Cloud Gateway · RabbitMQ · PostgreSQL 16 · Redis |
| **Objetivo** | Aprender microservicios de forma profesional migrando un sistema real |

---

## Índice

0. [Cómo leer esta guía](#0-cómo-leer-esta-guía)
1. [Conceptos que vas a usar](#1-conceptos-que-vas-a-usar)
2. [Mapa global de comunicación](#2-mapa-global-de-comunicación)
3. [Matriz de comunicación: quién habla con quién y por qué](#3-matriz-de-comunicación)
4. [Topología de RabbitMQ](#4-topología-de-rabbitmq)
5. [Fichas de cada microservicio](#5-fichas-de-cada-microservicio)
6. [Flujos de extremo a extremo](#6-flujos-de-extremo-a-extremo)
7. [Escenarios de fallo](#7-escenarios-de-fallo)
8. [Implementación en Java](#8-implementación-en-java)
9. [Configuración centralizada: Spring Cloud Config Server](#9-configuración-centralizada-spring-cloud-config-server)
10. [Observabilidad](#10-observabilidad)
11. [Entorno local](#11-entorno-local)
12. [Ruta de aprendizaje con ejercicios](#12-ruta-de-aprendizaje-con-ejercicios)
13. [Glosario](#13-glosario)

---

## 0. Cómo leer esta guía

Cada sección sigue el mismo orden: **concepto → por qué lo necesitamos aquí → diagrama → código**. Si un término no te suena, búscalo en el [glosario](#13-glosario).

**Leyenda común a todos los diagramas de arquitectura:**

```mermaid
flowchart LR
    A["Servicio A"] -->|"HTTP síncrono: espera respuesta"| B["Servicio B"]
    C["Servicio C"] -.->|"Evento asíncrono: no espera"| D{{"🐰 Broker"}}
    E["Servicio E"] ==>|"Acceso a su propia BD"| F[("💾 BD de E")]

    classDef svc fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    classDef bus fill:#90EE90,stroke:#333,stroke-width:2px,color:darkgreen
    classDef db fill:#E6E6FA,stroke:#333,stroke-width:2px,color:darkblue
    class A,B,C,E svc
    class D bus
    class F db
```

| Símbolo | Significado |
|---|---|
| Flecha continua `──▶` | Llamada **síncrona** (HTTP/REST). Quien llama se queda esperando. |
| Flecha discontinua `┄┄▶` | Mensaje **asíncrono** (evento por RabbitMQ). Quien publica sigue con lo suyo. |
| Flecha gruesa `══▶` | Acceso a la base de datos **propia** del servicio. |
| 🔐 🏢 📚 📅 📨 📝 🌐 | iam, organization, catalog, booking, notification, audit, gateway |

---

## 1. Conceptos que vas a usar

### 1.1 Síncrono frente a asíncrono

> **Regla práctica del proyecto:** usa **síncrono** cuando necesitas la respuesta **ahora** para contestar al usuario y aceptas que, si el otro servicio cae, tu operación también falla. Usa **asíncrono** cuando basta con que **otro se entere** del cambio, aunque sea unos segundos después.

```mermaid
sequenceDiagram
    autonumber
    participant A as Servicio A
    participant B as Servicio B
    participant MQ as 🐰 Broker
    participant C as Servicio C

    rect rgb(255, 228, 225)
    Note over A,B: SÍNCRONO · acoplamiento temporal
    A->>B: GET /recurso
    Note right of B: A está bloqueado esperando
    B-->>A: 200 OK con datos
    end

    rect rgb(224, 255, 224)
    Note over A,C: ASÍNCRONO · desacoplado en el tiempo
    A-)MQ: publica algo.ocurrio
    Note left of A: A sigue trabajando
    MQ-)C: entrega cuando C puede
    C->>C: reacciona
    end
```

| | Síncrono (REST) | Asíncrono (eventos) |
|---|---|---|
| Acoplamiento temporal | Alto: ambos deben estar vivos | Bajo: el broker guarda el mensaje |
| Latencia percibida | Suma la de cada salto | El usuario no la espera |
| Consistencia | Inmediata | **Eventual** (segundos) |
| Depuración | Fácil (una traza lineal) | Más difícil (necesita trazas distribuidas) |
| En Agenda se usa para | Peticiones de usuarios por el gateway, validaciones puntuales, composición de vistas de administración, reconstrucción de proyecciones | Propagar cambios de catálogo, organización y acceso; notificaciones; auditoría; sagas |

### 1.2 Comando, evento y consulta

| Tipo | Tiempo verbal | Ejemplo en Agenda | Quién decide | Transporte |
|---|---|---|---|---|
| **Comando** | Imperativo: "haz esto" | `POST /tenants/{id}/bookings/{b}/confirm` | El receptor puede **rechazarlo** | HTTP |
| **Evento** | Pasado: "esto ocurrió" | `booking.confirmed` | Ya es un hecho, **no se puede rechazar** | RabbitMQ |
| **Consulta** | Pregunta | `GET /public/{slug}/availability` | No cambia nada | HTTP |

> 💡 Un evento se nombra **en pasado** (`resource.upserted`, no `upsert.resource`). Si te descubres publicando `please.create.membership`, eso es un comando disfrazado. Puede ser válido, pero sé consciente de ello.

### 1.3 Transactional Outbox: no perder ni inventar eventos

**El problema (dual write):** guardar en la BD **y** publicar en RabbitMQ son dos sistemas distintos. Si haces el `COMMIT` y el proceso muere antes de publicar, el evento se pierde. Si publicas primero y luego falla el `COMMIT`, anuncias algo que nunca pasó.

**La solución:** se escribe el evento en una tabla `outbox` **dentro de la misma transacción** que el cambio. Un proceso aparte (el *relay*) lo lee y lo publica. El monolito actual ya lo hace (`src/outbox/outbox.service.ts`).

```mermaid
flowchart LR
    subgraph TX["🔒 Una sola transacción PostgreSQL"]
        direction TB
        W1["UPDATE bookings<br/>SET status = confirmed"]
        W2["INSERT INTO outbox<br/>booking.confirmed"]
    end
    TX ==> DB[("💾 booking_db")]
    R["🔁 Outbox relay<br/>cada 1 s"] ==>|"SELECT pending<br/>FOR UPDATE SKIP LOCKED"| DB
    R -.->|"publish + confirm"| MQ{{"🐰 RabbitMQ"}}
    R ==>|"UPDATE outbox<br/>SET published"| DB

    classDef tx fill:#FFFACD,stroke:#B8860B,stroke-width:2px,color:black
    classDef svc fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    classDef bus fill:#90EE90,stroke:#333,stroke-width:2px,color:darkgreen
    classDef db fill:#E6E6FA,stroke:#333,stroke-width:2px,color:darkblue
    class W1,W2 tx
    class R svc
    class MQ bus
    class DB db
```

Ciclo de vida de una fila del outbox:

```mermaid
stateDiagram-v2
    [*] --> pending: INSERT en la transacción de negocio
    pending --> publishing: el relay la bloquea
    publishing --> published: el broker confirma
    publishing --> pending: fallo o timeout, reintento
    pending --> failed: supera el máximo de intentos
    failed --> pending: reintento manual de un operador
    published --> [*]: purga tras 7 días
```

> ⚠️ El outbox garantiza **al menos una vez** (*at-least-once*): si el relay publica y muere antes de marcar `published`, el evento sale **dos veces**. Por eso existe el siguiente concepto.

### 1.4 Consumidor idempotente

Un consumidor es **idempotente** si procesar el mismo mensaje dos veces deja el sistema igual que procesarlo una. En Agenda cada consumidor guarda el `eventId` en `processed_events` **en la misma transacción** que su efecto.

```mermaid
flowchart TD
    M["📥 Llega un evento<br/>con eventId"] --> T["BEGIN"]
    T --> I["INSERT INTO processed_events<br/>ON CONFLICT DO NOTHING"]
    I --> Q{"¿Insertó una fila?"}
    Q -->|"Sí: es nuevo"| E["Aplica el efecto<br/>upsert de la proyección"]
    E --> C["COMMIT y ACK"]
    Q -->|"No: ya visto"| S["Ignora el efecto"]
    S --> C2["COMMIT y ACK"]
    E -->|"Excepción"| RB["ROLLBACK y NACK<br/>se reintenta"]

    classDef ok fill:#90EE90,stroke:#333,stroke-width:2px,color:darkgreen
    classDef dec fill:#FFD700,stroke:#333,stroke-width:2px,color:black
    classDef bad fill:#FFB6C1,stroke:#DC143C,stroke-width:2px,color:black
    classDef step fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    class C,C2 ok
    class Q dec
    class RB bad
    class M,T,I,E,S step
```

### 1.5 Proyección local (read model, CQRS ligero)

Una **proyección** es una copia **de solo lectura**, con **solo los campos necesarios**, de datos que pertenecen a otro servicio, y se mantiene al día escuchando sus eventos.

**Por qué aquí:** para reservar, booking-service necesita la duración del servicio, el horario del recurso, los ajustes del negocio y los permisos del usuario. Si los pidiera por HTTP en cada reserva, **una caída de catálogo impediría reservar**. Con proyecciones, la ruta crítica es 100 % local.

```mermaid
flowchart LR
    CAT["📚 catalog-service<br/>DUEÑO de services"] ==> CDB[("catalog_db<br/>services: 14 columnas")]
    CAT -.->|"service.upserted v7"| MQ{{"🐰"}}
    MQ -.-> BK["📅 booking-service"]
    BK ==> P[("booking_db<br/>service_projection: 6 columnas<br/>+ source_version")]

    classDef svc fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    classDef db fill:#E6E6FA,stroke:#333,stroke-width:2px,color:darkblue
    classDef bus fill:#90EE90,stroke:#333,stroke-width:2px,color:darkgreen
    class CAT,BK svc
    class CDB,P db
    class MQ bus
```

**Reglas de oro de una proyección:**
1. **Nunca** se escribe desde la API del servicio que la tiene. Solo la escriben los consumidores de eventos.
2. Guarda `source_version` (la versión del agregado de origen) y **descarta eventos más viejos** que la versión guardada.
3. Debe poder **reconstruirse desde cero** (con el endpoint `/internal/snapshot` del dueño, §6.13).

### 1.6 Saga: transacciones que cruzan servicios

Ya no hay una transacción que abarque dos bases. Una **saga** es una secuencia de transacciones locales en la que cada paso publica un evento que dispara el siguiente y, si algo falla, se ejecutan **compensaciones** (acciones que deshacen semánticamente lo anterior).

| Estilo | Cómo funciona | Ventaja | Inconveniente | En Agenda |
|---|---|---|---|---|
| **Coreografía** | Cada servicio reacciona a eventos de otros; nadie dirige | Simple, sin punto central | El flujo está repartido y cuesta verlo entero | Alta de negocio (§6.3) |
| **Orquestación** | Un orquestador envía comandos y lleva el estado | El flujo se ve en un solo sitio | El orquestador es otra pieza más | Ejercicio opcional (§12, F4) |

### 1.7 API Composition

Cuando una pantalla necesita datos de varios servicios **en el momento** y no hay una proyección, un servicio (o el gateway) **llama a los demás y une las respuestas**. En Agenda se usa en la vista de detalle de un negocio en el panel de administración (§6.12). Es aceptable porque es una pantalla interna con poco tráfico y puede degradarse con un *fallback*.

### 1.8 Patrones de resiliencia

```mermaid
flowchart LR
    S["Servicio"] --> TO["⏱️ Timeout<br/>no esperes para siempre"]
    TO --> RT["🔄 Retry + backoff<br/>reintenta fallos transitorios"]
    RT --> CB["🔌 Circuit breaker<br/>deja de insistir si el otro está caído"]
    CB --> BH["🧱 Bulkhead<br/>aísla recursos por dependencia"]
    BH --> FB["🛟 Fallback<br/>respuesta degradada"]
    FB --> D["Dependencia externa"]

    classDef p fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    classDef ext fill:#FFE4B5,stroke:#333,stroke-width:2px,color:black
    class TO,RT,CB,BH,FB p
    class S,D ext
```

Resilience4j los aplica **en este orden** (de fuera hacia dentro): Retry → CircuitBreaker → RateLimiter → TimeLimiter → Bulkhead. Fíjate en que el retry envuelve al circuit breaker: cuando el circuito está abierto, el reintento falla de inmediato y no castiga al servicio caído.

---

## 2. Mapa global de comunicación

Esta es **la vista más importante de la guía**: todas las conversaciones entre servicios en un solo diagrama.

```mermaid
flowchart TB
    U["👤 Cliente público"]
    P["🧑‍💼 Personal del negocio"]
    A["🛡️ Admin de plataforma"]

    U --> GW
    P --> GW
    A --> GW

    GW["🌐 api-gateway :8080<br/>JWT · rate limit · rutas"]
    GW --> IAM
    GW --> ORG
    GW --> CAT
    GW --> BK
    GW --> AUD
    GW -.->|"JWKS cacheado"| IAM

    IAM["🔐 iam-service :8081"]
    ORG["🏢 organization-service :8082"]
    CAT["📚 catalog-service :8083"]
    BK["📅 booking-service :8084"]
    NOT["📨 notification-service :8085"]
    AUD["📝 audit-service :8086"]

    ORG -->|"API composition<br/>miembros del negocio"| IAM
    IAM -->|"valida serviceIds<br/>al editar un rol"| CAT
    BK -->|"reconstrucción<br/>/internal/snapshot"| CAT
    BK -->|"reconstrucción<br/>/internal/snapshot"| ORG

    MQ{{"🐰 RabbitMQ · exchange agenda.events"}}

    IAM -.->|"membership.* role.* user.*<br/>tenant.access_provisioned"| MQ
    ORG -.->|"tenant.* location.*"| MQ
    CAT -.->|"service.* resource.* schedule.*"| MQ
    BK -.->|"booking.*"| MQ
    NOT -.->|"notification.*"| MQ

    MQ -.->|"tenant.created location.*<br/>resource.* user.disabled"| IAM
    MQ -.->|"tenant.access_provisioned<br/>tenant.provisioning_failed"| ORG
    MQ -.->|"tenant.created location.*<br/>membership.deactivated"| CAT
    MQ -.->|"catálogo, organización<br/>y acceso"| BK
    MQ -.->|"booking.* tenant.*"| NOT
    MQ -.->|"todo"| AUD

    NOT --> SMTP["📧 SMTP"]
    NOT --> WA["💬 WhatsApp Cloud API"]

    classDef actor fill:#FFE4B5,stroke:#333,stroke-width:2px,color:black
    classDef edge fill:#90EE90,stroke:#333,stroke-width:2px,color:darkgreen
    classDef svc fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    classDef core fill:#4682B4,stroke:#333,stroke-width:3px,color:white
    classDef bus fill:#FFD700,stroke:#333,stroke-width:2px,color:black
    classDef ext fill:#D3D3D3,stroke:#333,stroke-width:2px,color:black
    class U,P,A actor
    class GW edge
    class IAM,ORG,CAT,NOT,AUD svc
    class BK core
    class MQ bus
    class SMTP,WA ext
```

**Cómo leerlo:**
- Las **flechas continuas** entre servicios son **solo 4**, y ninguna está en la ruta de una reserva. Es intencionado: cada llamada síncrona es un punto donde un fallo se propaga.
- **booking-service** (en azul oscuro) es el *core domain*: el que más eventos consume y el que menos depende en tiempo real de los demás.
- **audit-service** solo escucha: es un consumidor puro, ideal para aprender.
- **No aparecen** los servicios de plataforma, para no saturar el mapa: **config-server** (todos lo consultan al arrancar, §9) y el stack de **observabilidad** (todos le envían telemetría, §10). Son *transversales*: hablan con todos, pero no forman parte del dominio.

---

## 3. Matriz de comunicación

### 3.1 Llamadas síncronas (REST)

| # | Origen | Destino | Endpoint | Por qué síncrono | Si el destino cae |
|---|---|---|---|---|---|
| S1 | gateway | todos | rutas públicas (§5) | El usuario espera la respuesta | 503 con `ProblemDetail`; circuit breaker por ruta |
| S2 | gateway y servicios | iam | `GET /.well-known/jwks.json` | Descargar las claves públicas para verificar JWT | Se usan las claves en caché (TTL 5 min) |
| S3 | organization | iam | `GET /internal/tenants/{id}/members/summary` | La pantalla de admin necesita datos al momento | *Fallback*: el detalle se muestra sin miembros, con un aviso |
| S4 | iam | catalog | `GET /internal/tenants/{id}/services?ids=…` | Validar al editar un rol que los servicios existen | Error 503 en la edición del rol (operación poco frecuente) |
| S5 | booking | catalog / organization | `GET /internal/tenants/{id}/snapshot` | Reconstruir una proyección completa | Se reintenta más tarde; la proyección vieja sigue sirviendo |

> 🔒 Las rutas `/internal/**` **no pasan por el gateway**. Solo son accesibles en la red interna y exigen un token de servicio (*client credentials*, §8.8).

### 3.2 Eventos (RabbitMQ)

| Evento | Productor | iam | org | catalog | booking | notification | audit |
|---|---|:-:|:-:|:-:|:-:|:-:|:-:|
| `tenant.created` | org | ✅ siembra roles | | ✅ | ✅ | ✅ | ✅ |
| `tenant.status_changed` | org | ✅ | | ✅ | ✅ | ✅ | ✅ |
| `tenant.settings_updated` | org | | | | ✅ | ✅ recalcula recordatorios | ✅ |
| `tenant.access_provisioned` | iam | | ✅ activa | | | | ✅ |
| `tenant.provisioning_failed` | iam | | ✅ compensa | | | | ✅ |
| `location.upserted` / `suspended` / `reactivated` | org | ✅ | | ✅ | ✅ | | ✅ |
| `membership.invited` / `activated` / `deactivated` / `role_changed` | iam | | | ✅ | ✅ | | ✅ |
| `role.permissions_changed` / `deleted` | iam | | | | ✅ | | ✅ |
| `user.disabled` / `enabled` | iam | | | | ✅ | | ✅ |
| `service.upserted` / `deactivated` | catalog | ✅ | | | ✅ | ✅ nombre del servicio | ✅ |
| `resource.upserted` / `deleted` | catalog | ✅ agenda vinculada | | | ✅ | | ✅ |
| `schedule.changed` | catalog | | | | ✅ | | ✅ |
| `booking.requested` / `confirmed` / `payment_requested` / `rescheduled` / `cancelled` | booking | | | | | ✅ | ✅ |
| `booking.completed` / `no_show` / `expired` | booking | | | | | | ✅ |
| `notification.sent` / `failed` | notification | | | | | | ✅ |

### 3.3 Por qué esta forma y no otra (decisiones explicadas)

| Pregunta | Respuesta |
|---|---|
| ¿Por qué notification recibe en el evento el nombre y el teléfono del cliente en vez de pedírselos a booking? | **Event-Carried State Transfer**: el evento lleva lo que el consumidor necesita, así no hay llamada de vuelta, y si booking cae, las notificaciones siguen saliendo. |
| ¿Y por qué no lleva también el nombre del negocio y los datos de pago? | Esos datos cambian poco y los usan **todas** las notificaciones de un negocio. notification mantiene una **proyección** de `tenant.*`. Así no se infla cada `booking.*`. |
| ¿Por qué iam escucha `resource.*`? | La lista de personal muestra "qué agenda tiene cada miembro" (hoy `staff.service.ts` lee `resources`). iam guarda una mini proyección `resource_id → membership_id`. |
| ¿Por qué S4 es síncrona y no una proyección de servicios en iam? | Editar un rol es raro y lo hace un administrador. Una llamada con circuit breaker es más simple que mantener otra proyección. **Ambas opciones son válidas**: es un *trade-off* consciente. |

---

## 4. Topología de RabbitMQ

**Concepto:** en RabbitMQ los productores publican en un **exchange** con una **routing key** (`booking.confirmed`). Cada servicio consumidor tiene **su propia cola**, unida al exchange con **bindings** (patrones). En un exchange de tipo `topic`, `*` sustituye a una palabra y `#` a cero o más palabras.

```mermaid
flowchart LR
    subgraph PUB["Productores · relays del outbox"]
        pORG["🏢 org"]
        pIAM["🔐 iam"]
        pCAT["📚 catalog"]
        pBK["📅 booking"]
        pNOT["📨 notification"]
    end

    EX{{"agenda.events<br/>tipo topic · durable"}}

    pORG -.-> EX
    pIAM -.-> EX
    pCAT -.-> EX
    pBK -.-> EX
    pNOT -.-> EX

    EX -.->|"tenant.created · location.* · resource.* · service.* · user.*"| Q1["iam.inbox"]
    EX -.->|"tenant.access_provisioned · tenant.provisioning_failed"| Q2["organization.inbox"]
    EX -.->|"tenant.* · location.* · membership.deactivated"| Q3["catalog.inbox"]
    EX -.->|"tenant.* · location.* · service.* · resource.* · schedule.* · membership.* · role.* · user.*"| Q4["booking.projections"]
    EX -.->|"booking.* · tenant.* · service.*"| Q5["notification.inbox"]
    EX -.->|"todas las claves"| Q6["audit.inbox"]

    Q1 --> cIAM["🔐 iam"]
    Q2 --> cORG["🏢 org"]
    Q3 --> cCAT["📚 catalog"]
    Q4 --> cBK["📅 booking"]
    Q5 --> cNOT["📨 notification"]
    Q6 --> cAUD["📝 audit"]

    DLX{{"agenda.dlx<br/>dead letter exchange"}}
    Q1 -.->|"rechazado"| DLX
    Q4 -.->|"rechazado"| DLX
    Q5 -.->|"rechazado"| DLX
    DLX -.-> DLQ["cola.dlq por servicio<br/>🚨 alerta si hay mensajes"]

    classDef ex fill:#FFD700,stroke:#333,stroke-width:2px,color:black
    classDef q fill:#E6E6FA,stroke:#333,stroke-width:2px,color:darkblue
    classDef svc fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    classDef dead fill:#FFB6C1,stroke:#DC143C,stroke-width:2px,color:black
    class EX ex
    class Q1,Q2,Q3,Q4,Q5,Q6 q
    class pORG,pIAM,pCAT,pBK,pNOT,cIAM,cORG,cCAT,cBK,cNOT,cAUD svc
    class DLX,DLQ dead
```

En la configuración real, `service.*` se escribe `service.#` y "todas las claves" es `#`.

| Decisión | Valor | Por qué |
|---|---|---|
| Un exchange para todo el dominio | `agenda.events` (topic) | Simple. Las routing keys ya separan los temas. |
| Una cola **por servicio consumidor** | `<servicio>.inbox` | Cada servicio consume a su ritmo y escala con **competing consumers** (varias instancias leen de la misma cola). |
| Colas *quorum* | `x-queue-type: quorum` | Replicadas y seguras ante la caída de un nodo de RabbitMQ. |
| Mensajes persistentes y *publisher confirms* | `deliveryMode=2`, `correlated` | El relay solo marca `published` cuando el broker confirma. |
| `prefetch` | 20 | Evita que una sola instancia acapare mensajes. |
| Reintentos en el consumidor | 3 intentos (1 s, 2 s, 4 s) y después la DLQ | Los errores transitorios se resuelven solos y los permanentes no bloquean la cola. |
| **Orden** | **No garantizado** entre instancias | Por eso `source_version` en las proyecciones (§7.2). |

---

## 5. Fichas de cada microservicio

Cada ficha responde a 5 preguntas: **qué hace**, **qué API expone**, **a quién llama**, **qué publica** y **qué escucha**.

### 5.1 🌐 api-gateway

**Responsabilidad:** puerta de entrada única. No contiene lógica de negocio.

| Qué hace | Cómo |
|---|---|
| Enruta por prefijo de ruta | Spring Cloud Gateway (`RouteLocator` o `application.yml`) |
| Valida el JWT **antes** de reenviar | OAuth2 Resource Server con JWKS de iam |
| Limita la tasa por IP o por usuario | `RequestRateLimiter` + Redis (sustituye a `src/throttling`) |
| Propaga `traceparent` y `X-Request-Id` | Micrometer Tracing |
| Desvía al monolito lo que aún no se ha migrado | Ruta de *fallback* hacia NestJS (Strangler Fig) |

| Prefijo | Destino |
|---|---|
| `/auth/**`, `/me/**`, `/tenants/*/staff/**`, `/tenants/*/roles/**`, `/admin/users/**` | iam-service |
| `/tenants` (POST), `/tenants/*` (GET y PATCH), `/tenants/*/settings`, `/tenants/*/locations/**`, `/admin/tenants/**` | organization-service |
| `/tenants/*/services/**`, `/tenants/*/resources/**`, `/tenants/*/schedule-exceptions/**` | catalog-service |
| `/public/**`, `/tenants/*/bookings/**`, `/tenants/*/customers/**`, `/tenants/*/calendar`, `/tenants/*/metrics` | booking-service |
| `/tenants/*/audit/**` | audit-service |
| cualquier otra | monolito NestJS (solo durante la migración) |

> 🧠 Fíjate en que `/admin/**` se reparte entre **dos** servicios según el subrecurso. El gateway enruta por **recurso de negocio**, no por la URL "bonita".

### 5.2 🔐 iam-service (Identity & Access Management)

```mermaid
flowchart LR
    GW["🌐 gateway"] -->|"/auth /me /staff /roles /admin/users"| IAM["🔐 iam-service"]
    ORG["🏢 org"] -->|"S3 miembros del negocio"| IAM
    ANY["todos los servicios"] -->|"S2 JWKS"| IAM
    IAM -->|"S4 valida serviceIds"| CAT["📚 catalog"]
    IAM ==> DB[("💾 iam_db<br/>users · refresh_tokens<br/>memberships · roles<br/>role_services<br/>resource_projection")]
    IAM -.->|"publica: membership.* role.*<br/>user.* tenant.access_provisioned<br/>tenant.provisioning_failed"| MQ{{"🐰"}}
    MQ -.->|"escucha: tenant.created<br/>tenant.status_changed<br/>location.* resource.* service.*"| IAM

    classDef me fill:#FFE4B5,stroke:#333,stroke-width:3px,color:black
    classDef svc fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    classDef db fill:#E6E6FA,stroke:#333,stroke-width:2px,color:darkblue
    classDef bus fill:#FFD700,stroke:#333,stroke-width:2px,color:black
    class IAM me
    class GW,ORG,ANY,CAT svc
    class DB db
    class MQ bus
```

| API pública (migrada de) | Métodos |
|---|---|
| `/auth` (`auth.controller.ts`) | `POST sign-up`, `sign-in`, `refresh`, `sign-out` |
| `/me` (`me.controller.ts`) | `GET /`, `POST memberships/{id}/accept` |
| `/tenants/{t}/staff` (`staff.controller.ts`) | `GET`, `POST`, `PATCH /{membershipId}` |
| `/tenants/{t}/roles` (`roles.controller.ts`) | `GET`, `POST`, `PATCH /{roleId}`, `DELETE /{roleId}` |
| `/admin/users` (`platform-admin.controller.ts`) | `GET`, `POST /{userId}/disable`, `POST /{userId}/enable` |
| `/.well-known/jwks.json` | `GET`: claves públicas RS256 |
| `/internal/tenants/{t}/members/summary` | `GET`: solo red interna |

**Lo que aprendes aquí:** emisión de JWT con claves asimétricas, rotación de refresh tokens por familia, JWKS, y ser **la fuente de verdad** de los permisos que otros proyectan.

### 5.3 🏢 organization-service

```mermaid
flowchart LR
    GW["🌐 gateway"] -->|"/tenants /settings /locations<br/>/admin/tenants"| ORG["🏢 organization-service"]
    ORG -->|"S3 resumen de miembros"| IAM["🔐 iam"]
    BK["📅 booking"] -->|"S5 snapshot"| ORG
    ORG ==> DB[("💾 org_db<br/>tenants · tenant_settings<br/>locations · saga_state")]
    ORG -.->|"publica: tenant.* location.*"| MQ{{"🐰"}}
    MQ -.->|"escucha: tenant.access_provisioned<br/>tenant.provisioning_failed"| ORG

    classDef me fill:#E6E6FA,stroke:#333,stroke-width:3px,color:darkblue
    classDef svc fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    classDef db fill:#E6E6FA,stroke:#333,stroke-width:2px,color:darkblue
    classDef bus fill:#FFD700,stroke:#333,stroke-width:2px,color:black
    class ORG me
    class GW,IAM,BK svc
    class DB db
    class MQ bus
```

| API pública (migrada de) | Métodos |
|---|---|
| `/tenants` (`tenants.controller.ts`) | `POST` (inicia la saga), `GET /{t}`, `PATCH /{t}`, `GET/PATCH /{t}/settings` |
| `/tenants/{t}/locations` (`locations.controller.ts`) | `GET`, `POST`, `PATCH /{locationId}` |
| `/admin/tenants` (`platform-admin.controller.ts`) | `GET`, `GET /{t}`, `POST /{t}/suspend`, `reactivate`, `delete`, `POST /{t}/locations/{l}/suspend`, `reactivate` |
| `/internal/tenants/{t}/snapshot` | `GET`: solo red interna |

**Lo que aprendes aquí:** sagas, estados intermedios (`provisioning`), compensaciones y API Composition con *fallback*.

### 5.4 📚 catalog-service

```mermaid
flowchart LR
    GW["🌐 gateway"] -->|"/services /resources<br/>/working-hours /schedule-exceptions"| CAT["📚 catalog-service"]
    IAM["🔐 iam"] -->|"S4 valida serviceIds"| CAT
    BK["📅 booking"] -->|"S5 snapshot"| CAT
    CAT ==> DB[("💾 catalog_db<br/>services · resources<br/>resource_services<br/>working_hours · schedule_exceptions<br/>location_projection")]
    CAT -.->|"publica: service.* resource.*<br/>schedule.changed"| MQ{{"🐰"}}
    MQ -.->|"escucha: tenant.* location.*<br/>membership.deactivated"| CAT

    classDef me fill:#90EE90,stroke:#333,stroke-width:3px,color:darkgreen
    classDef svc fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    classDef db fill:#E6E6FA,stroke:#333,stroke-width:2px,color:darkblue
    classDef bus fill:#FFD700,stroke:#333,stroke-width:2px,color:black
    class CAT me
    class GW,IAM,BK svc
    class DB db
    class MQ bus
```

| API pública (migrada de) | Métodos |
|---|---|
| `/tenants/{t}/services` (`services.controller.ts`) | `GET`, `POST`, `PATCH /{serviceId}` |
| `/tenants/{t}/resources` (`resources.controller.ts`) | `GET`, `POST`, `PATCH /{resourceId}`, `PUT /{resourceId}/services` |
| `/tenants/{t}/resources/{r}/working-hours` | `GET`, `PUT` |
| `/tenants/{t}/schedule-exceptions` | `GET`, `POST`, `DELETE /{exceptionId}` |
| `/internal/tenants/{t}/services`, `/internal/tenants/{t}/snapshot` | `GET`: solo red interna |

> 🧠 La restricción `working_hours_no_overlap` (EXCLUDE gist) **se queda aquí**, porque es una invariante del propio agregado *Resource*.

**Lo que aprendes aquí:** ser un buen **productor** de eventos: versionado de agregados, contratos estables y snapshots.

### 5.5 📅 booking-service (core domain)

```mermaid
flowchart LR
    GW["🌐 gateway"] -->|"/public/** /bookings<br/>/customers /calendar /metrics"| BK["📅 booking-service"]
    BK -->|"S5 snapshot solo al reconstruir"| CAT["📚 catalog"]
    BK -->|"S5 snapshot solo al reconstruir"| ORG["🏢 org"]
    BK ==> DB[("💾 booking_db<br/>bookings EXCLUDE gist · booking_events<br/>customers · outbox · processed_events<br/>tenant_projection · location_projection<br/>service_projection · resource_projection<br/>schedule_projection · access_projection")]
    BK -.->|"publica: booking.*"| MQ{{"🐰"}}
    MQ -.->|"escucha: tenant.* location.* service.*<br/>resource.* schedule.* membership.*<br/>role.* user.*"| BK
    SW["⏰ HoldSweeper<br/>cada 60 s"] --> BK

    classDef me fill:#4682B4,stroke:#333,stroke-width:3px,color:white
    classDef svc fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    classDef db fill:#E6E6FA,stroke:#333,stroke-width:2px,color:darkblue
    classDef bus fill:#FFD700,stroke:#333,stroke-width:2px,color:black
    class BK me
    class GW,CAT,ORG,SW svc
    class DB db
    class MQ bus
```

| API pública (migrada de) | Métodos |
|---|---|
| `/public/{slug}` (`public-availability.controller.ts`) | `GET availability`, `GET locations`, `GET catalog`, **servidos desde las proyecciones** |
| `/public/{slug}/bookings` (`public-bookings.controller.ts`) | `POST`, `GET /{b}`, `POST /{b}/confirm`, `cancel`, `reschedule` |
| `/tenants/{t}/bookings` (`staff-bookings.controller.ts`) | `GET`, `POST`, `GET /{b}`, `POST /{b}/confirm`, `cancel`, `complete`, `no-show`, `PATCH /{b}` |
| `/tenants/{t}/customers` (`customers.controller.ts`) | `GET`, `POST`, `PATCH /{customerId}` |
| `/tenants/{t}/calendar`, `/metrics` (`panel.controller.ts`) | `GET` |

**Lo que aprendes aquí:** proyecciones, consistencia eventual, invariantes fuertes en una sola BD, y que **la ruta crítica no dependa de la red**.

### 5.6 📨 notification-service

```mermaid
flowchart LR
    MQ{{"🐰"}} -.->|"escucha: booking.*<br/>tenant.* service.*"| NOT["📨 notification-service"]
    NOT ==> DB[("💾 notification_db<br/>notifications · scheduled_reminders<br/>tenant_projection · processed_events")]
    NOT -->|"Resilience4j: bulkhead correo"| SMTP["📧 SMTP"]
    NOT -->|"Resilience4j: CB + bulkhead"| WA["💬 WhatsApp"]
    RS["⏰ ReminderPoller<br/>cada 30 s"] --> NOT
    NOT -.->|"publica: notification.sent<br/>notification.failed"| MQ

    classDef me fill:#DDA0DD,stroke:#333,stroke-width:3px,color:black
    classDef svc fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    classDef db fill:#E6E6FA,stroke:#333,stroke-width:2px,color:darkblue
    classDef bus fill:#FFD700,stroke:#333,stroke-width:2px,color:black
    classDef ext fill:#D3D3D3,stroke:#333,stroke-width:2px,color:black
    class NOT me
    class RS svc
    class DB db
    class MQ bus
    class SMTP,WA ext
```

**No tiene API pública**: es un servicio puramente *event-driven*. Sustituye a `src/notifications/*` (`NotificationProcessor`, `NotificationSender`, `ReminderScheduler`).

**Dos niveles de reintento, y conviene no confundirlos:**
1. **Entrega del mensaje** (broker → servicio): unos segundos y después la DLQ. Protege contra fallos **del propio servicio**.
2. **Envío al proveedor** (servicio → WhatsApp): la fila `notifications` con `next_attempt_at`, con backoff de minutos. Protege contra fallos **del proveedor externo** sin bloquear la cola.

### 5.7 📝 audit-service

```mermaid
flowchart LR
    MQ{{"🐰"}} -.->|"escucha: todo"| AUD["📝 audit-service"]
    GW["🌐 gateway"] -->|"GET /tenants/{t}/audit"| AUD
    AUD ==> DB[("💾 audit_db<br/>audit_log append-only<br/>processed_events")]

    classDef me fill:#D3D3D3,stroke:#333,stroke-width:3px,color:black
    classDef svc fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    classDef db fill:#E6E6FA,stroke:#333,stroke-width:2px,color:darkblue
    classDef bus fill:#FFD700,stroke:#333,stroke-width:2px,color:black
    class AUD me
    class GW svc
    class DB db
    class MQ bus
```

**Es el servicio ideal para el primer "hola mundo"** de un consumidor: una cola, un `@RabbitListener`, un `INSERT` idempotente y un `GET` paginado.

---

## 6. Flujos de extremo a extremo

### 6.1 Una petición atravesando el gateway

```mermaid
sequenceDiagram
    autonumber
    actor P as 🧑‍💼 Personal
    participant GW as 🌐 Gateway
    participant R as ⚡ Redis
    participant IAM as 🔐 iam JWKS
    participant BK as 📅 booking-service
    participant DB as 💾 booking_db

    P->>GW: GET /tenants/t1/bookings con Bearer JWT
    GW->>GW: Genera traceparent y X-Request-Id
    GW->>R: INCR tokens del usuario
    R-->>GW: quedan 57 de 60
    opt Claves JWKS no cacheadas o caducadas
        GW->>IAM: GET /.well-known/jwks.json
        IAM-->>GW: claves públicas RS256
    end
    GW->>GW: Verifica firma, exp e iss del JWT
    alt JWT inválido o caducado
        GW-->>P: 401 ProblemDetail
    else JWT válido
        GW->>BK: Reenvía con Authorization y traceparent
        BK->>BK: Verifica el JWT otra vez, defensa en profundidad
        BK->>DB: BEGIN y set_config app.tenant_id t1
        BK->>DB: Lee access_projection para el usuario y t1
        alt Sin permiso bookings.read
            BK-->>GW: 403 ProblemDetail
        else Con permiso
            BK->>DB: SELECT bookings con RLS
            BK-->>GW: 200 lista
        end
        GW-->>P: respuesta con X-Request-Id
    end
```

> 🧠 **¿Por qué se verifica el JWT dos veces?** El gateway filtra el tráfico basura pronto, pero un servicio **nunca debe confiar en la red interna** (*zero trust*). Si alguien llega a booking sin pasar por el gateway, tiene que encontrarse la misma puerta cerrada.

### 6.2 Inicio de sesión y refresco del token

```mermaid
sequenceDiagram
    autonumber
    actor U as 👤 Usuario
    participant GW as 🌐 Gateway
    participant IAM as 🔐 iam-service
    participant DB as 💾 iam_db

    U->>GW: POST /auth/sign-in con email y contraseña
    GW->>GW: Rate limit estricto de AUTH
    GW->>IAM: reenvía
    IAM->>DB: busca el usuario y verifica el hash
    IAM->>DB: crea una familia de refresh tokens
    IAM->>IAM: firma un access JWT RS256 de 15 min
    IAM-->>U: accessToken y refreshToken de 14 días

    Note over U,IAM: 15 minutos después
    U->>GW: POST /auth/refresh con refreshToken
    GW->>IAM: reenvía
    IAM->>DB: busca el hash del token en su familia
    alt Token vigente
        IAM->>DB: lo marca usado y emite uno nuevo en la misma familia
        IAM-->>U: tokens nuevos
    else Token ya usado, posible robo
        IAM->>DB: revoca la familia entera
        IAM-->>U: 401 y hay que volver a iniciar sesión
    end
```

### 6.3 Alta de un negocio: saga coreografiada

```mermaid
sequenceDiagram
    autonumber
    actor O as 👤 Dueño
    participant ORG as 🏢 org
    participant MQ as 🐰 RabbitMQ
    participant IAM as 🔐 iam
    participant CAT as 📚 catalog
    participant BK as 📅 booking
    participant NOT as 📨 notification

    O->>ORG: POST /tenants con nombre, slug y zona
    rect rgb(255, 250, 205)
    Note over ORG: Transacción local 1
    ORG->>ORG: INSERT tenant en provisioning, settings y outbox tenant.created
    end
    ORG-->>O: 202 Accepted con status provisioning
    ORG-)MQ: tenant.created con ownerUserId

    par Todos reciben el mismo evento
        MQ-)IAM: tenant.created
        rect rgb(255, 250, 205)
        Note over IAM: Transacción local 2
        IAM->>IAM: siembra roles, membresía owner y outbox
        end
        IAM-)MQ: tenant.access_provisioned
    and
        MQ-)CAT: tenant.created
        CAT->>CAT: guarda la proyección del negocio
    and
        MQ-)BK: tenant.created
        BK->>BK: guarda tenant_projection con slug y ajustes
    and
        MQ-)NOT: tenant.created
        NOT->>NOT: guarda tenant_projection
    end

    MQ-)ORG: tenant.access_provisioned
    rect rgb(255, 250, 205)
    Note over ORG: Transacción local 3
    ORG->>ORG: status active y outbox tenant.status_changed
    end
    ORG-)MQ: tenant.status_changed active

    O->>ORG: GET /tenants/id
    ORG-->>O: 200 status active
```

Máquina de estados de la saga en organization-service:

```mermaid
stateDiagram-v2
    [*] --> provisioning: POST /tenants
    provisioning --> active: tenant.access_provisioned
    provisioning --> failed: tenant.provisioning_failed
    provisioning --> failed: timeout de 2 min sin respuesta
    failed --> provisioning: reintento desde admin
    active --> suspended: admin suspende
    suspended --> active: admin reactiva
    active --> deleted: el dueño borra con confirmSlug
    suspended --> deleted: admin borra
    deleted --> [*]
```

> 🧠 **Compensación:** si iam no puede sembrar los roles, no se "borra" el negocio con un `DELETE`. Se marca `failed`, que es una **acción semántica visible**. Una compensación nunca finge que no pasó nada.

### 6.4 Configurar el catálogo y actualizar la proyección de reservas

```mermaid
sequenceDiagram
    autonumber
    actor M as 🧑‍💼 Gerente
    participant CAT as 📚 catalog
    participant MQ as 🐰 RabbitMQ
    participant BK as 📅 booking
    participant IAM as 🔐 iam

    M->>CAT: POST /tenants/t1/services Corte 30 min
    CAT->>CAT: INSERT service version 1 y outbox service.upserted
    CAT-->>M: 201
    CAT-)MQ: service.upserted v1

    M->>CAT: PUT /tenants/t1/resources/r1/services
    CAT->>CAT: actualiza resource_services, version 4 y outbox
    CAT-)MQ: resource.upserted v4 con serviceLinks

    M->>CAT: PUT /tenants/t1/resources/r1/working-hours
    CAT->>CAT: reemplaza las franjas y outbox
    CAT-)MQ: schedule.changed v5 con las franjas completas

    MQ-)BK: service.upserted v1
    BK->>BK: upsert service_projection si la versión es mayor
    MQ-)BK: resource.upserted v4
    BK->>BK: upsert resource_projection y sus enlaces
    MQ-)IAM: resource.upserted v4
    IAM->>IAM: actualiza resource_projection para la lista de personal
    MQ-)BK: schedule.changed v5
    BK->>BK: reemplaza schedule_projection de r1

    Note over BK: Desde aquí GET /public/slug/availability ya muestra los huecos del corte de 30 min
```

> 🧠 **Eventos "gordos" o "flacos":** `schedule.changed` lleva **todas** las franjas del recurso, no solo "cambió algo". Así el consumidor **reemplaza** en lugar de calcular diferencias, y procesar un evento duplicado o tardío no produce estados intermedios raros.

### 6.5 Invitar a una persona y que obtenga permisos

```mermaid
sequenceDiagram
    autonumber
    actor A as 🧑‍💼 Admin del negocio
    actor S as 🧑‍🔧 Nuevo empleado
    participant IAM as 🔐 iam
    participant MQ as 🐰 RabbitMQ
    participant BK as 📅 booking
    participant CAT as 📚 catalog

    A->>IAM: POST /tenants/t1/staff con email y roleId
    IAM->>IAM: membership invited y outbox
    IAM-)MQ: membership.invited
    S->>IAM: POST /me/memberships/m1/accept
    IAM->>IAM: membership active y outbox
    IAM-)MQ: membership.activated con permisos del rol
    MQ-)BK: membership.activated
    BK->>BK: upsert access_projection de m1
    MQ-)CAT: membership.activated
    CAT->>CAT: anota que m1 puede tener agenda

    Note over S,BK: Unos 200 ms después el empleado ya ve el calendario

    A->>IAM: PATCH /tenants/t1/roles/r2 quita bookings.read.any
    IAM-)MQ: role.permissions_changed con la lista nueva
    MQ-)BK: role.permissions_changed
    BK->>BK: recalcula access_projection de las membresías con r2
```

### 6.6 Reserva pública completa: retener, confirmar y notificar

```mermaid
sequenceDiagram
    autonumber
    actor C as 👤 Cliente
    participant GW as 🌐 Gateway
    participant BK as 📅 booking
    participant DB as 💾 booking_db
    participant MQ as 🐰 RabbitMQ
    participant NOT as 📨 notification
    participant WA as 💬 WhatsApp
    participant AUD as 📝 audit

    C->>GW: GET /public/peluqueria-ana/availability
    GW->>BK: reenvía sin JWT, ruta pública
    BK->>DB: proyecciones y reservas vivas
    BK-->>C: 200 huecos libres

    C->>GW: POST /public/peluqueria-ana/bookings con Idempotency-Key
    GW->>BK: reenvía
    BK->>DB: BEGIN y set_config del negocio
    BK->>DB: valida con las proyecciones: servicio activo, recurso y horario
    BK->>DB: upsert del cliente con FOR UPDATE
    BK->>DB: INSERT booking hold con hold_expires_at
    alt Otra persona cogió el hueco
        DB-->>BK: 23P01 exclusion_violation
        BK-->>C: 409 SLOT_TAKEN
    else Libre
        BK->>DB: COMMIT
        BK-->>C: 201 con booking y manageToken
    end

    C->>BK: POST .../bookings/b1/confirm con manageToken
    BK->>DB: hold pasa a confirmed, booking_event y outbox booking.confirmed
    BK-->>C: 200 confirmed

    BK-)MQ: booking.confirmed con cliente, servicio, inicio y fin
    par
        MQ-)NOT: booking.confirmed
        NOT->>NOT: dedupe y crea notificación pendiente
        NOT->>WA: plantilla de confirmación
        WA-->>NOT: 200 message id
        NOT->>NOT: programa recordatorios a 24 h y 2 h
        NOT-)MQ: notification.sent
    and
        MQ-)AUD: booking.confirmed
        AUD->>AUD: INSERT audit_log
    end
```

### 6.7 Reprogramar una reserva

```mermaid
sequenceDiagram
    autonumber
    actor C as 👤 Cliente
    participant BK as 📅 booking
    participant MQ as 🐰 RabbitMQ
    participant NOT as 📨 notification

    C->>BK: POST .../bookings/b1/reschedule nuevo inicio
    BK->>BK: una transacción: b1 rescheduled, crea b2 confirmed con rescheduled_from b1
    BK->>BK: outbox booking.rescheduled con previousBookingId b1
    BK-->>C: 200 con b2
    BK-)MQ: booking.rescheduled
    MQ-)NOT: booking.rescheduled
    NOT->>NOT: cancela los recordatorios de b1
    NOT->>NOT: programa los recordatorios de b2
    NOT->>NOT: envía el aviso de nueva hora con el ICS adjunto
```

### 6.8 El personal cancela una reserva

```mermaid
sequenceDiagram
    autonumber
    actor P as 🧑‍💼 Personal
    participant BK as 📅 booking
    participant MQ as 🐰 RabbitMQ
    participant NOT as 📨 notification
    participant AUD as 📝 audit

    P->>BK: POST /tenants/t1/bookings/b1/cancel con motivo
    BK->>BK: comprueba en access_projection canManageBooking del recurso
    BK->>BK: calcula lateCancellation con cancelFreeUntilHours
    BK->>BK: b1 cancelled, booking_event y outbox booking.cancelled
    BK-->>P: 200
    BK-)MQ: booking.cancelled con actor y motivo
    MQ-)NOT: booking.cancelled
    NOT->>NOT: cancela recordatorios y avisa al cliente
    MQ-)AUD: booking.cancelled
    AUD->>AUD: registra quién, cuándo y por qué
```

### 6.9 Retenciones que caducan (proceso programado)

```mermaid
sequenceDiagram
    autonumber
    participant SW as ⏰ HoldSweeper en booking
    participant L as 🔒 ShedLock
    participant DB as 💾 booking_db
    participant MQ as 🐰 RabbitMQ
    participant AUD as 📝 audit

    loop cada 60 s en cada instancia
        SW->>L: intenta tomar el lock holdSweeper
        alt Otra instancia lo tiene
            L-->>SW: no, se salta esta vuelta
        else Lock obtenido
            SW->>DB: modo system: UPDATE bookings SET expired WHERE hold y hold_expires_at menor que now
            SW->>DB: outbox booking.expired por cada una
            SW->>L: libera
        end
    end
    SW-)MQ: booking.expired
    MQ-)AUD: booking.expired
```

> 🧠 **¿Por qué el HoldSweeper está en booking y no en notification, como hoy?** Expirar una retención **cambia el estado de una reserva**, así que pertenece al dueño de las reservas. En el monolito estaba en `notifications/` solo porque era "lo que corre en segundo plano". Esto es un buen ejemplo de **organizar por dominio, no por tecnología**.

### 6.10 Recordatorios diferidos

```mermaid
sequenceDiagram
    autonumber
    participant P as ⏰ ReminderPoller
    participant DB as 💾 notification_db
    participant WA as 💬 WhatsApp
    participant SMTP as 📧 SMTP

    loop cada 30 s con ShedLock
        P->>DB: SELECT scheduled_reminders con due_at vencido FOR UPDATE SKIP LOCKED LIMIT 50
        loop cada recordatorio
            alt canal WhatsApp
                P->>WA: plantilla de recordatorio
            else canal email
                P->>SMTP: correo de recordatorio
            end
            P->>DB: marca sent, o programa el siguiente intento con backoff
        end
    end
```

Si el negocio cambia `cancelFreeUntilHours`, notification recibe `tenant.settings_updated` y **recalcula** los recordatorios pendientes de ese negocio (equivale a `ReminderScheduler.cancelFreeUntilHours` del monolito).

### 6.11 Un admin suspende una sede: efecto en cascada

```mermaid
sequenceDiagram
    autonumber
    actor A as 🛡️ Admin plataforma
    participant ORG as 🏢 org
    participant MQ as 🐰 RabbitMQ
    participant BK as 📅 booking
    participant IAM as 🔐 iam
    participant CAT as 📚 catalog

    A->>ORG: POST /admin/tenants/t1/locations/l1/suspend
    ORG->>ORG: suspended_at = now y outbox location.suspended
    ORG-->>A: 200
    ORG-)MQ: location.suspended l1
    par
        MQ-)BK: location.suspended
        BK->>BK: la disponibilidad deja de ofrecer recursos de l1
        BK->>BK: access_projection: quien tiene agenda en l1 queda sin acceso
    and
        MQ-)IAM: location.suspended
        IAM->>IAM: la lista de personal lo marca como suspendido
    and
        MQ-)CAT: location.suspended
        CAT->>CAT: impide crear recursos nuevos en l1
    end
```

Esta regla existe hoy en `tenant.policy.ts`: "una persona cuya agenda está en una sede suspendida no atiende". En microservicios **cada servicio aplica su parte** a partir del mismo evento.

### 6.12 API Composition: detalle de un negocio para el admin

```mermaid
sequenceDiagram
    autonumber
    actor A as 🛡️ Admin
    participant ORG as 🏢 org
    participant CB as 🔌 Circuit breaker
    participant IAM as 🔐 iam

    A->>ORG: GET /admin/tenants/t1
    ORG->>ORG: lee el negocio y sus sedes de su propia BD
    ORG->>CB: pide el resumen de miembros
    alt Circuito cerrado
        CB->>IAM: GET /internal/tenants/t1/members/summary con timeout de 2 s
        IAM-->>CB: 200 con 12 miembros y 1 suspendido
        CB-->>ORG: datos
        ORG-->>A: 200 con negocio, sedes y miembros
    else Circuito abierto o timeout
        CB-->>ORG: fallback
        ORG-->>A: 200 con negocio y sedes, y members null con aviso
    end
```

### 6.13 Reconstruir una proyección

```mermaid
sequenceDiagram
    autonumber
    participant J as ⏰ ReconcileJob en booking
    participant DB as 💾 booking_db
    participant CAT as 📚 catalog

    J->>CAT: GET /internal/tenants/t1/snapshot/hash
    CAT-->>J: hash y versión máxima
    J->>DB: calcula el hash de su proyección
    alt Hashes iguales
        J->>J: nada que hacer
    else Distintos
        J->>CAT: GET /internal/tenants/t1/snapshot paginado
        CAT-->>J: servicios, recursos y horarios con su versión
        J->>DB: upsert respetando source_version
        J->>DB: borra lo que ya no existe en el origen
    end
```

Este flujo también sirve para el **arranque en frío**: cuando booking-service se despliega por primera vez (fase F6), su proyección está vacía y se llena así antes de recibir tráfico.

---

## 7. Escenarios de fallo

> En un sistema distribuido **todo falla**: la red, el broker, un proveedor o tu propio servicio a mitad de una operación. Diseñar microservicios es, sobre todo, diseñar para estos casos.

### 7.1 Mensaje duplicado

```mermaid
sequenceDiagram
    autonumber
    participant R as 🔁 Relay booking
    participant MQ as 🐰 RabbitMQ
    participant NOT as 📨 notification
    participant DB as 💾 notification_db

    R->>MQ: publish booking.confirmed e1
    MQ-->>R: confirm
    Note over R: El proceso muere antes de marcar published
    R->>MQ: al reiniciar publica otra vez e1
    MQ-)NOT: e1, primera entrega
    NOT->>DB: INSERT processed_events e1 OK
    NOT->>NOT: envía WhatsApp
    MQ-)NOT: e1, segunda entrega
    NOT->>DB: INSERT processed_events e1 en conflicto
    NOT->>NOT: ya procesado, ACK sin efecto
```

### 7.2 Eventos desordenados

Dos instancias de catalog publican casi a la vez. Llega primero la v6 y después la v5:

```mermaid
flowchart TD
    A["📥 service.upserted v6<br/>precio 25 €"] --> B["proyección: versión 6, 25 €"]
    B --> C["📥 service.upserted v5<br/>precio 20 € · tardío"]
    C --> D{"¿5 mayor que 6?"}
    D -->|"No"| E["🗑️ Se descarta<br/>la proyección sigue en 25 €"]
    D -->|"Sí"| F["Se aplicaría"]

    classDef ev fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    classDef dec fill:#FFD700,stroke:#333,stroke-width:2px,color:black
    classDef ok fill:#90EE90,stroke:#333,stroke-width:2px,color:darkgreen
    classDef no fill:#D3D3D3,stroke:#333,stroke-width:2px,color:black
    class A,C,B ev
    class D dec
    class E ok
    class F no
```

Sin `source_version`, la proyección acabaría en **20 €**, un precio que ya no existe. Este es el error más común al empezar con eventos.

### 7.3 Mensaje venenoso hasta la DLQ

```mermaid
flowchart LR
    M["📥 Mensaje con<br/>payload corrupto"] --> L["@RabbitListener"]
    L -->|"excepción"| R1["Reintento 1 · 1 s"]
    R1 -->|"excepción"| R2["Reintento 2 · 2 s"]
    R2 -->|"excepción"| R3["Reintento 3 · 4 s"]
    R3 -->|"rechazo sin reencolar"| DLX{{"agenda.dlx"}}
    DLX --> DLQ["booking.projections.dlq"]
    DLQ --> AL["🚨 Alerta: hay mensajes en la DLQ"]
    AL --> H["🧑‍💻 Una persona investiga,<br/>corrige y reinyecta"]

    classDef ok fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    classDef warn fill:#FFD700,stroke:#333,stroke-width:2px,color:black
    classDef bad fill:#FFB6C1,stroke:#DC143C,stroke-width:2px,color:black
    class M,L ok
    class R1,R2,R3 warn
    class DLX,DLQ,AL bad
    class H ok
```

Sin DLQ, un único mensaje roto se reintentaría para siempre y **bloquearía toda la cola** (*head-of-line blocking*).

### 7.4 WhatsApp caído: circuit breaker

```mermaid
stateDiagram-v2
    [*] --> CLOSED
    CLOSED --> OPEN: 50 % de fallos en las últimas 20 llamadas
    OPEN --> HALF_OPEN: pasan 30 s
    HALF_OPEN --> CLOSED: 3 llamadas de prueba con éxito
    HALF_OPEN --> OPEN: falla alguna llamada de prueba
    note right of OPEN
        Las llamadas fallan al instante sin tocar WhatsApp.
        La notificación queda pendiente con next_attempt_at
        y el correo sigue saliendo gracias al bulkhead.
    end note
```

### 7.5 El broker cae

```mermaid
sequenceDiagram
    autonumber
    actor C as 👤 Cliente
    participant BK as 📅 booking
    participant DB as 💾 booking_db
    participant R as 🔁 Relay
    participant MQ as 🐰 RabbitMQ caído

    C->>BK: confirma la reserva
    BK->>DB: COMMIT de la reserva y su fila de outbox
    BK-->>C: 200 confirmed, el usuario no nota nada
    loop mientras RabbitMQ está caído
        R->>MQ: publish
        MQ--xR: conexión rechazada
        R->>DB: deja la fila en pending y suma un intento
    end
    Note over MQ: RabbitMQ vuelve
    R->>MQ: publica todo lo pendiente en orden de created_at
    MQ-->>R: confirms
    R->>DB: marca published
```

**Esto es exactamente para lo que existe el outbox:** la caída del broker **no afecta a la escritura**, solo retrasa a los consumidores.

### 7.6 Resumen: qué pasa si cae cada pieza

| Cae… | Reservar | Ver disponibilidad | Login | Editar catálogo | Notificaciones | Panel de admin |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| iam | ✅ (si el token sigue vigente) | ✅ | ❌ | ✅ | ✅ | ✅ |
| organization | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| catalog | ✅ | ✅ | ✅ | ❌ | ✅ | ✅ |
| booking | ❌ | ❌ | ✅ | ✅ | ✅ (las pendientes) | ✅ |
| notification | ✅ | ✅ | ✅ | ✅ | ⏳ se retrasan | ✅ |
| audit | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ (sin auditoría) |
| RabbitMQ | ✅ | ✅ | ✅ | ✅ | ⏳ se retrasan | ✅ |
| gateway | ❌ | ❌ | ❌ | ❌ | ✅ | ❌ |

> 🧠 Compara esta tabla con el monolito, donde **cualquier** caída lo tumba todo. Este es el beneficio real que estás pagando con la complejidad: el **aislamiento de fallos**.

---

## 8. Implementación en Java

Esbozos listos para adaptar. Están pensados para **leerse y entenderse**, no para copiarse sin más.

### 8.1 Estructura del monorepo (Gradle)

```text
agenda-platform/
├── settings.gradle.kts
├── libs/
│   ├── agenda-events/        # EventEnvelope, OutboxWriter, OutboxRelay, IdempotentConsumer
│   ├── agenda-tenancy/       # TenantScope y RLS con set_config
│   └── agenda-security/      # Resource server, TenantPolicy sobre access_projection
├── services/
│   ├── api-gateway/
│   ├── iam-service/
│   ├── organization-service/
│   ├── catalog-service/
│   ├── booking-service/
│   ├── notification-service/
│   └── audit-service/
├── contracts/                # JSON Schema de cada evento y OpenAPI de cada servicio
└── infra/docker-compose.yml
```

Dentro de cada servicio, una **arquitectura hexagonal** sencilla:

```mermaid
flowchart LR
    subgraph IN["Adaptadores de entrada"]
        REST["@RestController"]
        LIS["@RabbitListener"]
        SCH["@Scheduled"]
    end
    subgraph CORE["Dominio · sin Spring"]
        UC["Casos de uso<br/>ConfirmBooking"]
        AGG["Agregados<br/>Booking · BookingState"]
        PORT["Puertos<br/>BookingRepository · EventPublisher"]
    end
    subgraph OUT["Adaptadores de salida"]
        JPA["JPA Repository"]
        OBX["OutboxWriter"]
        HTTP["RestClient a otros servicios"]
    end
    REST --> UC
    LIS --> UC
    SCH --> UC
    UC --> AGG
    UC --> PORT
    PORT -.-> JPA
    PORT -.-> OBX
    PORT -.-> HTTP

    classDef in fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    classDef core fill:#90EE90,stroke:#333,stroke-width:2px,color:darkgreen
    classDef out fill:#E6E6FA,stroke:#333,stroke-width:2px,color:darkblue
    class REST,LIS,SCH in
    class UC,AGG,PORT core
    class JPA,OBX,HTTP out
```

### 8.2 El sobre del evento

```java
// libs/agenda-events
public record EventEnvelope<T>(
        UUID eventId,
        String type,            // "booking.confirmed"
        int version,            // versión del esquema del payload
        UUID tenantId,
        UUID aggregateId,
        long aggregateVersion,  // para descartar eventos desordenados
        Instant occurredAt,
        String traceparent,     // para unir la traza entre servicios
        T payload) {}

public record BookingConfirmedV1(
        UUID bookingId, UUID resourceId, UUID serviceId,
        String serviceName, CustomerContact customer,
        OffsetDateTime startsAt, OffsetDateTime endsAt) {}
```

### 8.3 Escribir en el outbox dentro de la transacción de negocio

```java
@Service
@RequiredArgsConstructor
public class ConfirmBookingUseCase {
    private final BookingRepository bookings;
    private final OutboxWriter outbox;

    @Transactional   // UNA transacción: reserva + evento
    @TenantScoped    // aplica set_config('app.tenant_id', ..., true) (§8.7)
    public BookingView confirm(UUID tenantId, UUID bookingId, String manageToken) {
        Booking booking = bookings.findForClient(tenantId, bookingId, manageToken);
        booking.confirm(Instant.now());                 // regla de dominio pura
        outbox.record(EventEnvelopes.of("booking.confirmed", booking, BookingConfirmedV1.from(booking)));
        return BookingView.from(booking);
    }
}
```

### 8.4 El relay del outbox

```java
@Component
@RequiredArgsConstructor
class OutboxRelay {
    private final JdbcClient jdbc;
    private final RabbitTemplate rabbit;

    @Scheduled(fixedDelay = 1000)
    @SchedulerLock(name = "outboxRelay", lockAtMostFor = "PT30S")  // ShedLock: una instancia a la vez
    @Transactional
    public void relay() {
        List<OutboxRow> rows = jdbc.sql("""
                SELECT id, type, payload, traceparent FROM outbox
                 WHERE status = 'pending' ORDER BY created_at
                 LIMIT 100 FOR UPDATE SKIP LOCKED""")
            .query(OutboxRow.class).list();

        for (OutboxRow row : rows) {
            CorrelationData cd = new CorrelationData(row.id().toString());
            rabbit.convertAndSend("agenda.events", row.type(), row.payload(), msg -> {
                msg.getMessageProperties().setMessageId(row.id().toString());
                msg.getMessageProperties().setHeader("traceparent", row.traceparent());
                return msg;
            }, cd);
            // Espera la confirmación del broker antes de marcar la fila
            if (!cd.getFuture().get(5, TimeUnit.SECONDS).ack()) {
                throw new IllegalStateException("Nack del broker para " + row.id());
            }
            jdbc.sql("UPDATE outbox SET status='published', published_at=now() WHERE id = ?")
                .param(row.id()).update();
        }
    }
}
```

`application.yml`:

```yaml
spring:
  rabbitmq:
    publisher-confirm-type: correlated
    publisher-returns: true
    template:
      mandatory: true
      observation-enabled: true
    listener:
      simple:
        observation-enabled: true
```

### 8.5 Topología declarada en código

```java
@Configuration
class RabbitTopology {
    static final String EVENTS = "agenda.events";
    static final String DLX = "agenda.dlx";

    @Bean TopicExchange events() { return new TopicExchange(EVENTS, true, false); }
    @Bean DirectExchange dlx()   { return new DirectExchange(DLX, true, false); }

    @Bean Queue bookingProjections() {
        return QueueBuilder.durable("booking.projections")
                .quorum()
                .deadLetterExchange(DLX)
                .deadLetterRoutingKey("booking.projections.dlq")
                .build();
    }
    @Bean Queue bookingProjectionsDlq() { return QueueBuilder.durable("booking.projections.dlq").build(); }
    @Bean Binding dlqBinding() {
        return BindingBuilder.bind(bookingProjectionsDlq()).to(dlx()).with("booking.projections.dlq");
    }

    @Bean Declarables bookingBindings(TopicExchange events, Queue bookingProjections) {
        return new Declarables(Stream.of("tenant.#", "location.#", "service.#", "resource.#",
                        "schedule.#", "membership.#", "role.#", "user.#")
                .map(key -> BindingBuilder.bind(bookingProjections).to(events).with(key))
                .toList());
    }
}
```

### 8.6 Consumidor idempotente que actualiza una proyección

```java
@Component
@RequiredArgsConstructor
class CatalogProjectionListener {
    private final JdbcClient jdbc;
    private final ObjectMapper json;

    @RabbitListener(queues = "booking.projections")
    @Transactional
    public void on(Message message, @Header(AmqpHeaders.RECEIVED_ROUTING_KEY) String type) throws IOException {
        EventEnvelope<JsonNode> event = json.readValue(message.getBody(), new TypeReference<>() {});

        int fresh = jdbc.sql("INSERT INTO processed_events(event_id) VALUES (?) ON CONFLICT DO NOTHING")
                .param(event.eventId()).update();
        if (fresh == 0) return;                       // duplicado: ACK sin efecto (§7.1)

        switch (type) {
            case "service.upserted" -> upsertService(event);
            case "schedule.changed" -> replaceSchedule(event);
            // ...
            default -> { /* eventos que este servicio no necesita */ }
        }
    }

    private void upsertService(EventEnvelope<JsonNode> e) {
        JsonNode p = e.payload();
        jdbc.sql("""
            INSERT INTO service_projection
                   (service_id, tenant_id, duration_minutes, price_cents, requires_payment, active, source_version)
            VALUES (:id, :tenant, :dur, :price, :pay, :active, :ver)
            ON CONFLICT (service_id) DO UPDATE SET
                   duration_minutes = EXCLUDED.duration_minutes,
                   price_cents      = EXCLUDED.price_cents,
                   requires_payment = EXCLUDED.requires_payment,
                   active           = EXCLUDED.active,
                   source_version   = EXCLUDED.source_version
             WHERE service_projection.source_version < EXCLUDED.source_version   -- §7.2
            """)
            .param("id", UUID.fromString(p.get("serviceId").asText()))
            .param("tenant", e.tenantId())
            .param("dur", p.get("durationMinutes").asInt())
            .param("price", p.get("priceCents").asInt())
            .param("pay", p.get("requiresPayment").asBoolean())
            .param("active", p.get("active").asBoolean())
            .param("ver", e.aggregateVersion())
            .update();
    }
}
```

Reintentos del consumidor y paso a la DLQ:

```java
@Bean
SimpleRabbitListenerContainerFactory rabbitListenerContainerFactory(
        ConnectionFactory cf, SimpleRabbitListenerContainerFactoryConfigurer configurer) {
    var factory = new SimpleRabbitListenerContainerFactory();
    configurer.configure(factory, cf);
    factory.setPrefetchCount(20);
    factory.setAdviceChain(RetryInterceptorBuilder.stateless()
            .maxAttempts(3)
            .backOffOptions(1_000, 2.0, 4_000)
            .recoverer(new RejectAndDontRequeueRecoverer())   // tras el último intento va a la DLX
            .build());
    return factory;
}
```

### 8.7 RLS multi-inquilino en Java (equivale a `DatabaseContext`)

```java
@Target(ElementType.METHOD) @Retention(RetentionPolicy.RUNTIME)
public @interface TenantScoped {}

@Aspect
@Order(Ordered.LOWEST_PRECEDENCE)        // se ejecuta DENTRO de la transacción ya abierta
@RequiredArgsConstructor
class TenantScopeAspect {
    private final JdbcClient jdbc;       // se une a la transacción JPA activa

    @Before("@annotation(TenantScoped) && args(tenantId,..)")
    void apply(UUID tenantId) {
        UUID userId = CurrentUser.idOrNull();
        // `true` = local a la transacción: la conexión vuelve limpia al pool
        jdbc.sql("SELECT set_config('app.tenant_id', ?, true), set_config('app.user_id', ?, true)")
            .params(tenantId.toString(), userId == null ? "" : userId.toString())
            .query().singleRow();
    }
}
```

> ⚠️ Fija el orden de los aspectos con `@EnableTransactionManagement(order = 0)`, para que la transacción se abra **antes** que este aspecto. Si no, `set_config(..., true)` se aplica en una transacción que termina de inmediato y la RLS no ve nada. **Escribe un test con Testcontainers que lo demuestre.**

### 8.8 Llamada síncrona con cliente declarativo y resiliencia

```java
@HttpExchange("/internal/tenants/{tenantId}")
public interface IamInternalClient {
    @GetExchange("/members/summary")
    MembersSummary membersSummary(@PathVariable UUID tenantId);
}

@Configuration
class IamClientConfig {
    @Bean
    IamInternalClient iamClient(RestClient.Builder builder, OAuth2AuthorizedClientManager clients) {
        RestClient rest = builder
                .baseUrl("http://iam-service:8081")
                .requestInterceptor(new OAuth2ClientHttpRequestInterceptor(clients)) // token de servicio
                .build();
        return HttpServiceProxyFactory.builderFor(RestClientAdapter.create(rest))
                .build().createClient(IamInternalClient.class);
    }
}

@Service
@RequiredArgsConstructor
class TenantAdminQuery {
    private final IamInternalClient iam;

    @CircuitBreaker(name = "iam", fallbackMethod = "withoutMembers")
    @Retry(name = "iam")
    public MembersSummary members(UUID tenantId) { return iam.membersSummary(tenantId); }

    MembersSummary withoutMembers(UUID tenantId, Throwable cause) {
        return MembersSummary.unavailable();          // degradación explícita (§6.12)
    }
}
```

```yaml
resilience4j:
  circuitbreaker:
    instances:
      iam: { slidingWindowSize: 20, failureRateThreshold: 50, waitDurationInOpenState: 30s,
             permittedNumberOfCallsInHalfOpenState: 3 }
  retry:
    instances:
      iam: { maxAttempts: 2, waitDuration: 200ms }
  timelimiter:
    instances:
      iam: { timeoutDuration: 2s }
```

### 8.9 Gateway: rutas, JWT y rate limit

```yaml
spring:
  security:
    oauth2:
      resourceserver:
        jwt:
          jwk-set-uri: http://iam-service:8081/.well-known/jwks.json
  cloud:
    gateway:
      server:
        webflux:
          default-filters:
            - name: RequestRateLimiter
              args:
                redis-rate-limiter.replenishRate: 1
                redis-rate-limiter.burstCapacity: 60
                key-resolver: "#{@clientIpKeyResolver}"
          routes:
            - id: iam
              uri: http://iam-service:8081
              predicates: [ "Path=/auth/**,/me/**,/tenants/*/staff/**,/tenants/*/roles/**,/admin/users/**" ]
            - id: catalog
              uri: http://catalog-service:8083
              predicates: [ "Path=/tenants/*/services/**,/tenants/*/resources/**,/tenants/*/schedule-exceptions/**" ]
            - id: booking
              uri: http://booking-service:8084
              predicates: [ "Path=/public/**,/tenants/*/bookings/**,/tenants/*/customers/**,/tenants/*/calendar,/tenants/*/metrics" ]
              filters:
                - name: CircuitBreaker
                  args: { name: booking, fallbackUri: "forward:/fallback/unavailable" }
            - id: organization
              uri: http://organization-service:8082
              predicates: [ "Path=/tenants/**,/admin/tenants/**" ]   # va después: es la más genérica
            - id: legacy-monolith                                   # Strangler Fig
              uri: http://agenda-nest:3000
              predicates: [ "Path=/**" ]
              order: 10000
```

> 🧠 **El orden de las rutas importa:** `/tenants/**` capturaría `/tenants/t1/bookings` si estuviera antes. Las rutas específicas van primero y la del monolito, al final de todo.

---

## 9. Configuración centralizada: Spring Cloud Config Server

### 9.1 El problema

Hoy toda la configuración vive en un único `.env` y se valida en `src/config/env.schema.ts`. Con 7 servicios, cada uno con su `application.yml` por entorno, aparecen tres problemas:

1. **Duplicación:** la URL de RabbitMQ, el `jwk-set-uri` o los umbrales de Resilience4j se repiten en 7 sitios.
2. **Deriva:** alguien cambia el timeout en un servicio y olvida los otros seis.
3. **Redespliegues:** cambiar `holdMinutes` por defecto o un umbral obliga a reconstruir y desplegar.

**Spring Cloud Config Server** sirve la configuración de **todos** los servicios desde **un repositorio Git versionado**, con perfiles por entorno, secretos cifrados y recarga en caliente.

### 9.2 Arquitectura

```mermaid
flowchart LR
    DEV["🧑‍💻 Desarrollador"] -->|"git push"| GIT[("📁 agenda-config<br/>repo Git")]
    GIT -->|"webhook POST /monitor"| CS["⚙️ config-server :8888"]
    CS -->|"lee y cachea"| GIT

    IAM["🔐 iam"] -->|"1 · arranque: GET /iam-service/docker"| CS
    ORG["🏢 org"] -->|"1 · arranque"| CS
    CAT["📚 catalog"] -->|"1 · arranque"| CS
    BK["📅 booking"] -->|"1 · arranque"| CS
    NOT["📨 notification"] -->|"1 · arranque"| CS
    AUD["📝 audit"] -->|"1 · arranque"| CS
    GW["🌐 gateway"] -->|"1 · arranque"| CS

    CS -.->|"2 · RefreshRemoteApplicationEvent"| BUS{{"🐰 springCloudBus<br/>exchange en RabbitMQ"}}
    BUS -.->|"3 · recarga beans @RefreshScope"| IAM
    BUS -.-> ORG
    BUS -.-> CAT
    BUS -.-> BK
    BUS -.-> NOT
    BUS -.-> AUD
    BUS -.-> GW

    classDef cfg fill:#FFA07A,stroke:#333,stroke-width:3px,color:black
    classDef svc fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    classDef bus fill:#FFD700,stroke:#333,stroke-width:2px,color:black
    classDef db fill:#E6E6FA,stroke:#333,stroke-width:2px,color:darkblue
    class CS cfg
    class IAM,ORG,CAT,BK,NOT,AUD,GW,DEV svc
    class BUS bus
    class GIT db
```

### 9.3 Estructura del repositorio de configuración

Spring resuelve los ficheros de **lo general a lo específico**. Si una propiedad aparece en varios, gana el más específico.

```text
agenda-config/
├── application.yml                 # TODOS los servicios: RabbitMQ, JWKS, tracing, logging, actuator
├── application-docker.yml          # TODOS en el perfil docker: hosts internos
├── application-prod.yml            # TODOS en prod: muestreo 10 %, logs en JSON
├── booking-service.yml             # Solo booking: hold por defecto, prefetch, colas
├── booking-service-prod.yml        # Solo booking en prod: pool de BD mayor
├── notification-service.yml        # Resilience4j de WhatsApp y SMTP, plantillas
├── iam-service.yml                 # TTL de tokens, kid de la clave activa
├── api-gateway.yml                 # Rutas y rate limits
└── ...
```

```mermaid
flowchart TB
    A["application.yml<br/>común a todos"] --> B["application-docker.yml<br/>común al perfil"]
    B --> C["booking-service.yml<br/>propio del servicio"]
    C --> D["booking-service-docker.yml<br/>servicio y perfil"]
    D --> E["Variables de entorno<br/>y argumentos de arranque"]
    E --> R["✅ Configuración efectiva<br/>de booking en docker"]

    classDef lo fill:#E6E6FA,stroke:#333,stroke-width:2px,color:darkblue
    classDef hi fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    classDef top fill:#90EE90,stroke:#333,stroke-width:2px,color:darkgreen
    class A,B lo
    class C,D,E hi
    class R top
```

> 🧠 Las **variables de entorno ganan** al Config Server. Es una vía de escape útil en una emergencia, pero si la usas de forma habitual, vuelves a tener configuración dispersa.

### 9.4 Arranque de un servicio y recarga en caliente

```mermaid
sequenceDiagram
    autonumber
    participant BK as 📅 booking-service
    participant CS as ⚙️ config-server
    participant GIT as 📁 agenda-config
    participant BUS as 🐰 Spring Cloud Bus
    actor D as 🧑‍💻 Desarrollador

    Note over BK: Arranque
    BK->>CS: GET /booking-service/docker
    alt Config Server no responde
        CS--xBK: conexión rechazada
        BK->>BK: fail-fast: reintenta 6 veces con backoff y si no, no arranca
    else Responde
        CS->>GIT: git pull si la caché caducó
        CS-->>BK: propertySources ordenadas
        BK->>BK: descifra los valores cipher y arranca
    end

    Note over D,BUS: Días después: cambiar el umbral del circuit breaker de WhatsApp
    D->>GIT: commit y push de notification-service.yml
    GIT->>CS: webhook POST /monitor
    CS-)BUS: RefreshRemoteApplicationEvent destino notification-service
    BUS-)BK: lo ignora, no es su destino
    Note over BUS: notification-service recibe el evento
    BUS-)BUS: notification recarga la config y reconstruye sus beans @RefreshScope
```

**Qué se recarga en caliente y qué no:**

| Se puede recargar | Requiere reinicio |
|---|---|
| Valores en beans `@RefreshScope` o `@ConfigurationProperties` | URL de la base de datos y tamaño del pool |
| Umbrales de Resilience4j, flags de funcionalidad | Puerto del servidor |
| Nivel de log (`logging.level.*`) | Declaración de colas y exchanges de RabbitMQ |
| Rate limits del gateway, `holdMinutes` por defecto | Claves de firma JWT (se rotan con un `kid` nuevo, §6.2) |

### 9.5 Secretos

| Opción | Cómo | Cuándo |
|---|---|---|
| **Cifrado simétrico del Config Server** | `encrypt.key` en el Config Server y valores `'{cipher}AQB3…'` en Git, que se descifran al servirlos | Aprendizaje y entorno local |
| **HashiCorp Vault** (backend del Config Server) | `spring.cloud.config.server.vault` y secretos fuera de Git | Producción |
| Secretos del orquestador | Kubernetes Secrets o Docker secrets como variables de entorno | Si no hay Vault |

> ⚠️ **Nunca** subas a Git un secreto en claro, ni siquiera "temporalmente": el historial de Git lo conserva para siempre. El `.env` actual del monolito (`.env` está en la raíz del repo) es un buen ejemplo de lo que hay que sacar de ahí.

### 9.6 Código

**El Config Server** es un servicio de 5 líneas:

```java
@SpringBootApplication
@EnableConfigServer
public class ConfigServerApplication {
    public static void main(String[] args) { SpringApplication.run(ConfigServerApplication.class, args); }
}
```

```yaml
# config-server/src/main/resources/application.yml
server.port: 8888
spring:
  application.name: config-server
  profiles.active: ${CONFIG_BACKEND:git}        # "native" en local para leer una carpeta
  cloud:
    config:
      server:
        git:
          uri: ${CONFIG_REPO_URI:https://github.com/tu-org/agenda-config}
          default-label: main
          clone-on-start: true
          refresh-rate: 30
        native:
          search-locations: file:./agenda-config
    bus.enabled: true
  rabbitmq: { host: rabbitmq }
encrypt:
  key: ${CONFIG_ENCRYPT_KEY}                    # viene del entorno, nunca de Git
management.endpoints.web.exposure.include: health,busrefresh,monitor
```

**Cada servicio cliente** solo necesita saber su nombre y dónde está el Config Server:

```yaml
# booking-service/src/main/resources/application.yml (lo único que queda en el servicio)
spring:
  application.name: booking-service             # decide qué fichero se pide
  profiles.active: ${SPRING_PROFILES_ACTIVE:local}
  config:
    import: "configserver:${CONFIG_SERVER_URL:http://localhost:8888}"
  cloud:
    config:
      fail-fast: true
      retry: { initial-interval: 1000, multiplier: 1.5, max-attempts: 6 }
```

Dependencias: `spring-cloud-starter-config`, `spring-cloud-starter-bus-amqp` y `spring-retry` en los clientes; `spring-cloud-config-server`, `spring-cloud-config-monitor` y `spring-cloud-starter-bus-amqp` en el servidor.

**Propiedades tipadas y recargables** (equivale a `env.schema.ts` con Zod):

```java
@RefreshScope
@Validated
@ConfigurationProperties(prefix = "agenda.booking")
public record BookingProperties(
        @Min(1) @Max(60) int defaultHoldMinutes,
        @Min(1) int maxActiveBookingsPerCustomer,
        @NotNull Duration holdSweepInterval) {}
```

```yaml
# agenda-config/booking-service.yml
agenda:
  booking:
    default-hold-minutes: 10
    max-active-bookings-per-customer: 3
    hold-sweep-interval: 60s
```

### 9.7 Alta disponibilidad del Config Server

El Config Server solo se usa **al arrancar** y **al recargar**. Si cae, los servicios que ya están en marcha siguen funcionando con su configuración en memoria, pero **ninguno nuevo puede arrancar** (por `fail-fast`). En producción:
- Ejecuta **2 o más réplicas** detrás del DNS del orquestador.
- Activa `spring.cloud.config.server.git.basedir` en un volumen, para que sobreviva a una caída de GitHub.
- Vigílalo con la alerta `ConfigServerDown` (§10.6).

---

## 10. Observabilidad

### 10.1 Por qué es imprescindible

En el monolito, un error deja **un** stack trace en **un** log. En microservicios, una reserva atraviesa gateway, booking, PostgreSQL, el outbox, RabbitMQ, notification y WhatsApp. Sin observabilidad, la pregunta "¿por qué no le llegó el WhatsApp a esta clienta?" no tiene respuesta.

**Los tres pilares, y cómo se conectan entre sí:**

```mermaid
flowchart LR
    M["📈 MÉTRICAS<br/>¿Algo va mal?<br/>números agregados en el tiempo"]
    T["🧵 TRAZAS<br/>¿Dónde va mal?<br/>el recorrido de una petición"]
    L["📝 LOGS<br/>¿Por qué va mal?<br/>el detalle de un evento"]
    M -->|"exemplar: un traceId de ejemplo<br/>en el pico de latencia"| T
    T -->|"traceId en cada línea de log"| L
    L -->|"traceId para abrir la traza"| T
    A["🚨 ALERTAS<br/>sobre métricas"] --> M

    classDef m fill:#90EE90,stroke:#333,stroke-width:2px,color:darkgreen
    classDef t fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    classDef l fill:#FFE4B5,stroke:#333,stroke-width:2px,color:black
    classDef a fill:#FFB6C1,stroke:#DC143C,stroke-width:2px,color:black
    class M m
    class T t
    class L l
    class A a
```

**Flujo de diagnóstico típico:** salta una alerta de latencia (métrica) → abres el *exemplar* y ves la traza lenta → en la traza ves que el span lento es `booking → SELECT bookings` → saltas a los logs de ese `traceId` y encuentras el detalle.

### 10.2 Arquitectura de observabilidad

Usaremos el estándar abierto **OpenTelemetry (OTLP)** para que la instrumentación no dependa del proveedor, y el stack **Grafana LGTM** (Loki, Grafana, Tempo, Mimir/Prometheus) para almacenar y visualizar.

```mermaid
flowchart LR
    subgraph APPS["Microservicios Spring Boot"]
        S1["🌐 gateway"]
        S2["🔐 iam · 🏢 org · 📚 catalog"]
        S3["📅 booking · 📨 notification · 📝 audit"]
        S4["⚙️ config-server"]
    end
    subgraph INST["Instrumentación dentro de cada servicio"]
        MIC["Micrometer<br/>Observation API"]
        LOG["Logback<br/>logs JSON con traceId"]
    end
    APPS --> MIC
    APPS --> LOG

    MIC -->|"OTLP: trazas y métricas"| COL["📡 OpenTelemetry Collector<br/>recibe · procesa · enruta"]
    LOG -->|"stdout JSON"| ALLOY["Grafana Alloy<br/>recoge logs de contenedores"]

    RMQ{{"🐰 RabbitMQ<br/>plugin prometheus :15692"}} -->|"métricas de colas"| PROM
    PGX[("💾 postgres_exporter")] -->|"métricas de BD"| PROM

    COL -->|"trazas"| TEMPO[("🧵 Tempo")]
    COL -->|"métricas"| PROM[("📈 Prometheus")]
    ALLOY -->|"logs"| LOKI[("📝 Loki")]

    TEMPO --> GRAF["📊 Grafana<br/>dashboards · exploración · alertas"]
    PROM --> GRAF
    LOKI --> GRAF
    GRAF -->|"alertas"| AM["🚨 Alertmanager<br/>correo · Slack · Telegram"]

    classDef app fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    classDef inst fill:#E6E6FA,stroke:#333,stroke-width:2px,color:darkblue
    classDef pipe fill:#FFD700,stroke:#333,stroke-width:2px,color:black
    classDef store fill:#90EE90,stroke:#333,stroke-width:2px,color:darkgreen
    classDef viz fill:#DDA0DD,stroke:#333,stroke-width:2px,color:black
    classDef alert fill:#FFB6C1,stroke:#DC143C,stroke-width:2px,color:black
    class S1,S2,S3,S4 app
    class MIC,LOG inst
    class COL,ALLOY,RMQ,PGX pipe
    class TEMPO,PROM,LOKI store
    class GRAF viz
    class AM alert
```

> 💡 **Atajo para el entorno local:** la imagen `grafana/otel-lgtm` trae en **un solo contenedor** Collector, Prometheus, Tempo, Loki y Grafana ya conectados entre sí. Empieza con ella y separa los componentes cuando entiendas qué hace cada uno.

| Pieza | Sustituye en el monolito a | Para qué |
|---|---|---|
| Micrometer + puente OTel | `ObserveModule` (NestJS Observe) | API única para métricas y trazas en el código |
| OpenTelemetry Collector | — | Desacopla las apps del almacén: muestreo, filtrado, reintentos |
| Tempo | Trazas de Observe | Almacenar y buscar trazas |
| Prometheus | Métricas de Observe | Series temporales y alertas |
| Loki | Logs de Observe | Logs indexados por etiquetas y `traceId` |
| Grafana | Panel de Observe | Una sola interfaz para todo |

### 10.3 Trazas distribuidas

Una sola traza atraviesa HTTP, la BD, el outbox, RabbitMQ y el proveedor externo:

```mermaid
flowchart LR
    C["👤 Cliente"] -->|"crea traceId abc"| GW["🌐 gateway<br/>span 1"]
    GW -->|"traceparent abc en cabecera HTTP"| BK["📅 booking<br/>span 2"]
    BK -->|"guarda traceparent abc en la fila del outbox"| OB[("outbox")]
    OB --> RL["🔁 relay<br/>span 3 enlazado a abc"]
    RL -.->|"traceparent abc en cabecera AMQP"| MQ{{"🐰"}}
    MQ -.-> NOT["📨 notification<br/>span 4"]
    NOT -->|"span 5"| WA["💬 WhatsApp"]
    GW --> COL["📡 OTel Collector"]
    BK --> COL
    RL --> COL
    NOT --> COL
    COL --> TP["🧵 Tempo"]

    classDef svc fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    classDef obs fill:#DDA0DD,stroke:#333,stroke-width:2px,color:black
    classDef bus fill:#FFD700,stroke:#333,stroke-width:2px,color:black
    classDef db fill:#E6E6FA,stroke:#333,stroke-width:2px,color:darkblue
    class C,GW,BK,RL,NOT,WA svc
    class COL,TP obs
    class MQ bus
    class OB db
```

Así se ve en Grafana la traza de una confirmación (diagrama de Gantt de los *spans*):

```mermaid
gantt
    title Traza abc · POST confirm hasta WhatsApp enviado
    dateFormat x
    axisFormat %L ms
    section gateway
    route y verificación JWT        :0, 8
    section booking
    POST confirm                    :8, 42
    SELECT booking FOR UPDATE       :12, 18
    UPDATE y INSERT outbox          :20, 34
    section relay
    publish booking.confirmed       :1040, 1052
    section notification
    consume booking.confirmed       :1055, 1090
    POST WhatsApp API               :1060, 1310
```

> 🧠 **Lee el hueco:** entre el fin de `POST confirm` (42 ms) y el `publish` (1.040 ms) hay casi 1 s. Es el intervalo de *polling* del relay. Las trazas no solo encuentran errores: **enseñan cómo se comporta tu arquitectura**.

> ⚠️ **Trampa clásica:** el relay corre en otro hilo y en otro momento, así que **pierde el contexto de la traza**. Por eso se guarda `traceparent` en la fila del outbox y el relay lo restaura al publicar (§8.4).

### 10.4 Métricas

Tres familias, y cada una responde a una pregunta distinta:

| Familia | Método | Pregunta | Ejemplos en Agenda |
|---|---|---|---|
| **De servicio** | **RED**: Rate, Errors, Duration | ¿Mis usuarios están bien atendidos? | `http_server_requests_seconds` por ruta y estado |
| **De recursos** | **USE**: Utilization, Saturation, Errors | ¿Mis máquinas aguantan? | pool de Hikari, CPU, heap de la JVM, hilos virtuales |
| **De negocio y arquitectura** | Propias | ¿El sistema hace lo que debe? | Ver la tabla siguiente |

| Métrica propia | Tipo | Servicio | Qué te dice |
|---|---|---|---|
| `agenda_bookings_created_total{source,status}` | Counter | booking | Reservas por canal (público o personal) |
| `agenda_bookings_slot_conflicts_total` | Counter | booking | Cuántas veces el `EXCLUDE gist` evitó una doble reserva |
| `agenda_availability_search_seconds` | Timer (histograma) | booking | Latencia del motor de huecos |
| `agenda_outbox_pending` | Gauge | todos los productores | Mensajes sin publicar |
| `agenda_outbox_oldest_pending_seconds` | Gauge | todos los productores | **Retraso** del relay. La métrica más importante del outbox |
| `agenda_events_consumed_total{type,result}` | Counter | consumidores | `ok`, `duplicate` o `error` por tipo de evento |
| `agenda_projection_lag_seconds{projection}` | Timer | booking | `now - occurredAt` del evento aplicado: cuánto de "eventual" es tu consistencia |
| `agenda_notifications_total{channel,result}` | Counter | notification | Envíos por canal y resultado |
| `resilience4j_circuitbreaker_state{name}` | Gauge (automática) | iam, org, notification | Estado de cada circuito |
| `rabbitmq_queue_messages_ready{queue}` | Gauge (RabbitMQ) | broker | Mensajes esperando en cada cola y en las DLQ |

> ⚠️ **Cardinalidad:** **nunca** uses `tenantId`, `bookingId` ni `userId` como etiqueta de una métrica. Cada valor distinto crea una serie temporal nueva y con miles de negocios saturarías Prometheus. Ese detalle va en **trazas y logs**, no en métricas.

```java
@Component
class BookingMetrics {
    private final Counter conflicts;
    private final Timer availability;

    BookingMetrics(MeterRegistry registry) {
        this.conflicts = Counter.builder("agenda.bookings.slot_conflicts")
                .description("Reservas rechazadas por solapamiento (EXCLUDE gist)")
                .register(registry);
        this.availability = Timer.builder("agenda.availability.search")
                .publishPercentileHistogram()           // permite p95 y p99 en Prometheus
                .register(registry);
    }
    void slotConflict() { conflicts.increment(); }
    <T> T timeSearch(Supplier<T> search) { return availability.record(search); }
}

@Component
class OutboxGauges {
    OutboxGauges(MeterRegistry registry, JdbcClient jdbc) {
        Gauge.builder("agenda.outbox.oldest_pending_seconds", () ->
                    jdbc.sql("SELECT COALESCE(EXTRACT(EPOCH FROM now() - min(created_at)), 0) FROM outbox WHERE status='pending'")
                        .query(Double.class).single())
             .register(registry);
    }
}
```

Para medir **un caso de uso entero** (métrica y span a la vez) usa la Observation API:

```java
@Observed(name = "agenda.booking.confirm", contextualName = "confirm-booking")
public BookingView confirm(UUID tenantId, UUID bookingId, String token) { ... }
```

### 10.5 Logs estructurados y correlacionados

**Reglas:**
1. Logs en **JSON** (un objeto por línea), nunca texto libre en producción.
2. Cada línea lleva `traceId` y `spanId` (Micrometer Tracing los pone en el MDC automáticamente).
3. Añade `tenantId` y `bookingId` al MDC cuando los conozcas: en los logs **sí** puedes tenerlos.
4. **Nunca** registres datos personales en claro: teléfono, email, `manageToken`, contraseñas. Enmascáralos (`+34 6** *** *12`).

Ejemplo de una línea de log:

```json
{"@timestamp":"2026-12-07T10:00:01.052Z","log.level":"WARN","service.name":"notification-service",
 "traceId":"4bf92f3577b34da6a3ce929d0e0e4736","spanId":"00f067aa0ba902b7",
 "tenantId":"7c1e…","bookingId":"b1…","event.type":"booking.confirmed",
 "message":"WhatsApp respondió 503, reintento 2 de 5 en 30 s","channel":"whatsapp"}
```

En Grafana → Loki, la consulta `{service_name="notification-service"} | json | traceId="4bf92f…"` devuelve **todas** las líneas de esa reserva en ese servicio, y con `{service_name=~".+"}` las de todos.

### 10.6 Alertas

Pocas, accionables y basadas en **síntomas**. Una alerta que nadie sabe cómo resolver es ruido.

| Alerta | Condición (PromQL simplificado) | Severidad | Qué hacer |
|---|---|---|---|
| `DLQNotEmpty` | `rabbitmq_queue_messages_ready{queue=~".*\\.dlq"} > 0` | 🔴 crítica | Inspeccionar el mensaje en la consola de RabbitMQ, corregir y reinyectar |
| `OutboxStuck` | `agenda_outbox_oldest_pending_seconds > 60` durante 2 min | 🔴 crítica | ¿Broker caído? ¿Relay sin lock? Revisar los logs del relay |
| `ConsumerLagging` | `rabbitmq_queue_messages_ready{queue!~".*dlq"} > 1000` durante 5 min | 🟠 alta | Escalar las instancias del consumidor o buscar un consumidor lento |
| `ProjectionStale` | p95 de `agenda_projection_lag_seconds` > 30 s | 🟠 alta | La consistencia eventual se está alejando de "unos segundos" |
| `HighErrorRate` | 5xx / total > 1 % durante 5 min, por servicio | 🟠 alta | Abrir los exemplars → traza → logs |
| `AvailabilitySlow` | p95 de `agenda_availability_search` > 500 ms | 🟡 media | Revisar índices y el tamaño de las proyecciones |
| `CircuitOpen` | `resilience4j_circuitbreaker_state{state="open"} == 1` durante 5 min | 🟡 media | Una dependencia lleva tiempo caída |
| `SagaStuck` | negocios en `provisioning` con más de 2 min | 🟡 media | Revisar iam y su cola |
| `ConfigServerDown` | `up{job="config-server"} == 0` durante 2 min | 🟡 media | Los servicios nuevos no podrán arrancar |

**SLO de ejemplo** (objetivos de nivel de servicio, buenos para practicar):
- 99,5 % de las peticiones a `/public/**` responden sin 5xx en 30 días.
- p95 de `GET /public/*/availability` por debajo de 300 ms.
- El 99 % de las notificaciones de confirmación salen en menos de 60 s desde el `COMMIT`.

### 10.7 Health checks: liveness y readiness

Un orquestador (Docker o Kubernetes) hace dos preguntas distintas, y confundirlas causa caídas en cascada:

```mermaid
flowchart TD
    O["🐳 Orquestador"] --> LV{"¿/actuator/health/liveness?<br/>¿el proceso está vivo?"}
    O --> RD{"¿/actuator/health/readiness?<br/>¿puede recibir tráfico?"}
    LV -->|"DOWN"| K["♻️ Reinicia el contenedor"]
    RD -->|"DOWN"| X["🚫 Lo saca del balanceo<br/>pero NO lo reinicia"]
    RD -->|"UP"| T["✅ Le envía tráfico"]

    classDef q fill:#FFD700,stroke:#333,stroke-width:2px,color:black
    classDef bad fill:#FFB6C1,stroke:#DC143C,stroke-width:2px,color:black
    classDef warn fill:#FFE4B5,stroke:#333,stroke-width:2px,color:black
    classDef ok fill:#90EE90,stroke:#333,stroke-width:2px,color:darkgreen
    class LV,RD q
    class K bad
    class X warn
    class T ok
    class O ok
```

| Grupo | Incluye | **No** incluye |
|---|---|---|
| `liveness` | Estado interno de la app | Ninguna dependencia externa |
| `readiness` | Su BD, RabbitMQ (si consume) | **Otros microservicios** |

> 🧠 **Por qué la readiness no incluye a otros servicios:** si booking marcara `DOWN` cuando catalog cae, el orquestador sacaría booking del balanceo… y acabarías de convertir una caída parcial en una total, justo lo contrario de §7.6. Y si fuera la **liveness**, el orquestador reiniciaría booking en bucle sin motivo.

```yaml
# agenda-config/application.yml: común a todos los servicios
management:
  endpoints.web.exposure.include: health,info,prometheus,refresh
  endpoint.health:
    probes.enabled: true
    group:
      liveness.include: livenessState
      readiness.include: readinessState,db,rabbit
  tracing:
    sampling.probability: ${TRACING_SAMPLING:1.0}   # 1.0 en local, 0.1 en prod
  observations.key-values:
    service.namespace: agenda
logging:
  structured.format.console: ecs                    # logs JSON listos para Loki
```

```yaml
# agenda-config/application-docker.yml
management:
  otlp:
    tracing.endpoint: http://otel-lgtm:4318/v1/traces
    metrics.export.url: http://otel-lgtm:4318/v1/metrics
```

> ℹ️ Los nombres de las propiedades OTLP han cambiado entre versiones de Spring Boot (3.x frente a 4.x). Compruébalos en la referencia de *Actuator → Observability* de la versión que uses. **Ese ejercicio de leer la documentación oficial también forma parte del aprendizaje.**

Dependencias en cada servicio: `spring-boot-starter-actuator`, `micrometer-tracing-bridge-otel`, `opentelemetry-exporter-otlp`, `micrometer-registry-otlp` (o `micrometer-registry-prometheus` si prefieres que Prometheus haga *scraping*) y `datasource-micrometer-spring-boot` para los spans de SQL.

### 10.8 Dashboards recomendados

| Dashboard | Paneles | Para quién |
|---|---|---|
| **Visión general** | RED por servicio, estado de los circuitos, DLQ | Todos, la primera pantalla |
| **Mensajería** | Pendientes y antigüedad del outbox por servicio, profundidad de las colas, consumidos por tipo (`ok`, `duplicate`, `error`), retraso de las proyecciones | Quien depura eventos |
| **Reservas (negocio)** | Reservas por hora y canal, conflictos de hueco, retenciones caducadas, p95 de disponibilidad | Producto y tú mismo |
| **Notificaciones** | Envíos por canal y resultado, latencia de WhatsApp, reintentos | Soporte |
| **JVM** | Heap, GC, hilos virtuales, pool de Hikari | Rendimiento |

---

## 11. Entorno local

```mermaid
flowchart TB
    subgraph DC["🐳 docker compose · red agenda-net"]
        GW["api-gateway :8080"]
        IAM["iam :8081"]
        ORG["organization :8082"]
        CAT["catalog :8083"]
        BK["booking :8084"]
        NOT["notification :8085"]
        AUD["audit :8086"]
        NEST["agenda-nest :3000<br/>monolito en retirada"]
        CS["config-server :8888"]
        PG[("postgres :5432<br/>un esquema por servicio")]
        RMQ{{"rabbitmq :5672<br/>consola :15672"}}
        RD[("redis :6379")]
        LGTM["otel-lgtm<br/>OTLP :4317 y :4318<br/>Grafana :3001"]
        MH["mailpit :8025<br/>SMTP falso"]
    end
    CFG[("📁 ./agenda-config<br/>montado en config-server")] --> CS
    CS -.->|"bus de refresco"| RMQ
    GW --> CS
    BK --> CS
    GW --> RD
    IAM --> PG
    ORG --> PG
    CAT --> PG
    BK --> PG
    NOT --> PG
    AUD --> PG
    NEST --> PG
    IAM -.-> RMQ
    ORG -.-> RMQ
    CAT -.-> RMQ
    BK -.-> RMQ
    NOT -.-> RMQ
    AUD -.-> RMQ
    NOT --> MH
    GW -.->|"OTLP"| LGTM
    BK -.->|"OTLP"| LGTM
    NOT -.->|"OTLP"| LGTM

    classDef svc fill:#87CEEB,stroke:#333,stroke-width:2px,color:darkblue
    classDef legacy fill:#FFFACD,stroke:#B8860B,stroke-width:2px,stroke-dasharray:5 5,color:black
    classDef infra fill:#E6E6FA,stroke:#333,stroke-width:2px,color:darkblue
    classDef bus fill:#FFD700,stroke:#333,stroke-width:2px,color:black
    classDef obs fill:#DDA0DD,stroke:#333,stroke-width:2px,color:black
    classDef cfg fill:#FFA07A,stroke:#333,stroke-width:2px,color:black
    class GW,IAM,ORG,CAT,BK,NOT,AUD svc
    class NEST legacy
    class PG,RD,CFG infra
    class RMQ bus
    class LGTM,MH obs
    class CS cfg
```

Por legibilidad, el diagrama solo dibuja las flechas al Config Server y a `otel-lgtm` de algunos servicios, pero **todos** los servicios se conectan a ambos.

**Orden de arranque** (`depends_on` con `condition: service_healthy`): `postgres`, `rabbitmq`, `redis` y `otel-lgtm` → `config-server` → los servicios de negocio → `api-gateway`.

| Herramienta | URL local | Para qué la usarás |
|---|---|---|
| Consola de RabbitMQ | http://localhost:15672 | Ver colas, mensajes en la DLQ y publicar a mano |
| Grafana (otel-lgtm) | http://localhost:3001 | Trazas en Tempo, métricas en Prometheus y logs en Loki, todo enlazado por `traceId` |
| Config Server | http://localhost:8888/booking-service/docker | Ver la configuración efectiva que recibe un servicio |
| Mailpit | http://localhost:8025 | Ver los correos sin enviarlos de verdad |
| Swagger de cada servicio | `http://localhost:808X/swagger-ui.html` | Probar la API |

Grafana usa el puerto 3001 en local para no chocar con el monolito NestJS, que usa el 3000.

---

## 12. Ruta de aprendizaje con ejercicios

Cada fase del plan de migración enseña un conjunto concreto de conceptos. **No pases a la siguiente sin completar el "compruébalo".**

| Fase | Construyes | Conceptos que aprendes | Ejercicio | Compruébalo |
|---|---|---|---|---|
| **F0** | Gateway delante de NestJS, RabbitMQ, **Config Server** y **otel-lgtm** | Strangler Fig, API Gateway, configuración centralizada, los tres pilares de la observabilidad | Añade una ruta que envíe `/health` al monolito a través del gateway | Ves en Grafana → Tempo una traza que pasa por gateway → NestJS |
| | | | Mueve el rate limit del gateway a `agenda-config/api-gateway.yml`, cámbialo y lanza `POST /actuator/busrefresh` | El nuevo límite se aplica **sin reiniciar** el gateway |
| | | | Crea en Grafana un panel con `http_server_requests_seconds` del gateway | Ves la tasa y el p95 al lanzar peticiones con `hey` o `k6` |
| **F1** | audit-service *(empezar aquí es más fácil que con notification)* | Consumidor, idempotencia, DLQ | Publica a mano desde la consola el mismo `eventId` dos veces | `audit_log` tiene **una** fila y `agenda_events_consumed_total{result="duplicate"}` vale 1 |
| | | | Publica un JSON roto | El mensaje acaba en `audit.inbox.dlq` tras 3 intentos **y salta la alerta `DLQNotEmpty`** |
| **F2** | notification-service | Event-carried state transfer, circuit breaker, bulkhead, jobs programados | Apaga el mock de WhatsApp | El circuito se abre y los correos siguen llegando a Mailpit |
| **F3** | iam-service | JWT RS256, JWKS, rotación de refresh tokens, token de servicio | Rota la clave de firma | Los tokens antiguos siguen siendo válidos hasta que caducan (dos claves en el JWKS) |
| **F4** | organization-service | Saga coreografiada, compensación, API Composition | Haz que iam falle la siembra | El negocio acaba en `failed` |
| | | | *Extra:* reescribe la saga como **orquestación** | Compara qué versión se entiende mejor |
| **F5** | catalog-service | Productor de eventos, versionado de agregados, snapshot | Cambia el precio dos veces muy rápido con 2 instancias | La proyección de booking acaba con el último precio |
| **F6** | booking-service | Proyecciones, invariantes en BD, consistencia eventual, tests dorados, shadow traffic | Lanza 50 reservas concurrentes al mismo hueco | Exactamente **1** tiene éxito y 49 reciben `409` |
| | | | Para catalog-service y reserva | La reserva funciona (§7.6) |
| **F7** | Retirada del monolito | Limpieza, eliminar la ruta de *fallback* | Borra la ruta `legacy-monolith` | Todos los tests de contrato siguen en verde |

**Preguntas de autoevaluación** (si sabes responderlas, dominas esta guía):

1. ¿Por qué no basta con `rabbitTemplate.send()` justo después de `repository.save()`?
2. ¿Qué pasa si quitas la tabla `processed_events` de notification-service?
3. ¿Por qué `bookings` y la disponibilidad están en el mismo servicio?
4. Un evento `service.upserted` v3 llega después de la v4. ¿Qué hace tu consumidor y por qué?
5. ¿En qué se diferencian el reintento del consumidor y el reintento del envío a WhatsApp?
6. ¿Por qué la compensación de la saga marca `failed` en lugar de borrar el negocio?
7. Si quisieras que una baja de personal fuera **inmediata**, ¿qué opción de §5 del documento principal elegirías y qué perderías?
8. ¿Por qué la ruta `/tenants/**` del gateway debe ir después de `/tenants/*/bookings/**`?
9. ¿Por qué la URL de la base de datos no se puede recargar en caliente con `busrefresh` y el umbral de un circuit breaker sí?
10. ¿Por qué no debes usar `tenantId` como etiqueta de una métrica, pero sí en un log?
11. booking-service marca su readiness como `DOWN` cuando catalog cae. ¿Qué ocurre y por qué es un error?
12. En una traza, ¿por qué hay casi 1 s de hueco entre el `COMMIT` de la reserva y la publicación del evento? ¿Cómo lo reducirías y qué te costaría?

---

## 13. Glosario

| Término | Definición breve |
|---|---|
| **Agregado** | Grupo de objetos que se modifican juntos y protegen sus reglas (por ejemplo, *Booking* con su historial). Es la unidad de consistencia y de versionado. |
| **API Composition** | Un servicio consulta a otros y une las respuestas para una vista. |
| **API Gateway** | Punto de entrada único: enruta, autentica y limita la tasa. |
| **At-least-once** | Garantía de entrega en la que un mensaje puede llegar más de una vez, pero nunca se pierde. |
| **Bounded context** | Frontera dentro de la cual un modelo de dominio tiene un significado único. Aquí, un microservicio. |
| **Bulkhead** | Aislar recursos (hilos, conexiones) por dependencia para que una no agote a las demás. |
| **Circuit breaker** | Deja de llamar a una dependencia que falla y la vuelve a probar al cabo de un tiempo. |
| **Cardinalidad** | Número de combinaciones distintas de etiquetas de una métrica. Si es alta, satura el almacén de métricas. |
| **Compensación** | Acción que deshace semánticamente un paso previo de una saga. |
| **Config Server** | Servicio que entrega la configuración de todos los demás desde un repositorio Git versionado. |
| **Exemplar** | Ejemplo de `traceId` adjunto a un punto de una métrica, para saltar de la gráfica a la traza. |
| **Liveness / Readiness** | Sondas de salud: ¿el proceso vive? (si no, se reinicia) y ¿puede recibir tráfico? (si no, se saca del balanceo). |
| **OTLP** | Protocolo estándar de OpenTelemetry para enviar trazas, métricas y logs. |
| **@RefreshScope** | Bean de Spring que se reconstruye con la nueva configuración tras un refresco. |
| **SLO** | Objetivo medible de calidad de servicio (por ejemplo, p95 por debajo de 300 ms). |
| **Span** | Unidad de trabajo dentro de una traza (una petición HTTP, una consulta SQL o un publish). |
| **Spring Cloud Bus** | Canal sobre RabbitMQ que difunde eventos de gestión (como el refresco de configuración) a todas las instancias. |
| **Competing consumers** | Varias instancias leen de la misma cola y se reparten el trabajo. |
| **Consistencia eventual** | Los datos de distintos servicios acaban coincidiendo, pero no al instante. |
| **DLQ / DLX** | Cola o exchange de mensajes muertos: donde van los mensajes que no se han podido procesar. |
| **Event-Carried State Transfer** | El evento lleva los datos que necesitan los consumidores, para que no tengan que consultarlos al productor. |
| **Idempotencia** | Ejecutar algo N veces tiene el mismo efecto que ejecutarlo una. |
| **JWKS** | Endpoint JSON con las claves públicas para verificar JWT. |
| **Outbox transaccional** | Tabla en la que se escriben los eventos en la misma transacción que el cambio, para publicarlos después. |
| **Proyección / read model** | Copia local de solo lectura de datos ajenos, alimentada por eventos. |
| **RLS** | Row-Level Security de PostgreSQL: filtra filas según `app.tenant_id`. |
| **Saga** | Secuencia de transacciones locales coordinadas por eventos o comandos, con compensaciones. |
| **Shadow traffic** | Enviar una copia del tráfico real al sistema nuevo y comparar respuestas sin afectar al usuario. |
| **Strangler Fig** | Sustituir un sistema poco a poco, redirigiendo rutas del viejo al nuevo. |
| **Zero trust** | Ningún servicio confía en otro solo por estar en la misma red: todos verifican la identidad. |
