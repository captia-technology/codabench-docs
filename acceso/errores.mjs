/**
 * Los dos tipos de fallo que distingue el control de acceso (docs-meta/13, sección 4).
 *
 * - `ErrorExplicito`: se sabe que la respuesta es «no» —sesión inválida o revocada, cuenta
 *   desactivada, sin membresía, credenciales incorrectas—. Deniega en el acto, haya gracia o no.
 * - `ErrorTransitorio`: no se ha podido averiguar —red, tiempo agotado, 429, 5xx, credencial de
 *   Google—. Solo él puede acogerse a la gracia, y solo si hubo una comprobación correcta reciente.
 *
 * `motivo` es un identificador corto y estable que va a los logs y a las pruebas. Nunca lleva datos
 * del usuario ni valores de configuración.
 */
export class ErrorExplicito extends Error {
  constructor(motivo, causa) {
    super(motivo, causa ? { cause: causa } : undefined);
    this.name = 'ErrorExplicito';
    this.motivo = motivo;
  }
}

export class ErrorTransitorio extends Error {
  constructor(motivo, causa) {
    super(motivo, causa ? { cause: causa } : undefined);
    this.name = 'ErrorTransitorio';
    this.motivo = motivo;
  }
}

/** Fallo de configuración del despliegue: el sitio queda cerrado para todos. */
export class ErrorConfiguracion extends Error {
  constructor(motivos) {
    super(motivos.join('; '));
    this.name = 'ErrorConfiguracion';
    this.motivos = motivos;
  }
}
