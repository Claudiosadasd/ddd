# Backend próprio da Nexora Auto Pro

Substitui o Supabase: PostgreSQL + API (`/rest/v1`, compatível com o cliente atual) + autenticação (`/auth/v1`) + funções (`/functions/v1/nexora-register`, `/functions/v1/admin-ai`), tudo na VPS.

- `schema.sql` – tabelas, RLS, funções e triggers.
- `server.js`, `lib/` – API/Auth em Node (dependências: `pg`, `bcryptjs`).
- `migrate/import.js` – importa um export do Supabase.
- `deploy/install.sh` – instala tudo na VPS (idempotente). `deploy/cutover.sh` – mudança definitiva (uma vez).
- `lib/stripe.js` – Stripe: checkout (`/functions/v1/stripe-checkout`), portal (`/functions/v1/stripe-portal`), webhook assinado (`/functions/v1/stripe-webhook`). `scripts/stripe-setup.js` guarda a chave, cria o webhook e testa (`echo sk_live_... | node scripts/stripe-setup.js`). `migrate/stripe.sql` – colunas/tabela Stripe. `deploy/update.sh` – atualiza a VPS a partir do GitHub.
- `test/run.js` – testes de ponta a ponta (`DATABASE_URL=... JWT_SECRET=... PORT=3100 node server.js` e depois `node test/run.js`; Stripe: `STRIPE_API_BASE=http://127.0.0.1:3199` no servidor e `node test/stripe.js`).

Segredos (chaves de email, WhatsApp, OpenAI) ficam na tabela `app_secrets` da base de dados ou em `/etc/nexora/env` — nunca neste repositório.
