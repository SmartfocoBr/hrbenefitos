// Autenticação e autorização compartilhadas pelas edge functions.
// Estas funções usam a chave de serviço do Supabase (que ignora o RLS),
// então cada uma precisa confirmar QUEM está chamando antes de agir.
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

export type Caller =
  | { kind: "service" }
  | { kind: "user"; userId: string; client: SupabaseClient };

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Identifica quem chamou a função:
 * - "service": chamada interna de outra edge function, com a chave de serviço;
 * - "user": usuário logado (token de sessão válido).
 * Retorna null quando não há credencial válida (inclusive a chave anônima).
 */
export async function getCaller(req: Request): Promise<Caller | null> {
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return null;
  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) return null;

  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (serviceKey && constantTimeEqual(token, serviceKey)) return { kind: "service" };

  const client = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data, error } = await client.auth.getUser(token);
  if (error || !data?.user) return null;
  return { kind: "user", userId: data.user.id, client };
}

/** true se quem chamou pode administrar a empresa (tenant) informada. */
export async function canManageTenant(
  caller: Caller,
  tenantId: string | null | undefined,
): Promise<boolean> {
  if (caller.kind === "service") return true;
  if (!tenantId) return false;
  const { data, error } = await caller.client.rpc("is_company_admin", { check_company_id: tenantId });
  return !error && data === true;
}

/** Resposta padrão para 401 (sem login) e 403 (sem permissão). */
export function deny(status: 401 | 403, corsHeaders: Record<string, string>): Response {
  const error = status === 401 ? "Não autorizado." : "Acesso negado.";
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
