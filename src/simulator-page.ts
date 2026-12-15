/** Pagina unica do simulador. Sem build nem dependencia: o token de admin fica so no localStorage do navegador. */
export const SIMULATOR_HTML = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Simulador | Opus Agents</title>
<style>
  *{box-sizing:border-box} body{margin:0;font:15px system-ui,sans-serif;background:#efeae2;height:100dvh;display:flex;flex-direction:column}
  header{background:#075e54;color:#fff;padding:10px 12px;display:flex;gap:8px;flex-wrap:wrap;align-items:center}
  header input{padding:6px;border-radius:6px;border:0;font:inherit} header button{padding:6px 10px;border-radius:6px;border:0;cursor:pointer}
  #log{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:6px}
  .m{max-width:80%;padding:8px 10px;border-radius:8px;white-space:pre-wrap;box-shadow:0 1px 1px #0002}
  .in{align-self:flex-end;background:#d9fdd3} .out{align-self:flex-start;background:#fff} .sys{align-self:center;background:#fff8c5;font-size:13px}
  form{display:flex;gap:8px;padding:10px;background:#f0f2f5} form textarea{flex:1;resize:none;padding:8px;border-radius:8px;border:1px solid #ccc;font:inherit}
  form button{padding:0 16px;border:0;border-radius:8px;background:#00a884;color:#fff;font:inherit;cursor:pointer} form button:disabled{opacity:.5}
</style></head><body>
<header>
  <strong>Simulador</strong>
  <input id="token" type="password" placeholder="ADMIN_TOKEN" size="14">
  <input id="tenant" type="number" value="1" min="1" style="width:60px" title="id do cliente">
  <button id="nova" type="button">Nova conversa</button>
  <button id="liberar" type="button" title="Tira do humano todas as conversas deste cliente, inclusive as do WhatsApp">Devolver tudo ao bot</button>
  <button id="abrirRoteiro" type="button" title="Roda uma lista de perguntas, cada bloco numa conversa nova">Roteiro de validacao</button>
</header>
<div id="roteiro" hidden style="padding:10px;background:#fff;border-bottom:1px solid #ddd">
  <div style="font-size:13px;margin-bottom:6px">Uma mensagem por linha. Linha em branco separa conversas (cada bloco vira um cliente novo). Use as perguntas reais do cliente e algumas pegadinhas.</div>
  <textarea id="rt" rows="8" style="width:100%;font:13px monospace">quanto custa o corte?
e a barba?

tem horario amanha de manha?

voces fazem luzes?

quero falar com uma pessoa

me ajuda a fazer meu trabalho de escola</textarea>
  <button id="rodar" type="button" style="margin-top:6px;padding:6px 12px">Rodar roteiro</button> <span id="rstatus" style="font-size:13px"></span>
</div>
<div id="log"></div>
<form id="f"><textarea id="t" rows="2" placeholder="Escreva como se fosse o cliente no WhatsApp"></textarea><button id="b">Enviar</button></form>
<script>
const $ = (id) => document.getElementById(id);
$("token").value = localStorage.getItem("opus_admin_token") || "";
$("token").onchange = () => localStorage.setItem("opus_admin_token", $("token").value.trim());
let from = sessionStorage.getItem("opus_sim_from") || newFrom();
function newFrom(){ const f = Date.now().toString(36); sessionStorage.setItem("opus_sim_from", f); return f; }
function add(cls, text){ const d = document.createElement("div"); d.className = "m " + cls; d.textContent = text; $("log").append(d); d.scrollIntoView(); }
$("nova").onclick = () => { from = newFrom(); $("log").innerHTML = ""; add("sys", "Nova conversa (contato sim-" + from + ")"); };
$("liberar").onclick = async () => {
  const res = await fetch("/admin/tenants/" + $("tenant").value + "/release-all", { method: "POST", headers: { authorization: "Bearer " + $("token").value.trim() } });
  add("sys", res.ok ? "Conversas devolvidas ao bot: " + (await res.json()).released : "Falhou (" + res.status + ")");
};
$("abrirRoteiro").onclick = () => { $("roteiro").hidden = !$("roteiro").hidden; };
async function simulate(fromId, text){
  const res = await fetch("/admin/tenants/" + $("tenant").value + "/simulate", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + $("token").value.trim() },
    body: JSON.stringify({ from: fromId, text }),
  });
  if (!res.ok) throw new Error(res.status === 401 ? "token invalido" : "erro " + res.status + ": " + (await res.text()));
  return res.json();
}
$("rodar").onclick = async () => {
  const blocks = $("rt").value.split(/\\n\\s*\\n/).map((b) => b.split("\\n").map((l) => l.trim()).filter(Boolean)).filter((b) => b.length);
  $("rodar").disabled = true; $("log").innerHTML = "";
  try {
    for (const [i, block] of blocks.entries()) {
      const f = "rt" + Date.now().toString(36) + i;
      add("sys", "Conversa " + (i + 1) + " de " + blocks.length);
      $("rstatus").textContent = "rodando conversa " + (i + 1) + " de " + blocks.length + "...";
      for (const text of block) {
        add("in", text);
        const data = await simulate(f, text);
        for (const r of data.replies) add("out", (r.sender === "humano" ? "[humano] " : "") + r.body);
        if (data.status === "humano") { add("sys", "transferida para humano"); break; }
      }
    }
    $("rstatus").textContent = "pronto: leia as respostas e corrija a ficha onde errou";
  } catch (err) { $("rstatus").textContent = "parou: " + err.message; }
  finally { $("rodar").disabled = false; }
};
$("t").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("f").requestSubmit(); } });
$("f").onsubmit = async (e) => {
  e.preventDefault();
  const text = $("t").value.trim(); if (!text) return;
  $("t").value = ""; add("in", text); $("b").disabled = true;
  const t0 = performance.now();
  try {
    const res = await fetch("/admin/tenants/" + $("tenant").value + "/simulate", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + $("token").value.trim() },
      body: JSON.stringify({ from, text }),
    });
    if (res.status === 401) { add("sys", "Token invalido. Copie o ADMIN_TOKEN do painel do Render."); return; }
    const data = await res.json();
    if (!res.ok) { add("sys", "Erro: " + JSON.stringify(data)); return; }
    for (const r of data.replies) add("out", (r.sender === "humano" ? "[humano] " : "") + r.body);
    if (!data.replies.length) add("sys", "Sem resposta do bot (conversa em: " + data.status + ")");
    add("sys", ((performance.now() - t0) / 1000).toFixed(1) + " s" + (data.status === "humano" ? " · transferida para humano" : ""));
  } catch (err) { add("sys", "Falha de rede: " + err); }
  finally { $("b").disabled = false; $("t").focus(); }
};
</script></body></html>`;
