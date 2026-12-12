// Cria (ou atualiza) a barbearia de demonstracao. Use para testar no numero de teste da Meta.
import { loadConfig } from "../config.js";
import { createPool, migrate, withTx } from "../db.js";

const db = createPool(loadConfig().DATABASE_URL);
await migrate(db);

const hours = {
  "1": [], // segunda fechado
  "2": [["09:00", "19:00"]],
  "3": [["09:00", "19:00"]],
  "4": [["09:00", "19:00"]],
  "5": [["09:00", "20:00"]],
  "6": [["08:00", "17:00"]],
  "7": [],
};

const kb = `Barbearia Navalha de Ouro, Rua das Flores, 123, Centro, Sao Paulo. Estacionamento conveniado ao lado.
Pagamento: Pix, cartao de credito e debito. Nao aceitamos cheque.
Atrasos de mais de 15 minutos podem ter o horario remarcado.
Cancelamento gratuito ate 2 horas antes.
Criancas a partir de 4 anos.
Temos cerveja e cafe cortesia.`;

await withTx(db, async (tx) => {
  const t = await tx.query(
    `INSERT INTO tenant (slug, name, agent_name, knowledge_base, business_hours, wa_phone_number_id, wa_access_token)
     VALUES ('navalha-demo', 'Barbearia Navalha de Ouro', 'Milo', $1, $2, $3, $4)
     ON CONFLICT (slug) DO UPDATE SET knowledge_base = EXCLUDED.knowledge_base, business_hours = EXCLUDED.business_hours,
       wa_phone_number_id = COALESCE(EXCLUDED.wa_phone_number_id, tenant.wa_phone_number_id),
       wa_access_token = COALESCE(EXCLUDED.wa_access_token, tenant.wa_access_token)
     RETURNING tenant.id::int AS id`,
    [kb, JSON.stringify(hours), process.env.WA_PHONE_NUMBER_ID || null, process.env.WA_ACCESS_TOKEN || null],
  );
  const tenantId = t.rows[0].id;
  const hasServices = await tx.query("SELECT 1 FROM service WHERE service.tenant_id = $1", [tenantId]);
  if (!hasServices.rowCount) {
    await tx.query(
      `INSERT INTO service (tenant_id, name, duration_min, price_cents) VALUES
        ($1, 'Corte', 30, 5000), ($1, 'Barba', 30, 4000), ($1, 'Corte + barba', 60, 8000), ($1, 'Pigmentacao', 45, 6000)`,
      [tenantId],
    );
    await tx.query(`INSERT INTO professional (tenant_id, name) VALUES ($1, 'Rafa'), ($1, 'Diego')`, [tenantId]);
  }
  console.log(`cliente de demonstracao pronto: id ${tenantId}`);
});
await db.end();
