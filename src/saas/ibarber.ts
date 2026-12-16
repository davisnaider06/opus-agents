/**
 * Cliente HTTP da API de integracao do iBarber (/api/integracoes/opus no backend dele).
 * So leitura: a Stella consulta agenda, faturamento e servicos para responder o dono no chat
 * e para importar servicos e equipe para a ficha. Nada aqui grava no iBarber.
 */
export interface IbarberOptions {
  company: { id: string; name: string; slug: string };
  professionals: Array<{ id: string; name: string }>;
  services: Array<{ id: string; name: string; duration_minutes: number; price: number }>;
}

export interface IbarberApi {
  opcoes(companyId: string): Promise<IbarberOptions>;
  agenda(companyId: string, data: string): Promise<unknown>;
  faturamento(companyId: string, de: string, ate: string): Promise<unknown>;
}

export class IbarberError extends Error {}

export function ibarberApi(baseUrl: string, key: string, fetchImpl: typeof fetch = fetch): IbarberApi {
  const base = baseUrl.replace(/\/+$/, "");
  const get = async <T>(companyId: string, path: string, query: Record<string, string> = {}): Promise<T> => {
    const qs = new URLSearchParams(query).toString();
    const url = `${base}/api/integracoes/opus/empresas/${encodeURIComponent(companyId)}/${path}${qs ? `?${qs}` : ""}`;
    let res: Response;
    try {
      res = await fetchImpl(url, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
    } catch (err) {
      throw new IbarberError(`iBarber fora do ar ou lento (${(err as Error).message})`);
    }
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new IbarberError(`iBarber respondeu ${res.status}: ${body?.error ?? "sem detalhe"}`);
    return body as T;
  };
  return {
    opcoes: (companyId) => get<IbarberOptions>(companyId, "opcoes"),
    agenda: (companyId, data) => get(companyId, "agenda", { data }),
    faturamento: (companyId, de, ate) => get(companyId, "faturamento", { de, ate }),
  };
}
