/**
 * Painel de atendimento humano. Pagina unica sem build: lista conversas, mostra mensagens,
 * responde como humano (a conversa sai do bot) e devolve ao bot. Usa as rotas /admin com o ADMIN_TOKEN.
 * Provisorio ate existir o Opus Control; quando houver mais de um atendente, trocar o token unico por login.
 */
export const PANEL_HTML = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Painel | Opus Agents</title>
<style>
  *{box-sizing:border-box} body{margin:0;font:14px system-ui,sans-serif;height:100dvh;display:flex;flex-direction:column;background:#f0f2f5}
  header{background:#075e54;color:#fff;padding:8px 12px;display:flex;gap:8px;flex-wrap:wrap;align-items:center}
  header input,header select,header button{padding:6px;border-radius:6px;border:0;font:inherit}
  main{flex:1;display:flex;min-height:0}
  #lista{width:320px;max-width:40%;overflow-y:auto;background:#fff;border-right:1px solid #ddd}
  .conv{padding:10px 12px;border-bottom:1px solid #eee;cursor:pointer} .conv:hover,.conv.sel{background:#f5f6f6}
  .conv b{display:block} .conv small{color:#667}
  .tag{display:inline-block;font-size:11px;padding:1px 6px;border-radius:8px;margin-left:4px;vertical-align:middle}
  .humano{background:#ffe2c5;color:#8a4b00} .bot{background:#d9fdd3;color:#1d5e17} .encerrada{background:#eee;color:#555}
  #chat{flex:1;display:flex;flex-direction:column;min-width:0;background:#efeae2}
  #topo{padding:10px 12px;background:#f0f2f5;border-bottom:1px solid #ddd;display:flex;gap:8px;align-items:center}
  #topo span{flex:1} #topo button{padding:6px 10px;border:0;border-radius:6px;cursor:pointer}
  #msgs{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:6px}
  .m{max-width:75%;padding:7px 10px;border-radius:8px;white-space:pre-wrap;box-shadow:0 1px 1px #0002}
  .in{align-self:flex-start;background:#fff} .out{align-self:flex-end;background:#d9fdd3} .out.h{background:#cfe9ff}
  .m small{display:block;color:#667;font-size:11px;margin-top:2px}
  form{display:flex;gap:8px;padding:10px;background:#f0f2f5} form textarea{flex:1;resize:none;padding:8px;border-radius:8px;border:1px solid #ccc;font:inherit}
  form button{padding:0 16px;border:0;border-radius:8px;background:#00a884;color:#fff;font:inherit;cursor:pointer}
  #vazio{margin:auto;color:#667}
</style></head><body>
<header>
  <strong>Atendimento</strong>
  <input id="token" type="password" placeholder="ADMIN_TOKEN" size="14">
  <select id="tenant"></select>
  <select id="filtro"><option value="humano">Precisam de humano</option><option value="">Todas</option></select>
</header>
<main>
  <div id="lista"></div>
  <div id="chat"><div id="vazio">Escolha uma conversa</div></div>
</main>
<script>
const $ = (id) => document.getElementById(id);
$("token").value = localStorage.getItem("opus_admin_token") || "";
let atual = null;
const api = async (path, opts = {}) => {
  const res = await fetch(path, { ...opts, headers: { authorization: "Bearer " + $("token").value.trim(), ...(opts.body ? { "content-type": "application/json" } : {}) } });
  if (res.status === 401) throw new Error("token");
  return res.json();
};
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const hora = (d) => new Date(d).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

async function carregarClientes() {
  try {
    const ts = await api("/admin/tenants");
    $("tenant").innerHTML = ts.map((t) => '<option value="' + t.id + '">' + esc(t.name) + "</option>").join("");
    const salvo = localStorage.getItem("opus_tenant"); if (salvo) $("tenant").value = salvo;
    await carregarLista();
  } catch (e) { $("lista").innerHTML = '<p style="padding:12px">Cole o ADMIN_TOKEN (está no Render) no campo lá em cima.</p>'; }
}
async function carregarLista() {
  if (!$("tenant").value) return;
  const st = $("filtro").value;
  const cs = await api("/admin/tenants/" + $("tenant").value + "/conversations" + (st ? "?status=" + st : ""));
  $("lista").innerHTML = cs.length ? cs.map((c) =>
    '<div class="conv' + (atual && atual.id === c.id ? " sel" : "") + '" data-id="' + c.id + '">' +
    "<b>" + esc(c.lead_name || "+" + c.wa_id) + '<span class="tag ' + c.status + '">' + c.status + "</span></b>" +
    "<small>" + hora(c.last_inbound_at) + (c.handoff_reason ? " · " + esc(c.handoff_reason) : "") + "</small></div>").join("")
    : '<p style="padding:12px;color:#667">Nenhuma conversa aqui.</p>';
  for (const el of document.querySelectorAll(".conv")) el.onclick = () => abrir(cs.find((c) => c.id === Number(el.dataset.id)));
}
async function abrir(c) {
  atual = c;
  $("chat").innerHTML = '<div id="topo"><span><b>' + esc(c.lead_name || "+" + c.wa_id) + "</b> +" + esc(c.wa_id) + '</span><button id="devolver">Devolver ao bot</button></div><div id="msgs"></div>' +
    '<form id="f"><textarea id="t" rows="2" placeholder="Responder como atendente (o bot para nesta conversa)"></textarea><button>Enviar</button></form>';
  $("devolver").onclick = async () => { await api("/admin/conversations/" + c.id + "/release", { method: "POST" }); await carregarLista(); };
  $("t").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("f").requestSubmit(); } });
  $("f").onsubmit = async (e) => {
    e.preventDefault(); const text = $("t").value.trim(); if (!text) return;
    $("t").value = "";
    const r = await api("/admin/conversations/" + c.id + "/reply", { method: "POST", body: JSON.stringify({ text }) });
    if (!r.ok) alert("Não enviou: " + (r.error || "erro"));
    await carregarMsgs(); await carregarLista();
  };
  await carregarMsgs(); await carregarLista();
}
async function carregarMsgs() {
  if (!atual || !$("msgs")) return;
  const ms = await api("/admin/conversations/" + atual.id + "/messages");
  const box = $("msgs"); const noFim = box.scrollTop + box.clientHeight >= box.scrollHeight - 30;
  box.innerHTML = ms.map((m) => '<div class="m ' + m.direction + (m.sender === "humano" ? " h" : "") + '">' + esc(m.body) +
    "<small>" + (m.direction === "out" ? (m.sender === "humano" ? "atendente" : "bot") + " · " : "") + hora(m.created_at) + "</small></div>").join("");
  if (noFim) box.scrollTop = box.scrollHeight;
}
$("token").onchange = () => { localStorage.setItem("opus_admin_token", $("token").value.trim()); carregarClientes(); };
$("tenant").onchange = () => { localStorage.setItem("opus_tenant", $("tenant").value); atual = null; carregarLista(); };
$("filtro").onchange = carregarLista;
carregarClientes();
setInterval(() => { carregarLista().catch(() => {}); carregarMsgs().catch(() => {}); }, 10000);
</script></body></html>`;
