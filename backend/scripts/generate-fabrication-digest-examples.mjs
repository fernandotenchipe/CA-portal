import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  buildFabricationDailyDigest,
  createFabricationDailyEmailContent,
  renderFabricationDailyNoChangesPreviewHtml,
} from "../dist/modules/notificaciones/fabricacion-daily.js";

const outputDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "../../docs/proposals/fase-8-8-3-3-ejemplos-correo");
const period = {
  from: new Date("2026-12-06T01:00:00.000Z"),
  until: new Date("2026-12-07T01:00:00.000Z"),
  eligibleSince: new Date("2026-12-01T00:00:00.000Z"),
};
const snapshot = (numero_version, creada_en, especificaciones, archivos = []) => ({
  id: `id-sintetico-version-${numero_version}`,
  numero_version,
  creada_en,
  especificaciones,
  archivos,
});
const row = (folio_fabricacion, version_actual, version_anterior, overrides = {}) => ({
  folio_fabricacion,
  folio_hoja_trabajo: `HT-SINTETICA-${folio_fabricacion}`,
  numero_serie: `SERIE-SINTETICA-${folio_fabricacion}`,
  responsable_nombre: "Responsable Sintético",
  version_actual,
  version_anterior,
  ...overrides,
});
const base = {
  tipo_carroceria: "plataforma",
  dimensiones: { largo_pies: 12, ancho_pies: 8, alto_metros: 2 },
  componentes: { banderolas: "pendiente", luces_led: "incluido" },
};

const oneChange = buildFabricationDailyDigest([
  row("OF-SINT-0042", snapshot(2, "2026-12-06T20:00:00.000Z", { ...base, dimensiones: { ...base.dimensiones, largo_pies: 14 } }), snapshot(1, "2026-12-06T18:00:00.000Z", base)),
], period);

const multipleVersions = buildFabricationDailyDigest([
  row("OF-SINT-0043", snapshot(2, "2026-12-06T19:30:00.000Z", { ...base, componentes: { ...base.componentes, banderolas: "incluido" } }), snapshot(1, "2026-12-06T18:00:00.000Z", base), { responsable_nombre: "María Ejemplo" }),
  row("OF-SINT-0043", snapshot(3, "2026-12-06T22:15:00.000Z", { ...base, dimensiones: { ...base.dimensiones, alto_metros: 2.2 }, observaciones: "Texto libre sintético que no debe aparecer" }, [{ id: "archivo-sintetico-uuid", nombre_archivo: "plano-cliente.pdf", categoria: "plano" }]), snapshot(2, "2026-12-06T19:30:00.000Z", { ...base, componentes: { ...base.componentes, banderolas: "incluido" } }), { responsable_nombre: "Luis Ejemplo" }),
], period);

const multipleOrders = buildFabricationDailyDigest([
  row("OF-SINT-0044", snapshot(2, "2026-12-06T20:00:00.000Z", { ...base, componentes: { ...base.componentes, piso_con_omega: "incluido" } }), snapshot(1, "2026-12-06T18:00:00.000Z", base), { responsable_nombre: "Ana Ejemplo" }),
  row("OF-SINT-0045", snapshot(2, "2026-12-06T21:00:00.000Z", { ...base, dimensiones: { ...base.dimensiones, ancho_pies: 8.5 } }), snapshot(1, "2026-12-06T18:00:00.000Z", base), { responsable_nombre: "Carlos Ejemplo" }),
  row("OF-SINT-0046", snapshot(2, "2026-12-06T22:00:00.000Z", { ...base, especificaciones_especiales: "Detalle interno sintético" }, [{ id: "otro-uuid-sintetico", nombre_archivo: "archivo-privado.pdf", categoria: "documento_tecnico" }]), snapshot(1, "2026-12-06T18:00:00.000Z", base), { responsable_nombre: "Elena Ejemplo" }),
], period);

const noChanges = buildFabricationDailyDigest([], period);
const samples = [
  ["01-una-orden-una-modificacion", oneChange],
  ["02-una-orden-varias-versiones", multipleVersions],
  ["03-varias-ordenes", multipleOrders],
];

await mkdir(outputDirectory, { recursive: true });
for (const [name, digest] of samples) {
  const email = createFabricationDailyEmailContent(digest);
  if (!email) throw new Error(`El ejemplo ${name} debe contener modificaciones sintéticas.`);
  await writeFile(resolve(outputDirectory, `${name}.html`), email.html, "utf8");
  await writeFile(resolve(outputDirectory, `${name}.txt`), email.text, "utf8");
}
await writeFile(resolve(outputDirectory, "04-dia-sin-modificaciones.html"), renderFabricationDailyNoChangesPreviewHtml(noChanges), "utf8");
await writeFile(resolve(outputDirectory, "README.md"), `# Ejemplos sintéticos de correo\n\nTodos los nombres, folios, series y cambios son ficticios. Abra los HTML directamente para revisar el diseño. Los archivos TXT muestran la alternativa de texto plano.\n\n- \`01-una-orden-una-modificacion.html\`: una orden, una modificación.\n- \`02-una-orden-varias-versiones.html\`: varias versiones cronológicas de una misma orden.\n- \`03-varias-ordenes.html\`: órdenes distintas agrupadas en un periodo.\n- \`04-dia-sin-modificaciones.html\`: página de validación; no es un correo y confirma que no se genera envío vacío.\n\nLos textos de observaciones e instrucciones y los nombres de archivos se ocultan por privacidad.\n`, "utf8");
console.log(`Generated ${samples.length} HTML/TXT email examples and one empty-period preview in ${outputDirectory}`);
