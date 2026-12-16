import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { ingestInbound } from "./inbound.js";
import { tenantReport } from "./report.js";
import { getTenant, getTenantByPhoneNumberId, getTenantByTwilioFrom, type Tenant } from "./tenant.js";
import { SIM_PREFIX, type Channel } from "./whatsapp/client.js";
import { PANEL_HTML } from "./panel-page.js";
import { SIMULATOR_HTML } from "./simulator-page.js";
import { parseStatuses, parseWebhook, verifySignature } from "./whatsapp/webhook.js";
import { parseTwilioInbound, verifyTwilioSignature } from "./whatsapp/twilio.js";
import { readTenantFile, tenantFileSchema, upsertTenant } from "./tenant-upsert.js";
import { sendOutbound } from "./worker.js";

export interface ServerDeps {
  db: Db;
  config: Config;
  channelFor: (tenant: Tenant) => Channel;
}

export function buildServer({ db, config, channelFor }: ServerDeps): FastifyInstance {
  const app = Fastify({ logger: process.env.NODE_ENV !== "test" });

  // Corpo cru e necessario para conferir a assinatura da Meta.
  app.addContentTypeParser("application/json", { parseAs: "buffer" }, (_req, body, done) => {
    try {
      done(null, { raw: body, json: body.length ? JSON.parse(body.toString("utf8")) : {} });
    } catch (err) {
      done(err as Error, undefined);
    }
  });
  // Twilio manda formulario (application/x-www-form-urlencoded); a assinatura e sobre os parametros, nao o corpo cru.
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(body as string)));
  });
  const twilioOk = (req: { url: string; headers: Record<string, unknown>; body: unknown; log: { warn: (m: string) => void } }) => {
    if (!config.TWILIO_AUTH_TOKEN || !config.PUBLIC_URL) {
      req.log.warn("TWILIO_AUTH_TOKEN ou PUBLIC_URL vazio: assinatura do Twilio NAO conferida");
      return true;
    }
    return verifyTwilioSignature(
      config.PUBLIC_URL + req.url,
      (req.body ?? {}) as Record<string, string>,
      req.headers["x-twilio-signature"] as string | undefined,
      config.TWILIO_AUTH_TOKEN,
    );
  };
  const jsonOf = (body: unknown) => (body as { json?: unknown } | undefined)?.json ?? {};

  app.get("/health", async () => ({ ok: true }));

  // Pagina do simulador: so HTML estatico; toda chamada dela passa pelo token de admin.
  app.get("/simulador", async (_req, reply) => reply.type("text/html; charset=utf-8").send(SIMULATOR_HTML));
  app.get("/painel", async (_req, reply) => reply.type("text/html; charset=utf-8").send(PANEL_HTML));

  // Verificacao do webhook feita pela Meta ao cadastrar a URL.
  app.get("/webhooks/whatsapp", async (req, reply) => {
    const q = req.query as Record<string, string>;
    if (q["hub.mode"] === "subscribe" && config.WA_VERIFY_TOKEN && q["hub.verify_token"] === config.WA_VERIFY_TOKEN) {
      return reply.type("text/plain").send(q["hub.challenge"]);
    }
    return reply.code(403).send();
  });

  app.post("/webhooks/whatsapp", async (req, reply) => {
    const { raw, json } = req.body as { raw: Buffer; json: unknown };
    if (config.WA_APP_SECRET) {
      if (!verifySignature(raw, req.headers["x-hub-signature-256"] as string | undefined, config.WA_APP_SECRET)) {
        req.log.warn("assinatura do webhook invalida");
        return reply.code(401).send();
      }
    } else {
      req.log.warn("WA_APP_SECRET vazio: assinatura do webhook NAO conferida (aceitavel so em desenvolvimento)");
    }
    for (const st of parseStatuses(json)) {
      const fields = { wamid: st.wamid, status: st.status, errors: st.errors };
      if (st.status === "failed") req.log.error(fields, "falha na entrega da mensagem");
      else req.log.info(fields, "status de entrega");
    }
    for (const msg of parseWebhook(json)) {
      const tenant = await getTenantByPhoneNumberId(db, msg.phoneNumberId);
      if (!tenant) {
        req.log.warn({ phoneNumberId: msg.phoneNumberId }, "mensagem para numero sem cliente cadastrado");
        continue;
      }
      const r = await ingestInbound(db, tenant, msg, config.REPLY_DEBOUNCE_MS);
      req.log.info({ tenant: tenant.slug, conversation: r.conversationId, duplicate: r.duplicate }, "mensagem recebida");
    }
    return reply.code(200).send();
  });

  app.post("/webhooks/twilio", async (req, reply) => {
    if (!twilioOk(req)) {
      req.log.warn("assinatura do Twilio invalida");
      return reply.code(403).send();
    }
    const msg = parseTwilioInbound((req.body ?? {}) as Record<string, string>);
    if (msg) {
      const tenant = await getTenantByTwilioFrom(db, msg.phoneNumberId);
      if (!tenant) {
        req.log.warn({ to: msg.phoneNumberId }, "mensagem do Twilio para numero sem cliente cadastrado");
      } else {
        const r = await ingestInbound(db, tenant, msg, config.REPLY_DEBOUNCE_MS);
        req.log.info({ tenant: tenant.slug, conversation: r.conversationId, duplicate: r.duplicate }, "mensagem recebida (twilio)");
      }
    }
    // Resposta vazia em TwiML: a resposta do bot sai depois, pela API, quando o worker processar.
    return reply.type("text/xml").send("<Response></Response>");
  });

  app.post("/webhooks/twilio/status", async (req, reply) => {
    if (!twilioOk(req)) return reply.code(403).send();
    const p = (req.body ?? {}) as Record<string, string>;
    const fields = { sid: p.MessageSid, status: p.MessageStatus, errorCode: p.ErrorCode, errorMessage: p.ErrorMessage };
    if (p.MessageStatus === "failed" || p.MessageStatus === "undelivered") req.log.error(fields, "falha na entrega da mensagem (twilio)");
    else req.log.info(fields, "status de entrega (twilio)");
    return reply.code(204).send();
  });

  // ---- Admin (protegido por token ate existir o painel Opus Control) ----
  app.register(async (admin) => {
    admin.addHook("onRequest", async (req, reply) => {
      if (!config.ADMIN_TOKEN || req.headers.authorization !== `Bearer ${config.ADMIN_TOKEN}`) {
        return reply.code(401).send({ error: "nao autorizado" });
      }
    });

    // ---- Ficha do cliente (o formulario do /interno usa estas rotas) ----
    // Formato da ficha em JSON Schema, para montar e validar o formulario do lado de la.
    admin.get("/admin/ficha/schema", async () => z.toJSONSchema(tenantFileSchema, { io: "input" }));

    admin.get("/admin/fichas/:slug", async (req, reply) => {
      const file = await readTenantFile(db, (req.params as { slug: string }).slug);
      return file ?? reply.code(404).send({ error: "cliente nao encontrado" });
    });

    // Cria ou atualiza. Cliente gravado por aqui NAO deve estar em SEED_TENANTS, senao o deploy sobrescreve com o arquivo.
    admin.put("/admin/fichas/:slug", async (req, reply) => {
      const parsed = tenantFileSchema.safeParse(jsonOf(req.body));
      if (!parsed.success) {
        return reply.code(400).send({ error: "ficha invalida", issues: parsed.error.issues.map((i) => ({ campo: i.path.join("."), erro: i.message })) });
      }
      if (parsed.data.slug !== (req.params as { slug: string }).slug) return reply.code(400).send({ error: "slug do corpo diferente da URL" });
      try {
        const id = await upsertTenant(db, parsed.data);
        return { ok: true, id };
      } catch (e: any) {
        if (e?.code === "23505") return reply.code(409).send({ error: "numero do WhatsApp ja usado por outro cliente" });
        throw e;
      }
    });

    admin.get("/admin/tenants", async () => {
      const r = await db.query("SELECT tenant.id::int AS id, tenant.slug, tenant.name FROM tenant WHERE tenant.active ORDER BY tenant.name");
      return r.rows;
    });

    admin.get("/admin/tenants/:id/report", async (req) => {
      const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
      const q = z.object({ from: z.string().optional(), to: z.string().optional() }).parse(req.query);
      const to = q.to ? new Date(q.to) : new Date();
      const from = q.from ? new Date(q.from) : new Date(to.getTime() - 30 * 86400_000);
      return tenantReport(db, await getTenant(db, id), from, to);
    });

    admin.get("/admin/tenants/:id/conversations", async (req) => {
      const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
      const { status } = z.object({ status: z.enum(["bot", "humano", "encerrada"]).optional() }).parse(req.query);
      const r = await db.query(
        `SELECT conversation.id, conversation.status, conversation.handoff_reason, conversation.started_at,
                conversation.last_inbound_at, lead.wa_id, COALESCE(lead.name, lead.profile_name) AS lead_name, lead.status AS lead_status
           FROM conversation JOIN lead ON lead.id = conversation.lead_id
          WHERE conversation.tenant_id = $1 AND ($2::text IS NULL OR conversation.status = $2)
          ORDER BY conversation.last_inbound_at DESC LIMIT 100`,
        [id, status ?? null],
      );
      return r.rows;
    });

    admin.get("/admin/conversations/:id/messages", async (req) => {
      const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
      const r = await db.query(
        `SELECT message.direction, message.sender, message.type, message.body, message.created_at
           FROM message WHERE message.conversation_id = $1 ORDER BY message.created_at, message.id`,
        [id],
      );
      return r.rows;
    });

    // Humano responde pela API: a conversa fica com o humano e o bot para.
    admin.post("/admin/conversations/:id/reply", async (req) => {
      const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
      const { text } = z.object({ text: z.string().min(1) }).parse(jsonOf(req.body));
      const r = await db.query(
        `UPDATE conversation SET status = 'humano', handoff_at = now(), reply_due_at = NULL,
                handoff_reason = COALESCE(conversation.handoff_reason, 'humano assumiu')
          WHERE conversation.id = $1
          RETURNING conversation.tenant_id::int AS tenant_id,
                    (SELECT lead.wa_id FROM lead WHERE lead.id = conversation.lead_id) AS wa_id`,
        [id],
      );
      if (!r.rowCount) return { ok: false, error: "conversa nao encontrada" };
      const tenant = await getTenant(db, r.rows[0].tenant_id);
      try {
        await sendOutbound(db, channelFor(tenant), tenant.id, id, r.rows[0].wa_id, text, "humano");
      } catch (err) {
        // Caso comum: passou de 24 h desde a ultima mensagem do cliente e a Meta so aceita modelo aprovado.
        req.log.error({ err }, "falha ao enviar resposta do atendente");
        return { ok: false, error: (err as Error).message };
      }
      return { ok: true };
    });

    // Simulador: entra como mensagem de WhatsApp de um contato "sim...", passa pelo mesmo worker e modelo real,
    // e a resposta fica so no banco. Com wait=true espera a resposta do bot (ate 60 s).
    admin.post("/admin/tenants/:id/simulate", async (req) => {
      const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
      const body = z
        .object({ from: z.string().regex(/^[a-z0-9-]{1,30}$/).default("1"), text: z.string().min(1).max(2000), wait: z.boolean().default(true) })
        .parse(jsonOf(req.body));
      const tenant = await getTenant(db, id);
      const waId = `${SIM_PREFIX}-${body.from}`;
      const sentAt = new Date();
      const r = await ingestInbound(
        db, tenant,
        { phoneNumberId: tenant.wa_phone_number_id ?? "", waId, profileName: `Simulador ${body.from}`, wamid: `${SIM_PREFIX}-${randomUUID()}`, timestamp: sentAt, type: "text", text: body.text },
        0,
      );
      if (!body.wait) return { conversationId: r.conversationId, replies: [] };
      const deadline = Date.now() + 60_000;
      while (Date.now() < deadline) {
        await new Promise((res) => setTimeout(res, 500));
        const pending = await db.query(
          `SELECT count(*)::int AS n FROM message
            WHERE message.conversation_id = $1 AND message.direction = 'in' AND NOT message.handled`,
          [r.conversationId],
        );
        if (pending.rows[0].n === 0) break;
      }
      const out = await db.query(
        `SELECT message.sender, message.body FROM message
          WHERE message.conversation_id = $1 AND message.direction = 'out' AND message.created_at >= $2
          ORDER BY message.created_at, message.id`,
        [r.conversationId, sentAt],
      );
      const conv = await db.query("SELECT conversation.status FROM conversation WHERE conversation.id = $1", [r.conversationId]);
      return { conversationId: r.conversationId, status: conv.rows[0]?.status, replies: out.rows };
    });

    // Devolve ao bot todas as conversas do cliente que estao com humano (util em teste, depois de um erro).
    admin.post("/admin/tenants/:id/release-all", async (req) => {
      const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
      const r = await db.query(
        "UPDATE conversation SET status = 'bot' WHERE conversation.tenant_id = $1 AND conversation.status = 'humano'",
        [id],
      );
      return { ok: true, released: r.rowCount ?? 0 };
    });

    // Devolve a conversa ao bot.
    admin.post("/admin/conversations/:id/release", async (req) => {
      const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
      await db.query("UPDATE conversation SET status = 'bot' WHERE conversation.id = $1 AND conversation.status = 'humano'", [id]);
      return { ok: true };
    });

    // Teste: antecipa o proximo follow-up agendado da conversa para agora.
    admin.post("/admin/conversations/:id/followup-now", async (req) => {
      const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
      const r = await db.query(
        `UPDATE conversation SET followup_due_at = now()
          WHERE conversation.id = $1 AND conversation.followup_due_at IS NOT NULL
          RETURNING conversation.followup_step AS step`,
        [id],
      );
      return { ok: true, scheduled: r.rowCount === 1, step: r.rows[0]?.step ?? null };
    });
  });

  return app;
}
