import type { AuthenticatedUser } from "../types/auth.js";

export function hasPermission(user: AuthenticatedUser, permission: string): boolean {
  if (permission === "auditoria.consultar" && user.rol.codigo !== "ADMINISTRACION") {
    return false;
  }
  if (businessPermissionSet.has(permission) && !businessRoleCodes.has(user.rol.codigo)) {
    return false;
  }
  if (hojasTrabajosPermissionSet.has(permission) && !hojasTrabajosRoleCodes.has(user.rol.codigo)) {
    return false;
  }
  if (fabricacionPermissionSet.has(permission) && !businessRoleCodes.has(user.rol.codigo)) {
    return false;
  }
  if (commercialCatalogPermissionSet.has(permission) && !commercialRoleCodes.has(user.rol.codigo)) return false;
  if (["catalogo.administrar", "catalogo.tarifas_modificar"].includes(permission) && user.rol.codigo !== "ADMINISTRACION") return false;
  return user.permisos.includes(permission);
}

const businessRoleCodes = new Set(["ADMINISTRACION", "VENTAS", "LOGISTICA"]);
const businessPermissionSet = new Set([
  "clientes.consultar", "clientes.crear", "clientes.editar",
  "unidades.consultar", "unidades.crear", "unidades.editar",
]);
const hojasTrabajosRoleCodes = businessRoleCodes;
const hojasTrabajosPermissionSet = new Set([
  "documentos_cortos.consultar", "documentos_cortos.crear", "documentos_cortos.editar",
  "trabajos.consultar", "trabajos.crear", "trabajos.editar",
]);
const fabricacionPermissionSet = new Set([
  "ordenes_fabricacion.consultar", "ordenes_fabricacion.crear", "ordenes_fabricacion.editar",
  "ordenes_fabricacion.confirmar", "ordenes_fabricacion.finalizar", "ordenes_fabricacion.cancelar",
  "ordenes_fabricacion.descargar", "ordenes_fabricacion.imprimir",
]);
const commercialRoleCodes = new Set(["ADMINISTRACION", "VENTAS"]);
const commercialCatalogPermissionSet = new Set([
  "catalogo.consultar", "catalogo.administrar", "catalogo.tarifas_modificar",
  "cotizaciones.consultar", "cotizaciones.crear", "cotizaciones.editar_borrador",
  "cotizaciones.emitir_revision", "cotizaciones.aceptar", "cotizaciones.rechazar",
  "cotizaciones.cancelar", "cotizaciones.documentos_descargar",
]);

export const businessPermissions = {
  clientes: {
    consultar: "clientes.consultar",
    crear: "clientes.crear",
    editar: "clientes.editar",
  },
  unidades: {
    consultar: "unidades.consultar",
    crear: "unidades.crear",
    editar: "unidades.editar",
  },
  documentosCortos: {
    consultar: "documentos_cortos.consultar",
    crear: "documentos_cortos.crear",
    editar: "documentos_cortos.editar",
  },
  trabajos: {
    consultar: "trabajos.consultar",
    crear: "trabajos.crear",
    editar: "trabajos.editar",
  },
  fabricacion: {
    consultar: "ordenes_fabricacion.consultar",
    crear: "ordenes_fabricacion.crear",
    editar: "ordenes_fabricacion.editar",
    confirmar: "ordenes_fabricacion.confirmar",
    finalizar: "ordenes_fabricacion.finalizar",
    cancelar: "ordenes_fabricacion.cancelar",
    descargar: "ordenes_fabricacion.descargar",
    imprimir: "ordenes_fabricacion.imprimir",
  },
  catalogo: {
    consultar: "catalogo.consultar",
    administrar: "catalogo.administrar",
    tarifasModificar: "catalogo.tarifas_modificar",
  },
  cotizaciones: {
    consultar: "cotizaciones.consultar",
    crear: "cotizaciones.crear",
    editar: "cotizaciones.editar_borrador",
    emitir: "cotizaciones.emitir_revision",
    aceptar: "cotizaciones.aceptar",
    rechazar: "cotizaciones.rechazar",
    cancelar: "cotizaciones.cancelar",
  },
} as const;
