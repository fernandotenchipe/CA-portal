import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { validateCancellation, validateConfirm, validateCreateOrder, validateDraft, validateServiceTypes, validateSpecifications } from "../dist/modules/fabricacion/validation.js";

describe("fabrication request validation", () => {
  it("accepts an incomplete draft and preserves pending component states", () => {
    const result = validateDraft({ revision_borrador: 0, especificaciones: { componentes: { luces_led: "pendiente" } } });
    assert.equal(result.revision_borrador, 0);
    assert.equal(result.especificaciones.componentes.luces_led, "pendiente");
  });

  it("requires positive exterior dimensions and platform type for confirmation", () => {
    const complete = { tipo_carroceria: "plataforma", dimensiones: { largo_pies: 20, ancho_pies: 8, alto_metros: 2.5 } };
    assert.equal(validateSpecifications(complete, true).tipo_carroceria, "plataforma");
    assert.throws(() => validateSpecifications({ ...complete, dimensiones: { ...complete.dimensiones, ancho_pies: 0 } }, true), { code: "invalid_dimension" });
    assert.throws(() => validateSpecifications({ tipo_carroceria: "plataforma" }, true), { code: "required_dimensions" });
  });

  it("rejects fields and components outside the approved JSON schema", () => {
    assert.throws(() => validateSpecifications({ precio: 10 }, false), { code: "unknown_field" });
    assert.throws(() => validateSpecifications({ componentes: { piso_de_madera: "incluido" } }, false), { code: "unknown_component" });
    assert.throws(() => validateSpecifications({ componentes: { luces_led: "si" } }, false), { code: "invalid_component_state" });
  });

  it("validates combined services and rejects duplicates or unsupported types", () => {
    assert.deepEqual(validateServiceTypes({ tipos_servicio: ["fabricacion_nueva", "reparacion", "modificacion"] }), ["fabricacion_nueva", "reparacion", "modificacion"]);
    assert.throws(() => validateServiceTypes({ tipos_servicio: ["reparacion", "reparacion"] }), { code: "duplicate_service_type" });
    assert.throws(() => validateServiceTypes({ tipos_servicio: ["pintura"] }), { code: "invalid_service_type" });
  });

  it("requires a Hoja link, positive version and cancellation reason", () => {
    assert.throws(() => validateCreateOrder({}), { code: "required_field" });
    assert.throws(() => validateConfirm({ revision_borrador: 0 }), { code: "invalid_revision" });
    assert.throws(() => validateCancellation({ motivo: "  " }), { code: "required_cancel_reason" });
    assert.equal(validateCancellation({ motivo: "Corrección operativa" }).motivo, "Corrección operativa");
  });
});
