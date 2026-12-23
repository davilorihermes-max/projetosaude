# Relatório de Simulação E2E no Ambiente de Staging — Projeto Saúde

## 1. Resumo Executivo e Escopo Auditado

Este relatório documenta os resultados objetivos da simulação ponta a ponta (E2E) executada em navegador real (`Google Chrome` headless via `puppeteer-core`) diretamente contra o ambiente web de staging do **Projeto Saúde (OmniHome Care)**:

- **URL de Staging Auditada:** `https://projetosaude-gamma.vercel.app`
- **Restrição de Segurança:** O domínio de produção `omnihomecare.vercel.app` é estritamente proibido e jamais foi acessado ou modificado durante esta simulação.
- **Bundle JavaScript Ativo em Staging:** `assets/index-DwoHAU1f.js`
- **Janela de Execução:** `2026-12-23T11:44:40.254Z` até `2026-12-23T11:46:15.107Z` (duração total: ~95 segundos, após limpeza prévia e com teardown verificado ao final)
- **Total de Passos Registrados:** 22 passos auditáveis em `docs/staging-simulation/trace.json`, cada um acompanhado de screenshot real em `docs/staging-simulation/screenshots/`
- **Perspectiva Adotada:** Profissionais da saúde na correria do atendimento domiciliar, com pouco tempo disponível para aprender interfaces complexas e baixa afinidade tecnológica.

### Cobertura Obrigatória (4 Personas × 5 Etapas)
A simulação percorreu em contextos isolados de navegador (`BrowserContext` distintos) as **4 personas canônicas**:
1. `gestor` — Gestor de Escala (`ADMIN`, conta determinística idempotente `sim.e2e.gestor@omnihome.med.br`)
2. `fisio_escala` — Fisioterapeuta atuando **simultaneamente** em escala criada pelo gestor e em atendimentos avulsos próprios (`Dr. Gabriel Vasconcellos Silva`, conta de seed `gabriel.vasconcellos@omnihome.med.br`)
3. `fisio_avulso` — Fisioterapeuta autônomo recém-cadastrado pelo fluxo público (`Simulador Fisio Avulso`, conta temporária removida ao final)
4. `secretaria` — Secretária operando em nome de profissionais (`sim.e2e.secretaria@omnihome.med.br`, `role: SECRETARY`, mais análise de fallback operacional)

E cobriu todas as **5 etapas canônicas** da jornada:
- `login` (Acesso / Autenticação / Autocadastro)
- `escala_gestor` (Criação e gestão de escalas mensais)
- `atendimento_avulso` (Criação e gestão de atendimentos avulsos fora de qualquer escala)
- `rotina_diaria` (Rota do Dia, check-in, conclusão, prontuário SOAP / voz e visualização mobile `390x844`)
- `fechamento_financeiro` (Fechamento mensal, soma conjunta, geração de PDF e exportação Excel `.xls`)

### Síntese dos Achados
- **8 bugs funcionais/estruturais/segurança identificados** (`BUG-01` a `BUG-08`), sendo **2 Críticos** (ausência completa do papel `SECRETARY` + autocadastro público permitindo `role: "ADMIN"`), **5 Altos** (silenciamento de erro HTTP 403/500 ao salvar paciente, atalho rápido quebrado/desalinhado no login, competência travada em Outubro/2026, prontuário salvo apenas em `localStorage`, disparo duplicado de `monthly-plan/commit`) e **1 Médio** (`POST /appointments` duplicado gerando `400` espúrio).
- **6 pontos de atrito e melhorias de UX propostos** (`UX-01` a `UX-06`) focados em clareza, redução de cliques e prevenção de erros para profissionais sem tempo.

---

## 2. Matriz de Execução por Persona e Etapa

| Persona | `login` | `escala_gestor` | `atendimento_avulso` | `rotina_diaria` | `fechamento_financeiro` |
|---|---|---|---|---|---|
| `gestor` | **ERRO / SUCESSO** (`gestor-login-01` SUCESSO, `gestor-login-02` **ERRO** 401 no atalho rápido Dr. Lucas Silveira, `gestor-login-03` SUCESSO) | **SUCESSO** (`gestor-escala_gestor-01`, `02`, `03` — 2 commits paralelos observados) | **SUCESSO** (`gestor-atendimento_avulso-01` — seletor multi-profissional liberado) | **SUCESSO** (`gestor-rotina_diaria-01` — visão consolidada da rota) | **SUCESSO** (`gestor-fechamento_financeiro-01` — abriu em 10/2026, validado em 12/2026) |
| `fisio_escala` | **SUCESSO** (`fisio_escala-login-01` — escopo restrito ao Care Team) | **SUCESSO** (`fisio_escala-escala_gestor-01` — visualiza apenas sua escala/pacientes) | **SUCESSO** (`fisio_escala-atendimento_avulso-01` c/ 1 HTTP 400 espúrio, `02` coexistência Escala + Avulso) | **SUCESSO** (`fisio_escala-rotina_diaria-01`, `02` SOAP local, `03` Mobile `390x844`) | **SUCESSO** (`fisio_escala-fechamento_financeiro-01` abriu em 10/2026 -> R$ 225,00 em 12/2026, `02` PDF + `.xls`) |
| `fisio_avulso` | **SUCESSO** (`fisio_avulso-login-01` — conta limpa isolada) | **SUCESSO** (`fisio_avulso-escala_gestor-01` — planejador isolado vazio) | **SUCESSO** (`fisio_avulso-atendimento_avulso-01` c/ 1 HTTP 400 espúrio) | **SUCESSO** (`fisio_avulso-rotina_diaria-01` — amostra + SOAP salvo localmente) | **SUCESSO** (`fisio_avulso-fechamento_financeiro-01` — sessão faturada em 12/2026 + tabela de preços) |
| `secretaria` | **BLOQUEIO** (`secretaria-login-01` — `SECRETARY` tratado como terapeuta sem ID) | **BLOQUEIO** (`secretaria-escala_gestor-01` — 0 pacientes/profissionais) | **ERRO** (`secretaria-atendimento_avulso-01` — HTTP 403 silenciado ao salvar paciente + 403 em `/evaluate`) | **BLOQUEIO** (`secretaria-rotina_diaria-01` — rota vazia sem delegação) | **BLOQUEIO** (`secretaria-fechamento_financeiro-01` — fallback fictício p/ Felipe Brandão + 4x HTTP 403) |

### Evidências Visuais por Persona e Etapa
- `gestor`: [`gestor_login_01.png`](staging-simulation/screenshots/gestor_login_01.png), [`gestor_login_02.png`](staging-simulation/screenshots/gestor_login_02.png), [`gestor_login_03.png`](staging-simulation/screenshots/gestor_login_03.png), [`gestor_escala_gestor_01.png`](staging-simulation/screenshots/gestor_escala_gestor_01.png), [`gestor_escala_gestor_02.png`](staging-simulation/screenshots/gestor_escala_gestor_02.png), [`gestor_escala_gestor_03.png`](staging-simulation/screenshots/gestor_escala_gestor_03.png), [`gestor_atendimento_avulso_01.png`](staging-simulation/screenshots/gestor_atendimento_avulso_01.png), [`gestor_rotina_diaria_01.png`](staging-simulation/screenshots/gestor_rotina_diaria_01.png), [`gestor_fechamento_financeiro_01.png`](staging-simulation/screenshots/gestor_fechamento_financeiro_01.png)
- `fisio_escala`: [`fisio_escala_login_01.png`](staging-simulation/screenshots/fisio_escala_login_01.png), [`fisio_escala_escala_gestor_01.png`](staging-simulation/screenshots/fisio_escala_escala_gestor_01.png), [`fisio_escala_atendimento_avulso_01.png`](staging-simulation/screenshots/fisio_escala_atendimento_avulso_01.png), [`fisio_escala_atendimento_avulso_02.png`](staging-simulation/screenshots/fisio_escala_atendimento_avulso_02.png), [`fisio_escala_rotina_diaria_01.png`](staging-simulation/screenshots/fisio_escala_rotina_diaria_01.png), [`fisio_escala_rotina_diaria_02.png`](staging-simulation/screenshots/fisio_escala_rotina_diaria_02.png), [`fisio_escala_rotina_diaria_03.png`](staging-simulation/screenshots/fisio_escala_rotina_diaria_03.png), [`fisio_escala_fechamento_financeiro_01.png`](staging-simulation/screenshots/fisio_escala_fechamento_financeiro_01.png), [`fisio_escala_fechamento_financeiro_02.png`](staging-simulation/screenshots/fisio_escala_fechamento_financeiro_02.png)
- `fisio_avulso`: [`fisio_avulso_login_01.png`](staging-simulation/screenshots/fisio_avulso_login_01.png), [`fisio_avulso_escala_gestor_01.png`](staging-simulation/screenshots/fisio_avulso_escala_gestor_01.png), [`fisio_avulso_atendimento_avulso_01.png`](staging-simulation/screenshots/fisio_avulso_atendimento_avulso_01.png), [`fisio_avulso_rotina_diaria_01.png`](staging-simulation/screenshots/fisio_avulso_rotina_diaria_01.png), [`fisio_avulso_fechamento_financeiro_01.png`](staging-simulation/screenshots/fisio_avulso_fechamento_financeiro_01.png)
- `secretaria`: [`secretaria_login_01.png`](staging-simulation/screenshots/secretaria_login_01.png), [`secretaria_escala_gestor_01.png`](staging-simulation/screenshots/secretaria_escala_gestor_01.png), [`secretaria_atendimento_avulso_01.png`](staging-simulation/screenshots/secretaria_atendimento_avulso_01.png), [`secretaria_rotina_diaria_01.png`](staging-simulation/screenshots/secretaria_rotina_diaria_01.png), [`secretaria_fechamento_financeiro_01.png`](staging-simulation/screenshots/secretaria_fechamento_financeiro_01.png)

---

## 3. Diário Detalhado por Persona

### 3.1 `gestor` — Gestor de Escala (`ADMIN`)
- **Acesso (`login`):** Na entrada sem login (`gestor-login-01`), o sistema protegeu corretamente os dados clínicos exibindo *"Acesso Protegido aos Pacientes"*. Ao abrir o `LoginModal` (`gestor-login-02`), o botão de acesso rápido **Dr. Lucas Silveira** falhou com `HTTP 401 Unauthorized` e o botão **Dr. Felipe Brandão** exibiu especialidade e registro incorretos (`Cardiologia • CRM-ES 12.345` em vez de `Fisioterapia Motora • CREFITO-2/ES 22.340-F`). O login com `sim.e2e.gestor@omnihome.med.br` (`gestor-login-03`) funcionou, e uma sonda read-only sem JWT para `GET /api/scheduler/professionals` retornou `HTTP 200` (20 profissionais expostos sem autenticação), enquanto `POST /api/auth/register` aceita criação pública de `role: "ADMIN"` (`BUG-06`).
- **Criação de Escala (`escala_gestor`):** O gestor cadastrou `[SIM-E2E] Paciente Escala` vinculando o Dr. Gabriel Vasconcellos Silva no Care Team (`gestor-escala_gestor-01`). Ao abrir o **Planejador Mensal**, a competência veio travada em `2026-10` (Outubro/2026), mesmo com a data real sendo Dezembro/2026 (`BUG-04`). Após mudar para `2026-12`, isolar o paciente de teste na lista do planejador e recalcular (`gestor-escala_gestor-02`), foram geradas 10 sessões para o Dr. Gabriel. Ao clicar uma única vez em **"Enviar para a Agenda"** (`gestor-escala_gestor-03`), a interface disparou **2 requisições `POST /api/scheduler/monthly-plan/commit`** simultâneas (`BUG-07`).
- **Avulso, Rotina Diária e Fechamento:** Como `ADMIN`, o gestor visualizou seletor multi-profissional desbloqueado em *Nova Sessão Domiciliar* (`gestor-atendimento_avulso-01`), acompanhou a sessão na *Rota do Dia* em `2026-12-01` (`gestor-rotina_diaria-01`) e conferiu o *Fechamento Mensal* do Dr. Gabriel após trocar manualmente o mês padrão de Outubro/2026 para Dezembro/2026 e ativar *"Prévia Escala Completa"* (`gestor-fechamento_financeiro-01`).

### 3.2 `fisio_escala` — Fisioterapeuta em Escala do Gestor + Atendimento Avulso Simultâneo (`Dr. Gabriel Vasconcellos Silva`)
- **Acesso e Escala (`login`, `escala_gestor`):** Autenticou em `4,4s` (`fisio_escala-login-01`) com cabeçalho travado em *"Meus Pacientes: Dr. Gabriel Vasconcellos Silva"*. No Planejador Mensal (`fisio_escala-escala_gestor-01`), a inspeção do DOM confirmou escopo estrito (`"1 pacientes | 1 terapeutas"`, exibindo apenas Dr. Gabriel e `[SIM-E2E] Paciente Escala`, sem expor outros colegas).
- **Atendimento Avulso + Coexistência com Escala (`atendimento_avulso`):** Criou o paciente próprio `[SIM-E2E] Paciente Avulso` (com o próprio terapeuta travado no Care Team) e agendou uma sessão avulsa fora de escala em `2026-12-01` às `17:00` (`fisio_escala-atendimento_avulso-01`). Durante esse salvamento, observou-se o disparo duplicado de `POST /api/scheduler/appointments` gerando um `HTTP 400` espúrio no console (`BUG-08`). Em *Agenda & Deslocamento* (`fisio_escala-atendimento_avulso-02`), comprovou-se a **coexistência simultânea** no mesmo dia `01/12/2026`: às `08:00` a sessão oriunda da **escala** do gestor (`[SIM-E2E] Paciente Escala`) e às `17:00` a sessão **avulsa** própria (`[SIM-E2E] Paciente Avulso`), porém sem selo visual diferenciando a origem e sem botão rápido de reagendamento (`UX-02`).
- **Rotina Diária, Prontuário e Mobile (`rotina_diaria`):** Na *Rota do Dia* em `2026-12-01` (`fisio_escala-rotina_diaria-01`), o profissional executou check-in e conclusão em **ambos** os atendimentos (da escala e o avulso). Ao abrir o `VoiceEvolutionModal` em ambiente headless sem microfone físico (`fisio_escala-rotina_diaria-02`), os botões de atalho rápido e o preenchimento manual de SOAP funcionaram sem travar, porém a evolução foi persistida apenas em `localStorage` (`omnihome_evolutions_v3`), sem gravação no PostgreSQL (`BUG-05`). No teste responsivo em `390x844` (`fisio_escala-rotina_diaria-03`), a `MobileAppView` renderizou corretamente para uso em campo.
- **Fechamento Financeiro (`fechamento_financeiro`):** Ao abrir *Fechamento Mensal*, a tela inicializou em `Outubro/2026` exibindo zero atendimentos (`BUG-04`). Após trocar manualmente para `Dezembro/2026` (`fisio_escala-fechamento_financeiro-01`), **ambos** os atendimentos — o da **escala** (`[SIM-E2E] Paciente Escala`, R$ 112,50) e o **avulso** (`[SIM-E2E] Paciente Avulso`, R$ 112,50) — apareceram consolidados somando **R$ 225,00** (2 sessões / 1,5h). Tanto **"Gerar PDF Geral"** quanto **"Exportar Excel Geral"** (`Fechamento_Consolidado_Dr__Gabriel_Vasconcellos_Silva_Dezembro_2026.xls`) funcionaram (`fisio_escala-fechamento_financeiro-02`).

### 3.3 `fisio_avulso` — Fisioterapeuta Autônomo Recém-Cadastrado
- **Acesso e Isolamento (`login`, `escala_gestor`):** O autocadastro na aba *"Cadastrar Perfil Profissional"* criou a conta limpa em `6,3s` (`fisio_avulso-login-01`), iniciando com 0 pacientes, 0 sessões e Planejador Mensal isolado (`fisio_avulso-escala_gestor-01`).
- **Atendimento Avulso, Rotina e Fechamento (`atendimento_avulso`, `rotina_diaria`, `fechamento_financeiro`):** Cadastrou `[SIM-E2E] Paciente Autonomo` e agendou sessão avulsa em `2026-12-23` às `10:00` (`fisio_avulso-atendimento_avulso-01`, também sofrendo o `HTTP 400` espúrio do segundo `POST /appointments` — `BUG-08`). Executou check-in, conclusão e evolução SOAP via amostra de áudio (`fisio_avulso-rotina_diaria-01`), e validou o faturamento em `Dezembro/2026` mais a *Tabela de Preços Contextuais* (`fisio_avulso-fechamento_financeiro-01`).

### 3.4 `secretaria` — Secretária Operando em Nome dos Profissionais
- **Bloqueio Estrutural (`login`, `escala_gestor`, `atendimento_avulso`, `rotina_diaria`, `fechamento_financeiro`):**
  - Ao autenticar com `role: "SECRETARY"` (`secretaria-login-01`), o sistema classificou a usuária como terapeuta restrita sem `professionalId` (exibindo *"Meus Pacientes: Simulador Secretaria Operacional"* no topo e *"Fisioterapia"* no rodapé!), resultando em **0 pacientes e 0 agendamentos**.
  - Na *Rota do Dia* (`secretaria-rotina_diaria-01`), o DOM exibiu `0` cards na fila, KPIs zerados (`[0, 0.0 km, 0, 0]`), aviso *"Nenhum paciente agendado para sua rota hoje"* e nenhum seletor de profissional no cabeçalho.
  - Ao tentar cadastrar um paciente pelo modal `+ Novo Paciente` (`secretaria-atendimento_avulso-01`), `POST /api/scheduler/patients` retornou `HTTP 403 Forbidden`, mas o modal fechou silenciosamente gravando o registro fantasma no `localStorage` (`BUG-02`). Em seguida, ao abrir *Nova Sessão Domiciliar*, como `visiblePatients` filtra por `professionalId=null`, o dropdown de paciente exibiu apenas `"Nenhum paciente cadastrado"` (bloqueando a seleção na UI, com status `"Pronto para validação"` e campo profissional travado em `"Simulador Secretaria Operacional"`). Adicionalmente, uma sonda direta `POST /api/scheduler/evaluate` com o JWT de `SECRETARY` confirmou `HTTP 403 Forbidden` (*"Perfil profissional não localizado para avaliação de agenda."*).
  - No *Fechamento Mensal* (`secretaria-fechamento_financeiro-01`), o componente selecionou por fallback o primeiro médico da lista (`Dr. Felipe Brandão Moura`) e disparou 4 chamadas `GET /api/scheduler/cloud-state/...` que falharam com `HTTP 403 Forbidden`.
  - **Impacto operacional:** Hoje, uma secretária só consegue operar usando a conta `ADMIN` (que expõe prontuários e notas clínicas em violação à LGPD) ou a senha pessoal de cada fisioterapeuta (`BUG-01`).

---

## 4. Catálogo de Bugs Funcionais e Bloqueios

### `BUG-01` — Papel `SECRETARY` inexistente no backend e tratado como terapeuta sem ID no frontend
- **Severidade:** Crítico
- **Persona:** `secretaria`
- **Etapa:** `login` (impactando também `escala_gestor`, `atendimento_avulso`, `rotina_diaria`, `fechamento_financeiro`)
- **Passos para Reproduzir:**
  1. Autenticar em `https://projetosaude-gamma.vercel.app` com usuário de `role: "SECRETARY"` (`sim.e2e.secretaria@omnihome.med.br`).
  2. Observar o cabeçalho (*"Meus Pacientes: Simulador Secretaria Operacional"*) e navegar por Planejador Mensal, Novo Paciente, Nova Sessão, Rota do Dia e Fechamento Mensal.
- **Resultado Esperado:** Secretária autenticada consegue operar cadastros, agendamentos, confirmações e fechamento financeiro em nome de profissionais delegados, sem acessar conteúdo clínico sigiloso do prontuário.
- **Resultado Obtido:** `isTherapistRestrictedUser` trata qualquer role diferente de `ADMIN` como terapeuta restrito com `professionalId = null`. `GET /patients` e `GET /appointments` retornam listas vazias; no modal de agendamento, o seletor de paciente exibe `"Nenhum paciente cadastrado"` (bloqueando a marcação na UI); `POST /patients` e a chamada direta a `POST /evaluate` retornam `HTTP 403 Forbidden`; e `Fechamento Mensal` exibe fallback de outro profissional (`Dr. Felipe Brandão Moura`) e falha com 4x `HTTP 403`.
- **Impacto:** Bloqueio total do trabalho de secretária na clínica, induzindo compartilhamento de senhas ou uso indevido de perfil `ADMIN` (risco LGPD).
- **Causa-Raiz:** `prisma/schema.prisma` prevê apenas `ADMIN`/`PROFESSIONAL`/`PATIENT`; `src/lib/patientAccess.ts` e `src/routes/scheduler.routes.ts` (`resolveCallerAccess`) não implementam `SECRETARY` nem tabela/vínculo de delegação.
- **Evidências (`trace.json`):** `secretaria-login-01`, `secretaria-escala_gestor-01`, `secretaria-atendimento_avulso-01`, `secretaria-rotina_diaria-01`, `secretaria-fechamento_financeiro-01`

### `BUG-02` — Falha HTTP 403/500 ao salvar paciente é silenciada na UI, criando registro fantasma apenas no navegador
- **Severidade:** Alto
- **Persona:** `secretaria`
- **Etapa:** `atendimento_avulso`
- **Passos para Reproduzir:**
  1. Logar como usuário sem perfil profissional vinculado (`SECRETARY`) ou sob erro `403/500` em `POST /api/scheduler/patients`.
  2. Abrir `+ Novo Paciente`, preencher nome e clicar em `Cadastrar Paciente`.
- **Resultado Esperado:** Exibir alerta de erro claro na interface e impedir o fechamento do modal quando o servidor rejeitar a gravação.
- **Resultado Obtido:** `POST /api/scheduler/patients` retorna `HTTP 403 Forbidden`, mas o modal fecha normalmente e o paciente aparece na tela local apenas em memória/navegador.
- **Impacto:** Usuário acredita que o paciente foi salvo na nuvem, perde o cadastro ao trocar de aparelho e enfrenta erros `403`/`400` ao tentar agendar para esse registro fantasma.
- **Causa-Raiz:** `App.jsx` (`handleSavePatient`) aplica `setPatients(...)` de forma otimista antes da resposta e ignora `!res.ok` sem rollback nem feedback visual.
- **Evidências (`trace.json`):** `secretaria-atendimento_avulso-01`

### `BUG-03` — Botão de Acesso Rápido "Dr. Lucas Silveira" retorna 401 e rótulo de "Dr. Felipe Brandão" diverge do banco
- **Severidade:** Alto
- **Persona:** `gestor`
- **Etapa:** `login`
- **Passos para Reproduzir:**
  1. Acessar `https://projetosaude-gamma.vercel.app` e clicar em `Entrar`.
  2. Inspecionar o card *"Acesso Rápido da Equipe Oficial (Nuvem)"* e clicar em **Dr. Lucas Silveira**.
- **Resultado Esperado:** Botões de acesso rápido devem autenticar contas válidas e exibir especialidade/conselho fiéis ao banco.
- **Resultado Obtido:** Clique em **Dr. Lucas Silveira** dispara `POST /api/auth/login` para `lucas.silveira@omnihome.med.br` e falha com `HTTP 401 Unauthorized` (*"Credenciais inválidas: e-mail ou senha incorretos."*). O botão **Dr. Felipe Brandão** exibe `(Cardiologia • CRM-ES 12.345)`, divergindo do cadastro real no banco (`Fisioterapia Motora • CREFITO-2/ES 22.340-F`).
- **Impacto:** Quebra a primeira experiência de novos usuários e avaliadores na tela de entrada.
- **Causa-Raiz:** Botões hardcoded em `src/components/LoginModal.jsx` desatualizados em relação ao seed da Grande Vitória (`prisma/seed.ts`).
- **Evidências (`trace.json`):** `gestor-login-02`

### `BUG-04` — Fechamento Mensal e Planejador Mensal iniciam travados em Outubro/2026 em vez do mês corrente (Dezembro/2026)
- **Severidade:** Alto
- **Persona:** `fisio_escala` (também afeta `gestor` e `fisio_avulso`)
- **Etapa:** `fechamento_financeiro` (também `escala_gestor`)
- **Passos para Reproduzir:**
  1. Concluir sessões no mês corrente (Dezembro/2026).
  2. Abrir `Fechamento Mensal` ou `Planejador Mensal` pelo menu lateral.
- **Resultado Esperado:** Ambos os módulos devem abrir automaticamente no mês e ano correntes (`Dezembro/2026`).
- **Resultado Obtido:** `MonthlyFinancialSettlementView` abre em `Outubro / 2026` (`selectedMonth=10, selectedYear=2026`) exibindo *"Nenhum atendimento com check-in realizado neste mês"*, e `MonthlyScalePlannerView` abre em `Outubro / 2026` (`2026-10`).
- **Impacto:** Profissionais com pressa concluem sessões hoje, abrem o financeiro e acreditam que seus atendimentos desapareceram.
- **Causa-Raiz:** Valores iniciais hardcoded (`2026-10`, `useState(10)`, `useState(2026)`) em `MonthlyScalePlannerView.jsx` e `MonthlyFinancialSettlementView.jsx` em vez de `new Date()`.
- **Evidências (`trace.json`):** `gestor-escala_gestor-02`, `gestor-fechamento_financeiro-01`, `fisio_escala-fechamento_financeiro-01`

### `BUG-05` — Prontuário/Evolução clínica (`VoiceEvolutionModal`) é salvo apenas no `localStorage` sem persistência no PostgreSQL
- **Severidade:** Alto
- **Persona:** `fisio_escala` (também `fisio_avulso`)
- **Etapa:** `rotina_diaria`
- **Passos para Reproduzir:**
  1. Concluir uma sessão na `Rota do Dia` e abrir `Gravar Áudio`.
  2. Registrar uma evolução SOAP e clicar em `Salvar no Prontuário`.
  3. Monitorar tráfego de rede e inspecionar `localStorage.omnihome_evolutions_v3`.
- **Resultado Esperado:** Evolução clínica persistida no PostgreSQL, disponível em qualquer dispositivo do profissional/equipe autorizada.
- **Resultado Obtido:** Nenhum `POST` clínico é enviado ao backend; a evolução existe apenas em `localStorage.omnihome_evolutions_v3` no navegador atual. Adicionalmente, observou-se no cabeçalho o prefixo duplicado `"Dr(a). Dr. Gabriel..."` e recorte de texto no parser SOAP (*"no ... omento da abordagem inicial"*).
- **Impacto:** Perda total das evoluções clínicas ao trocar do celular de campo para o computador da clínica ou ao limpar o navegador.
- **Causa-Raiz:** `App.jsx` mantém `evolutions` apenas em React state + `localStorage`, sem modelo/rota de prontuário persistente no backend.
- **Evidências (`trace.json`):** `fisio_escala-rotina_diaria-02`, `fisio_avulso-rotina_diaria-01`

### `BUG-06` — Endpoint público `/api/auth/register` permite autocadastro com `role=ADMIN` e rotas `/professionals` são abertas sem JWT
- **Severidade:** Crítico
- **Persona:** `gestor`
- **Etapa:** `login`
- **Passos para Reproduzir:**
  1. **Empírico (staging):** Enviar `POST /api/auth/register` sem autenticação informando `role: "ADMIN"`, e chamar `GET /api/scheduler/professionals` sem header `Authorization`.
  2. **Inspeção estática (`origin/main: src/routes/scheduler.routes.ts`):** Verificar ausência de `preHandler: [authenticate, requireRole('ADMIN')]` em `POST /professionals`, `PATCH /professionals/:id` e `DELETE /professionals/:id` (não mutados sem autenticação durante a simulação para preservar a higiene do staging).
- **Resultado Esperado:** Autocadastro público deve forçar papel não privilegiado (`PROFESSIONAL`), e todos os endpoints de equipe (`/professionals`) devem exigir JWT adequado.
- **Resultado Obtido:** Empiricamente no staging, `POST /api/auth/register` aceita `role: "ADMIN"` diretamente no payload público e emite token administrativo válido, e `GET /api/scheduler/professionals` retorna `HTTP 200` com `20` profissionais expostos sem JWT. Por inspeção estática do código-fonte em `origin/main`, os endpoints de escrita `POST/PATCH/DELETE /api/scheduler/professionals` também carecem de middleware `authenticate` e `requireRole('ADMIN')`.
- **Impacto:** Vulnerabilidade crítica de escalação de privilégios e exposição de dados, permitindo acesso indevido a todos os pacientes, escalas e listagem/gestão de profissionais.
- **Causa-Raiz:** `src/routes/auth.routes.ts` repassa `role` de `RegisterSchema` sem restringir; `src/routes/scheduler.routes.ts` omite `preHandler: [authenticate, requireRole('ADMIN')]` em `/professionals`.
- **Evidências (`trace.json`):** `gestor-login-03`

### `BUG-07` — Botão "Enviar para a Agenda" dispara `POST /api/scheduler/monthly-plan/commit` em duplicidade
- **Severidade:** Alto
- **Persona:** `gestor`
- **Etapa:** `escala_gestor`
- **Passos para Reproduzir:**
  1. Gerar uma grade mensal no `Planejador Mensal` como `gestor`.
  2. Clicar uma única vez em `📅 Enviar para a Agenda` monitorando requisições HTTP.
- **Resultado Esperado:** Apenas 1 requisição `POST /api/scheduler/monthly-plan/commit` e 1 cópia de cada sessão na agenda.
- **Resultado Obtido:** O clique único disparou `2` chamadas simultâneas para `POST /api/scheduler/monthly-plan/commit` (em execuções com corrida de transação, gerando sessões duplicadas no mesmo horário).
- **Impacto:** Risco direto de agendamentos duplicados no mesmo horário para o fisioterapeuta e distorção de carga horária/faturamento.
- **Causa-Raiz:** `src/components/MonthlyScalePlannerView.jsx`: `handleCommitScale` chama `handleSaveScaleExplicitly()` (que já invoca `onCommitScaleToAppointments`) e logo após invoca `onCommitScaleToAppointments` uma segunda vez.
- **Evidências (`trace.json`):** `gestor-escala_gestor-03`

### `BUG-08` — Criação de sessão avulsa dispara `POST /api/scheduler/appointments` duas vezes e gera erro 400 espúrio
- **Severidade:** Médio
- **Persona:** `fisio_escala` (também `fisio_avulso`)
- **Etapa:** `atendimento_avulso`
- **Passos para Reproduzir:**
  1. Logar como fisioterapeuta e abrir `+ Nova Sessão Domiciliar`.
  2. Preencher paciente, data e horário livre e clicar em `Salvar e Agendar Sessão` com a aba Network aberta.
- **Resultado Esperado:** Enviar um único `POST /api/scheduler/appointments` retornando `HTTP 201 Created`.
- **Resultado Obtido:** `NewAppointmentModal` envia o primeiro `POST /api/scheduler/appointments` (`201 Created`) e chama `onSaveAppointment`, onde `App.jsx` dispara um segundo `POST /api/scheduler/appointments` para o mesmo horário/profissional, recebendo `HTTP 400 Bad Request` por conflito consigo mesmo.
- **Impacto:** Polui telemetria e logs com erros 400 em 100% dos agendamentos avulsos e pode gerar inconsistência de estado caso um dos envios falhe.
- **Causa-Raiz:** Duplicação de persistência entre `NewAppointmentModal.jsx` (`handleSubmit`) e `App.jsx` (`handleSaveAppointment`).
- **Evidências (`trace.json`):** `fisio_escala-atendimento_avulso-01`, `fisio_avulso-atendimento_avulso-01`

---

## 5. Propostas Concretas de Melhoria de UX, Clareza e Agilidade

### `UX-01` — Modo "Escala Rápida (3 Passos)" no Planejador Mensal (`gestor` / `escala_gestor`)
- **Ponto de Atrito Observado:** (`gestor-escala_gestor-02`) O Planejador Mensal exibe 5 sub-abas, múltiplos presets por dia da semana, bloqueios, atendimentos fixados, KPIs e botão flutuante de IA logo na abertura, causando sobrecarga visual.
- **Proposta:** Oferecer por padrão um fluxo guiado em 3 passos (*1. Escolher Pacientes e Equipe → 2. Gerar e Revisar Grade → 3. Publicar*), recolhendo bloqueios avançados e Copiloto IA sob "Opções Avançadas".
- **Justificativa (usuário sem tempo / baixa afinidade tech):** Gestores de saúde precisam fechar escalas rapidamente entre ligações e demandas clínicas, sem decifrar termos como *"janelas de jornada variáveis"* ou navegar em 5 abas.

### `UX-02` — Distinção visual "Escala Clínica" vs "Atendimento Avulso" e edição rápida (`fisio_escala` / `atendimento_avulso`)
- **Ponto de Atrito Observado:** (`fisio_escala-atendimento_avulso-02`, `fisio_escala-rotina_diaria-01`) Sessões criadas pela escala do gestor e sessões avulsas criadas pelo fisioterapeuta têm aparência idêntica na Agenda e na Rota do Dia, sem ação direta para remarcar horário no card.
- **Proposta:** Exibir selo colorido explícito (`Escala Clínica` vs `Avulso`) em cada cartão da Rota/Agenda e adicionar botão `Remarcar` no próprio card.
- **Justificativa (usuário sem tempo / baixa afinidade tech):** Quem concilia escala institucional e atendimentos próprios precisa identificar com 1 segundo de leitura qual compromisso pertence à clínica e reagendar imprevistos no trânsito sem procurar menus ocultos.

### `UX-03` — Abertura automática no mês corrente e aviso de sessões sem check-in no Fechamento (`fisio_escala` / `fechamento_financeiro`)
- **Ponto de Atrito Observado:** (`fisio_escala-fechamento_financeiro-01`) Além de abrir travado em Outubro/2026, o filtro padrão *"Apenas com Check-in"* mostra R$ 0,00 caso o profissional tenha esquecido de clicar no check-in durante a correria do dia.
- **Proposta:** Abrir sempre no mês/ano corrente e mostrar um banner informativo claro no topo quando houver sessões agendadas ainda sem check-in (*"Você tem X sessões agendadas este mês que ainda não tiveram check-in — clique aqui para conferir e incluir"*).
- **Justificativa (usuário sem tempo / baixa afinidade tech):** Profissionais com pouca familiaridade com sistemas se assustam ao ver R$ 0,00 e acham que o sistema perdeu seus atendimentos, sem perceber que precisam trocar filtros técnicos.

### `UX-04` — Cadastro profissional em 2 passos claros e sem mutação silenciosa de senha (`fisio_avulso` / `login`)
- **Ponto de Atrito Observado:** (`fisio_avulso-login-01`) O formulário de autocadastro mistura dados obrigatórios, mapa OpenStreetMap, cor de agenda e especialidades em uma janela extensa, enquanto `LoginModal.jsx` altera silenciosamente senhas simples adicionando `Doc@2026` no envio sem informar ao usuário.
- **Proposta:** Dividir em 2 passos simples (Passo 1: Nome, E-mail e Senha com validação clara antes de enviar; Passo 2 opcional: Endereço base e cor) e jamais alterar a senha digitada sem mostrar explicitamente a regra ou credencial final.
- **Justificativa (usuário sem tempo / baixa afinidade tech):** Um profissional se cadastrando rapidamente entre pacientes não conseguirá fazer o próximo login se o sistema tiver modificado sua senha nos bastidores sem avisá-lo.

### `UX-05` — Perfil `SECRETARY` com seletor "Atuando em nome de..." e isolamento do prontuário (`secretaria` / `atendimento_avulso`)
- **Ponto de Atrito Observado:** (`secretaria-login-01`, `secretaria-atendimento_avulso-01`, `secretaria-fechamento_financeiro-01`) A ausência de perfil operacional de secretária bloqueia agendamentos, cadastros e apoio financeiro.
- **Proposta:** Implementar o papel `SECRETARY` com barra superior fixa *"Operando em nome de: [Selecionar Profissional]"*, liberando cadastro de pacientes, agenda, check-in operacional e emissão de demonstrativos financeiros, enquanto mantém a aba/conteúdo de prontuário clínico oculta.
- **Justificativa (usuário sem tempo / baixa afinidade tech):** Na rotina real das clínicas, a secretária resolve marcações e financeiro para liberar o tempo do fisioterapeuta — um seletor explícito evita uso de logins compartilhados e confusão de telas.

### `UX-06` — Orientação clara de fallback manual no `VoiceEvolutionModal` quando não há microfone (`fisio_escala` / `rotina_diaria`)
- **Ponto de Atrito Observado:** (`fisio_escala-rotina_diaria-02`, `fisio_escala-rotina_diaria-03`) Sem microfone funcional ou com permissão negada no celular, o modal destaca fortemente o botão de gravação por voz sem indicar claramente que os botões rápidos e o texto SOAP podem ser preenchidos diretamente.
- **Proposta:** Detectar indisponibilidade/negação do microfone e exibir aviso amigável (*"Microfone indisponível — toque nos botões rápidos abaixo ou digite sua evolução normalmente"*), além de corrigir o prefixo duplicado `"Dr(a). Dr."`.
- **Justificativa (usuário sem tempo / baixa afinidade tech):** Em domicílios sem áudio ou com bloqueio do navegador, o profissional precisa finalizar a evolução em poucos toques sem achar que o prontuário travou.

---

## 6. Guia de Auditoria Independente e Higiene de Dados

Qualquer revisor independente pode auditar integralmente os resultados desta simulação seguindo os comandos abaixo no diretório do repositório:

1. **Inspecionar o Trace Estruturado e Screenshots:**
   - Trace completo: `docs/staging-simulation/trace.json`
   - Capturas de tela por persona/etapa: `docs/staging-simulation/screenshots/*.png`
   - Verificar no bloco `cleanup` do `trace.json` que todos os registros temporários `[SIM-E2E]` (3 pacientes, 12 agendamentos e 1 profissional temporário `sim.e2e.fisio.*`) foram excluídos via `DELETE` autenticado com JWT, todas as chaves `cloud-state` e `fixed_appointments` pré-existentes foram restauradas e `cleanup.errors` está vazio (`[]`).

2. **Executar a Suíte Automatizada de Auditoria (`vitest`):**
   ```bash
   npx vitest run test/staging-simulation-audit.test.ts
   ```

3. **Reexecutar a Simulação E2E Real contra o Staging (com limpeza automática em `finally`):**
   ```bash
   node scripts/staging-simulation/run-simulation.mjs
   ```

4. **Checagem de Sintaxe e Lint do Repositório:**
   ```bash
   node --check scripts/staging-simulation/config.mjs
   node --check scripts/staging-simulation/trace-utils.mjs
   node --check scripts/staging-simulation/run-simulation.mjs
   npm run lint
   ```
