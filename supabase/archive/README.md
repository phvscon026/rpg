# Arquivo — patches históricos (NÃO EXECUTAR)

Os arquivos desta pasta são patches SQL antigos do MesaViva RPG, mantidos
apenas como histórico. Eles foram **substituídos** por:

- `supabase/schema.sql` — schema mestre completo e idempotente;
- `supabase/sync_all.sql` — sincronização total 100% idempotente, pronta para
  rodar do início ao fim no SQL Editor do Supabase em um banco já populado.

## Por que foram arquivados

Cada patch redefinia as mesmas funções com assinaturas/corpos potencialmente
divergentes (variantes `uuid` vs `text`, políticas duplicadas, a função
deprecada `set_live_campaign_map`). Executá-los fora de ordem podia:

1. recriar overloads antigos e provocar o erro
   `Could not find the function ... in the schema cache` no PostgREST;
2. abortar no meio de um banco populado (erros de dependência em
   `DROP FUNCTION`), deixando o banco em estado parcial;
3. regravar políticas/GRANTs mais permissivos que os atuais.

Tudo o que estes patches faziam está consolidado, corrigido e coberto por
`sync_all.sql` (que inclui a varredura mestra de overloads via `pg_proc`,
`SET search_path = public[, extensions], pg_temp` em todas as funções
SECURITY DEFINER, GRANTs explícitos por RPC, políticas RLS/Storage limpas,
REPLICA IDENTITY FULL e `NOTIFY pgrst, 'reload schema'` ao final).

## Conteúdo arquivado (histórico)

| Arquivo | Conteúdo original |
|---|---|
| `patch_map_rpcs.sql` | RPCs de mapa + helper de autorização (variantes uuid/text) |
| `fix_live_map_rpc.sql` | Correção da RPC de mapa ao vivo (`set_live_campaign_map`, deprecada) |
| `fix_delete_map_rpc.sql` | Correção da RPC de exclusão de mapa |
| `patch_auto_maps.sql` | Mapa ativo automático + políticas de projeção/storage |
| `patch_fix_permissions.sql` | Helpers de sessão + políticas + storage |
| `patch_remove_pdfs.sql` | `delete_session_rulebook` + REPLICA IDENTITY de rulebooks |
| `patch_player_tokens.sql` | `upsert_player_token` / `delete_player_token` |

**Nunca execute estes arquivos contra um banco existente.** Use somente
`supabase/sync_all.sql`.