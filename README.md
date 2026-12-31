# ProjetoRPG — Plataforma Web para RPG de Mesa

Aplicação web responsiva (PC e mobile) para RPG de mesa presencial e online, com **Ficha Digital D&D 5e**, **Importador/Editor de PDF**, **Criador de Tokens**, **Mapa Tático Interativo (normal, expandido e projeção dedicada)**, **Escudo do Mestre**, **Tema Automático Claro (Branco + Vermelho) / Escuro (Cinza Escuro + Azul)** e **sincronização em tempo real com Supabase (Postgres + Storage + Realtime)** — funcionando 100% na **Vercel** sem precisar de servidor Node.js separado.

---

## Configuração do Supabase (100% Online na Vercel)

### 1. Criar o projeto e aplicar o schema SQL
1. Crie um projeto gratuito em [supabase.com](https://supabase.com).
2. No painel do projeto, abra **SQL Editor** e cole o conteúdo completo de [`supabase/schema.sql`](./supabase/schema.sql).
3. Execute o script. Ele cria automaticamente (de forma idempotente):
   - Tabelas `profiles`, `campaigns`, `sessions`, `characters`, `monsters`, `maps` e `rulebooks` com **RLS ativo por usuário (`auth.uid()`)** e trigger automático de criação de perfil no cadastro;
   - **Autenticação Supabase Auth** com rotas protegidas (`/`, `/construtor`, `/personagens/:id`, `/jogador`, `/sessao`, `/mestre`) e tela de login/cadastro/recuperação em `/login`;
   - Funções RPC `SECURITY DEFINER` (`create_table_session`, `join_table_session`, `validate_gm_token`, `end_table_session`, `remove_character_as_gm`, `delete_campaign_complete`) que protegem `sessions.gm_token` contra leitura anônima;
   - Publicação `supabase_realtime` para sincronização ao vivo;
   - Bucket `mesaviva-files` no **Supabase Storage** (pastas `avatars/`, `tokens/`, `maps/`, `sheets/`, `pdfs/` — zero Base64 no banco).

### 2. Configurar as variáveis de ambiente
Copie `.env.example` para `.env` (em desenvolvimento local) e cadastre as mesmas variáveis em **Vercel → Project Settings → Environment Variables**:

```env
VITE_SUPABASE_URL=https://SEU-PROJETO.supabase.co
VITE_SUPABASE_ANON_KEY=sua-chave-publica-anon-ou-publishable
```

> **Modo Offline:** Caso as variáveis não estejam configuradas ou o dispositivo fique sem internet, o ProjetoRPG continua funcionando localmente via `IndexedDB` + `localStorage` e sincroniza automaticamente ao conectar em uma sessão.

---

## Rodando Localmente

```bash
npm install
npm run dev:client
```

- Frontend (Vite com `--host`): `http://localhost:5173` (acessível também pelo celular na mesma rede).

---

## Deploy na Vercel

1. Importe este repositório na Vercel (`vercel.json` já configura o build Vite e o rewrite SPA para `/index.html`).
2. Adicione `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` nas **Environment Variables** da Vercel.
3. Faça o deploy — PCs e celulares em qualquer rede podem criar mesas como Mestre ou entrar com o código da sala (`K7P-4M9`) e QR Code.
