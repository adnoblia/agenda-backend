import type { Env } from '../config/env.schema.js';

/**
 * Un mensaje de WhatsApp a un cliente. Los negocios solo pueden escribir primero
 * con una plantilla aprobada por Meta, así que cada mensaje nombra una; `params`
 * rellena sus variables en orden.
 */
export interface MensajeWhatsApp {
  /** Número E.164, p. ej. +5491155550100. */
  para: string;
  plantilla: string;
  parametros: string[];
  /** El mismo contenido como texto plano, para los transportes de registro y en memoria. */
  texto: string;
}

export interface TransporteWhatsApp {
  /** Devuelve el id del proveedor para el mensaje. */
  enviar(mensaje: MensajeWhatsApp): Promise<{ id: string }>;
}

export const TRANSPORTE_WHATSAPP = Symbol('TRANSPORTE_WHATSAPP');

/** API de WhatsApp en la nube (Meta). Necesita un token de acceso y el id del número enviador. */
export class TransporteMeta implements TransporteWhatsApp {
  constructor(
    private readonly tokenAcceso: string,
    private readonly idNumeroTelefono: string,
    private readonly idioma: string,
    private readonly implementacionBusqueda: typeof fetch = fetch,
  ) {}

  async enviar(mensaje: MensajeWhatsApp): Promise<{ id: string }> {
    const respuesta = await this.implementacionBusqueda(
      `https://graph.facebook.com/v21.0/${this.idNumeroTelefono}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.tokenAcceso}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          // La API toma el número sin el signo más.
          to: mensaje.para.replace(/^\+/, ''),
          type: 'template',
          template: {
            name: mensaje.plantilla,
            language: { code: this.idioma },
            components: [
              {
                type: 'body',
                parameters: mensaje.parametros.map((texto) => ({ type: 'text', text: texto })),
              },
            ],
          },
        }),
        signal: AbortSignal.timeout(15_000),
      },
    );
    const cuerpo = (await respuesta.json().catch(() => ({}))) as {
      messages?: { id: string }[];
      error?: { message: string };
    };
    if (!respuesta.ok || !cuerpo.messages?.[0]) {
      throw new Error(
        `Fallo al enviar WhatsApp (${respuesta.status}): ${cuerpo.error?.message ?? 'sin id de mensaje'}`,
      );
    }
    return { id: cuerpo.messages[0].id };
  }
}

/** Desarrollo: escribe el mensaje en el registro. */
export class TransporteRegistro implements TransporteWhatsApp {
  async enviar(mensaje: MensajeWhatsApp): Promise<{ id: string }> {
    console.log(`[whatsapp] para ${mensaje.para}: ${mensaje.texto}`);
    return { id: `log-${Date.now()}` };
  }
}

/** Pruebas: guarda cada mensaje en memoria para poder leerlo después. */
export class TransporteMemoria implements TransporteWhatsApp {
  readonly enviados: MensajeWhatsApp[] = [];

  async enviar(mensaje: MensajeWhatsApp): Promise<{ id: string }> {
    this.enviados.push(mensaje);
    return { id: `memory-${this.enviados.length}` };
  }

  limpiar(): void {
    this.enviados.length = 0;
  }
}

/** Compartido por el módulo y por las pruebas, que leen desde aquí lo que se envió. */
export const memoriaWhatsApp = new TransporteMemoria();

export function transporteWhatsAppPara(env: Env): TransporteWhatsApp {
  switch (env.WHATSAPP_PROVIDER) {
    case 'meta':
      if (!env.WHATSAPP_ACCESS_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID) {
        throw new Error('WHATSAPP_PROVIDER=meta necesita WHATSAPP_ACCESS_TOKEN y WHATSAPP_PHONE_NUMBER_ID');
      }
      return new TransporteMeta(env.WHATSAPP_ACCESS_TOKEN, env.WHATSAPP_PHONE_NUMBER_ID, env.WHATSAPP_TEMPLATE_LANGUAGE);
    case 'memory':
      return memoriaWhatsApp;
    case 'log':
      return new TransporteRegistro();
  }
}
