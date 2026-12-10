import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { UnidadRepository } from "../dist/modules/unidades/repository.js";

describe("filtros de directorio de unidades", () => {
  it("restringe el listado a cliente_id NULL sin agregar valores del usuario al SQL", async () => {
    const calls = [];
    const pool = {
      async query(sql, values) {
        calls.push({ sql, values });
        if (sql.includes("count(*)")) return { rows: [{ total: "1" }] };
        return { rows: [{ id: "unit-1", cliente_id: null, numero_serie: "SERIE1" }] };
      },
    };
    const result = await new UnidadRepository(pool).list({ q: null, limit: 20, offset: 0, activo: null, sin_cliente: true });
    assert.equal(result.total, 1);
    assert.match(calls[0].sql, /u\.cliente_id IS NULL/);
    assert.deepEqual(calls[0].values, []);
    assert.match(calls[1].sql, /u\.cliente_id IS NULL/);
  });
});
