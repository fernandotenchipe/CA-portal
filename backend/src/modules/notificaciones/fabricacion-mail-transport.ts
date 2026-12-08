export interface FabricationDailyMailMessage {
  from: string;
  recipients: string[];
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
}

export interface FabricationMailAcceptance {
  accepted: true;
  providerMessageId: string;
}

export class FabricationMailRejectedError extends Error {
  constructor(
    readonly safeCode: string,
    message = "El proveedor rechazó explícitamente el envío.",
    readonly category: "temporary" | "permanent" = "temporary",
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = "FabricationMailRejectedError";
  }
}

/** El proveedor pudo aceptar el mensaje; no reintentar automáticamente. */
export class FabricationMailUncertainError extends Error {
  constructor(readonly safeCode: string, message = "No fue posible confirmar el resultado del proveedor.") {
    super(message);
    this.name = "FabricationMailUncertainError";
  }
}

/** Contrato de transporte independiente del proveedor. */
export interface FabricationMailTransport {
  send(message: FabricationDailyMailMessage): Promise<FabricationMailAcceptance>;
}

export interface FabricationMailPreview {
  mode: "simulacion";
  subject: string;
  html: string;
  text: string;
}

/** Preview local deliberadamente sin remitente, destinatarios, clave ni efecto de envío. */
export function createFabricationMailPreview(message: Pick<FabricationDailyMailMessage, "subject" | "html" | "text">): FabricationMailPreview {
  return { mode: "simulacion", subject: message.subject, html: message.html, text: message.text };
}
