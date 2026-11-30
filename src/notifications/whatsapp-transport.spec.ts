import { TransporteMeta, transporteWhatsAppPara } from './whatsapp-transport.js';
import { validateEnv } from '../config/env.schema.js';

const mensaje = {
  para: '+5491155550100',
  plantilla: 'booking_confirmed',
  parametros: ['Lucía', 'Clínica', 'Consulta', 'Dra. Ana', 'lunes 4 de enero a las 09:00'],
  texto: 'texto',
};

describe('TransporteMeta', () => {
  it('publica un mensaje de plantilla en la API de la nube sin el signo más', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ messages: [{ id: 'wamid.1' }] }));
    const transporte = new TransporteMeta('token', '123', 'es_AR', fetchImpl as unknown as typeof fetch);

    const resultado = await transporte.enviar(mensaje);

    expect(resultado).toEqual({ id: 'wamid.1' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://graph.facebook.com/v21.0/123/messages');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer token' });
    expect(JSON.parse(init.body as string)).toEqual({
      messaging_product: 'whatsapp',
      to: '5491155550100',
      type: 'template',
      template: {
        name: 'booking_confirmed',
        language: { code: 'es_AR' },
        components: [
          {
            type: 'body',
            parameters: mensaje.parametros.map((texto) => ({ type: 'text', text: texto })),
          },
        ],
      },
    });
  });

  it('convierte una solicitud rechazada en un error', async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ error: { message: 'Parámetro inválido' } }, { status: 400 }),
    );
    const transporte = new TransporteMeta('token', '123', 'es_AR', fetchImpl as unknown as typeof fetch);

    await expect(transporte.enviar(mensaje)).rejects.toThrow('Fallo al enviar WhatsApp (400): Parámetro inválido');
  });
});

describe('transporteWhatsAppPara', () => {
  const base = {
    DATABASE_URL: 'postgres://agenda:secret@localhost:5432/agenda',
    JWT_SECRET: 'a-test-secret-of-at-least-thirty-two-bytes',
  };

  it('por defecto registra los mensajes', () => {
    const transporte = transporteWhatsAppPara(validateEnv(base));
    expect(transporte.constructor.name).toBe('TransporteRegistro');
  });

  it('rechaza el proveedor Meta sin sus credenciales', () => {
    expect(() => transporteWhatsAppPara(validateEnv({ ...base, WHATSAPP_PROVIDER: 'meta' }))).toThrow(
      'WHATSAPP_PROVIDER=meta necesita',
    );
  });
});
