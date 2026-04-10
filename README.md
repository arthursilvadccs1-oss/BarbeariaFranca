# BARBEARIA FRANÇA

Sistema de barbearia com:

- site publico para agendamento
- painel admin com login
- edicao, cancelamento e reativacao de reservas
- integracao com WhatsApp da barbearia
- backend pronto para PostgreSQL na VertraCloud
- fallback local em SQLite para desenvolvimento

## Arquivos principais

- `index.html`: site publico
- `script.js`: logica do agendamento publico
- `admin.html`: painel administrativo
- `admin.js`: logica do painel admin
- `server.js`: backend HTTP e API
- `vertracloud.config`: configuracao de deploy da VertraCloud
- `.env.example`: exemplo de variaveis de ambiente

## Como rodar localmente

Instale as dependencias:

```powershell
npm.cmd install
```

Depois inicie o servidor:

```powershell
node server.js
```

Acesse:

- Site publico: `http://localhost:3000`
- Painel admin: `http://localhost:3000/admin`

## Senha local do painel

Sem configurar nada, em ambiente local a senha padrao e:

```text
monarca123
```

Se quiser trocar localmente:

```powershell
$env:ADMIN_PASSWORD="sua-senha-forte"
node server.js
```

## Como ver tudo no painel admin

1. Abra `http://localhost:3000/admin`
2. Entre com a senha administrativa
3. Veja os indicadores do topo:
   - agendamentos futuros ativos
   - reservas de hoje
   - cancelamentos
   - proximo horario confirmado
4. Use os filtros por status, data ou busca
5. Na tabela:
   - `Editar` altera nome, telefone, servico, data, horario e observacoes
   - `Cancelar` muda o status sem apagar historico
   - `Reativar` devolve o horario para a agenda ativa se ele ainda for valido

## Como subir na VertraCloud

### 1. Suba o projeto para o GitHub

Envie esta pasta para um repositorio.

### 2. Crie o banco PostgreSQL

Na VertraCloud:

1. Clique em `New Project`
2. Escolha `Database`
3. Selecione `PostgreSQL 17`
4. Finalize a criacao
5. Copie os dados de conexao do banco

Monte ou copie a `DATABASE_URL` no formato:

```text
postgresql://USER:PASSWORD@HOST:PORT/DATABASE?sslmode=require
```

### 3. Crie a aplicacao

Na VertraCloud:

1. Clique em `New Project`
2. Escolha `Application`
3. Conecte pelo GitHub ou envie ZIP
4. Use os dados do arquivo `vertracloud.config`

O projeto ja esta preparado com:

```text
MAIN=server.js
START=npm start
VERSION=recommended
MEMORY=512
AUTORESTART=true
```

### 4. Configure as variaveis de ambiente da app

Adicione estas variaveis na aplicacao:

- `DATABASE_URL`
- `ADMIN_PASSWORD`
- `NODE_ENV=production`

Voce pode usar o arquivo `.env.example` como referencia.

### 5. Publicacao

Depois do deploy:

- Site publico: `https://seu-subdominio...`
- Painel admin: `https://seu-subdominio.../admin`

## Como o banco funciona

- Na VertraCloud, a app vai usar PostgreSQL automaticamente quando `DATABASE_URL` estiver configurada
- Em ambiente local, se `DATABASE_URL` nao estiver definida, o sistema usa SQLite local para facilitar testes
- O painel mostra o tipo de banco ativo no status da conexao

## Observacoes importantes

- Em producao, defina sempre `ADMIN_PASSWORD`
- Em producao, use sempre `DATABASE_URL`
- Nao publique com a senha padrao local
- O arquivo `barbershop.sqlite` e apenas fallback local
