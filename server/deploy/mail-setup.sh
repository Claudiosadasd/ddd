#!/usr/bin/env bash
# Configura o envio do código de confirmação por email (Brevo). Corre na VPS: bash deploy/mail-setup.sh
# A chave é pedida em modo escondido e fica só na base de dados (tabela app_secrets). Não a partilhes no chat.
set -euo pipefail
read -rsp "Chave API do Brevo (xkeysib-...): " KEY; echo
[ -n "$KEY" ] || { echo "Chave vazia."; exit 1; }
read -rp "Remetente verificado no Brevo [nao-responder@nexora-auto.com]: " SENDER
SENDER=${SENDER:-nao-responder@nexora-auto.com}
q() { printf '%s' "${1//\'/\'\'}"; }
sudo -u postgres psql -d nexora -v ON_ERROR_STOP=1 -X >/dev/null <<SQL
insert into app_secrets(k,v) values ('BREVO_API_KEY','$(q "$KEY")') on conflict (k) do update set v=excluded.v;
insert into app_secrets(k,v) values ('MAIL_SENDER','$(q "$SENDER")') on conflict (k) do update set v=excluded.v;
insert into app_secrets(k,v) values ('REQUIRE_EMAIL_CODE','1') on conflict (k) do update set v=excluded.v;
SQL
echo "Configurado: remetente $SENDER, confirmação por código ATIVA."
echo "Testa: cria uma conta nova no site e vê se chega o código de 4 dígitos."
