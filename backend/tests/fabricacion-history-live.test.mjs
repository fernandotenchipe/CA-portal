import assert from "node:assert/strict";
import { after, it } from "node:test";
import { FabricacionRepository } from "../dist/modules/fabricacion/repository.js";
import { closeDatabasePool, getDatabasePool } from "../dist/services/database.js";

const enabled = process.env.CA_READONLY_FABRICATION_HISTORY_TEST === "1";

after(async () => { if (enabled) await closeDatabasePool(); });

it("resuelve los nombres históricos de V1/V2 de la Orden #3 desde PostgreSQL", { skip: !enabled }, async () => {
  assert.ok(process.env.DATABASE_URL, "La prueba optativa requiere DATABASE_URL configurada sin imprimirla.");
  const pool = getDatabasePool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN READ ONLY");
    const order = await client.query("SELECT id FROM public.ordenes_fabricacion WHERE folio_digital=3");
    assert.equal(order.rowCount, 1, "La Orden #3 debe existir exactamente una vez.");

    const repository = new FabricacionRepository({ query: client.query.bind(client) });
    const versions = await repository.listVersions(order.rows[0].id);
    const relevant = versions.filter((version) => [1, 2].includes(Number(version.numero_version)));
    assert.deepEqual(relevant.map((version) => Number(version.numero_version)), [2, 1]);
    for (const version of relevant) {
      assert.equal(typeof version.creada_por_nombre, "string");
      assert.ok(version.creada_por_nombre.trim().length > 0);
      assert.ok(!Object.hasOwn(version, "creada_por"));
    }
    const serialized = JSON.stringify(relevant);
    assert.match(serialized, /creada_por_nombre/u);
    assert.doesNotMatch(serialized, /creada_por_id|usuario_id/u);
  } finally {
    try { await client.query("ROLLBACK"); } finally { client.release(); }
  }
});
