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

/** Contrato futuro, sin proveedor ni implementación de red en esta fase. */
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
