# Requisitos — Sistema ECVO

Transcrição estruturada do documento de requisitos (`documento_requisitos_ecvo.pdf`). Fonte de verdade
para o escopo. Veja também `glossario.md` e `rastreabilidade.md`.

## 1. Visão geral

Web app para gerenciar a ECVO, escola de combate com múltiplas modalidades (kickboxing, boxe, muay thai,
no-gi, jiu-jitsu, MMA, wrestling, defesa pessoal e outras cadastráveis). Organiza alunos, professores,
modalidades, horários, agendamentos de aula, check-ins, presenças, horas treinadas, graduações, pagamentos e
conciliação de alunos Wellhub/TotalPass.

Diferencial central: acompanhamento da evolução por **horas treinadas** (jornada das 10 mil horas), com
total geral e por modalidade.

Conceitos-chave (ver glossário): **agendamento de aula** ≠ **check-in** (participação) ⇒ **presença**
(derivada de check-in válido).

## 2. Papéis

- **Gestor** — administra a academia (pode haver vários).
- **Secretaria** — acessa a visão administrativa em modo majoritariamente leitura; pode cadastrar alunos e
  editar dados gerais de aluno.
- **Professor** — ministra aulas, acompanha alunos, invalida check-ins indevidos, registra observações e graduações.
- **Aluno** — acessa a grade, agenda aulas, faz check-in, acompanha evolução.

## 3. Tipos de aluno

Mensalista, Wellhub, TotalPass, Avulso. A **experiência de treino é igual** para todos; difere a **gestão
financeira** e a **conciliação**. Wellhub/TotalPass podem ter também um plano mensal interno para
modalidades pagas diretamente à academia.

## 4. Escopo do MVP

Dentro: cadastros (gestor/professor/aluno), classificação de aluno por tipo, modalidades, turmas e horários,
grade para o aluno, agendamento de aula, check-in, presença automática por check-in válido, invalidação de
check-in, contador de horas (geral e por modalidade), perfil do aluno, graduações + registro pelo professor,
financeiro de mensalistas, pagamentos avulsos, importação Wellhub/TotalPass + conciliação, relatórios básicos.

Fora do MVP: integrações automáticas via API de Wellhub/TotalPass/Gympass, conciliação financeira
automática dessas plataformas, reconhecimento facial, app mobile nativo, papéis separados
(coordenador/financeiro/contador), aluno experimental. A integração financeira com Asaas descrita em
RF-053.3 a RF-053.5 é uma extensão posterior incorporada ao produto.
  * RF-053.3a Em **Aluno → Financeiro → Adiantar mensalidades**, o mensalista de plano individual ativo pode gerar um Pix separado para o mês atual e até os dois seguintes, sem alterar o botão principal. A competência, vencimento, valor e desconto aparecem antes do Pix. A cobrança reutiliza a mensalidade canônica; pagas, isentas e canceladas não podem ser cobradas novamente. O fluxo não emite Pix avulso com Pix Automático em andamento e não aplica a planos família. A baixa segue a confirmação normal do Asaas.

## 5. Permissões por papel (resumo)

- **Gestor**: CRUD de alunos/professores/gestores/modalidades/turmas; planos e mensalidades; pagamentos;
  inadimplência; relatórios; importação e conciliação; configurações; invalidar check-ins; auditoria.
- **Secretaria**: visão administrativa de leitura para cadastros, turmas, financeiro, conciliação,
  relatórios, auditoria e configurações; pode cadastrar alunos e editar dados gerais de aluno.
- **Professor**: ver suas aulas; ver agendamentos/check-ins/presentes; invalidar check-ins; histórico
  técnico; horas por modalidade; observações; registrar e consultar graduações. Não gerencia financeiro.
- **Aluno**: ver a própria grade; agendar/cancelar agendamento de aula; fazer check-in; consultar check-ins,
  presenças, horas (geral e por modalidade), graduações, perfil e pendências financeiras (se houver plano
  mensal interno).

## 6. Requisitos funcionais (RF)

### Gestão de alunos
- **RF-001** Cadastro de aluno (nome, CPF, nascimento, telefone, e-mail, endereço, foto, tipo, status,
  modalidades, data de início, contato de emergência, observações admin/técnicas, restrições médicas,
  identificador externo).
- **RF-001.1** O candidato pode solicitar a própria matrícula em rota pública, informando seus dados,
  escolhendo antes do cadastro entre mensalista, aula avulsa, Wellhub ou TotalPass. O mensalista seleciona
  de uma a três modalidades e consulta as respectivas grades recorrentes ativas; aula avulsa, Wellhub e
  TotalPass mantêm a seleção de uma modalidade. Os atalhos públicos usam
  `?tipoPagamento=mensalista`, `aula-avulsa`, `wellhub` ou `totalpass`. No fluxo mensalista, pode anexar um comprovante
  PIX opcional em imagem ou PDF; o sistema aplica o plano ativo associado à quantidade de modalidades,
  usando o valor vigente do próprio plano, e emite a cobrança PIX da primeira
  mensalidade no Asaas e aprova a matrícula automaticamente após `PAYMENT_RECEIVED`. Wellhub
  exige declaração de benefício ativo a partir do plano Basic e TotalPass a partir do TP1+; esses fluxos
  não geram pagamento de matrícula, mensalidade, plano interno ou cobrança Asaas. A solicitação não cria
  uma conta de aluno antes da análise manual de Wellhub ou TotalPass.
- **RF-001.2** O gestor visualiza e aprova somente matrículas pendentes Wellhub ou TotalPass em uma única
  operação. Matrículas mensalistas e aulas avulsas são aprovadas automaticamente no `PAYMENT_RECEIVED` do
  Asaas. A aprovação mensalista usa o plano e o valor preservados na cobrança, cria o aluno, define o
  vencimento pelo dia do recebimento do primeiro pagamento: dias 1 a 28 vencem na própria competência;
  dias 29, 30 e 31 vencem no dia 01 do mês seguinte, mantendo o mês de referência
  (setembro vence em 01/10). Registra a mensalidade inicial paga pelo Asaas na competência da cobrança. A
  aprovação vincula todas as modalidades selecionadas ao aluno e ao plano. A aprovação Wellhub/TotalPass cria o aluno
  com o tipo e o vínculo externo da modalidade correspondente, sem efeitos
  financeiros internos. O comprovante anexado é evidência privada opcional do fluxo mensalista e nunca
  substitui nem duplica a confirmação integrada.
- **RF-001.3** Cada nova solicitação Wellhub/TotalPass e cada aprovação concluída gera uma notificação interna
  para os gestores ativos.
- **RF-001.4** A opção pública `?tipoPagamento=familia` permite uma matrícula conjunta de 2, 3 ou 4
  pessoas, com dados e acesso próprios por pessoa. Cada participante escolhe uma modalidade e é
  associado ao plano mensal **Valor unitario plano familia**, inicialmente R$ 90 por pessoa. O valor
  vem do plano cadastrado: os totais iniciais são R$ 180, R$ 270 e R$ 360. Uma pessoa isolada não pode
  usar essa opção. A primeira mensalidade é paga em um único PIX no nome da primeira pessoa;
  a confirmação do recebimento libera todos os participantes na mesma transação e registra uma
  mensalidade individual por pessoa, com rateio da taxa Asaas sem duplicar receita ou repasse.
- **RF-001.4** No cadastro de aula avulsa, o candidato escolhe uma ocorrência futura, não cancelada e de
  turma recorrente ativa da modalidade selecionada. O Asaas cobra R$ 20,00; após `PAYMENT_RECEIVED` e
  aprovação automática, o aluno recebe reserva e check-in somente para essa `Aula`. Na semana civil
  da aula (segunda a domingo, em `America/Sao_Paulo`), o aluno pode fechar o plano mensal padrão de
  R$ 100,00 pagando um complemento Asaas de R$ 80,00. O recebimento efetivo do complemento, confirmado
  por `PAYMENT_RECEIVED` ou pelo status `RECEIVED` em consulta autenticada ao Asaas, converte o vínculo
  para mensalista e cria a mensalidade canônica paga de R$ 100,00 na mesma transação, com crédito de
  R$ 20,00 e recebimento complementar de R$ 80,00 preservados para auditoria. A consulta valida
  identificador, cliente, referência, meio, valor e vencimento da cobrança; `CONFIRMED` não converte
  o acesso. A competência da cobrança e a data efetiva do pagamento são preservadas.
  O aluno cadastrado por aula avulsa pode usar a mesma conta para comprar outras ocorrências da
  modalidade original, inclusive com matrícula trancada. Cada ocorrência tem seu próprio Pix de
  R$ 20,00 e libera uma reserva após a confirmação do recebimento, respeitando vagas e o limite
  diário de presença. A compra confirmada reabre o acesso do aluno avulso trancado. O vencimento de
  uma aula anterior só tranca a matrícula quando não há outra aula paga com prazo vigente.
  O complemento de R$ 80,00 utiliza o crédito de uma aula elegível por vez.
- **RF-001.5** Ao encerrar o prazo do complemento, alunos avulsos operacionais sem plano interno
  passam a `TRANCADO`, com auditoria, saindo das contagens e operações de alunos ativos. A tarefa
  diária executa a mudança à meia-noite da academia; login e verificação da sessão também a
  sincronizam. Aulas e pagamentos anteriores são preservados.
- **RF-001.6** O aluno trancado pode autenticar somente para acessar a tela de reativação, que
  avisa sobre o trancamento e já prepara o QR Code PIX da mensalidade. Avulsos contratam uma
  mensalidade integral de R$ 100,00 na modalidade original, sem crédito dos R$ 20,00. Alunos com
  plano mensal anterior preservam o plano, seu valor e modalidades. Gerar a cobrança não libera
  a matrícula: somente o recebimento efetivo (`PAYMENT_RECEIVED` ou consulta autenticada com
  status `RECEIVED`) baixa a mensalidade e reativa a conta na mesma transação. A mesma mensalidade
  e cobrança são reutilizadas em visitas repetidas; matrículas canceladas não entram nesse fluxo.
- **RF-001.7** O gestor pode destrancar um mensalista com plano mensal ativo e individual
  registrando um pagamento recebido fora do Asaas: valor efetivamente recebido, data no mês
  atual, forma de pagamento (ou não informada) e observação obrigatória. O recebimento da
  competência atual e a mudança de `TRANCADO` para `ATIVO` são atômicos e auditados.
  A mensalidade atual pode passar de `ISENTA` para `PAGA`, preservando a isenção anterior
  na auditoria e as demais competências. Cobranças Asaas/contratos pendentes, recebimentos
  já conciliados, isenção em processamento e outras mensalidades anteriores ou vencidas
  impedem a operação até a regularização, evitando duplicação de receita e novo trancamento.
  A ação está em **Alunos → Trancados → Ações → Destrancar com pagamento**; planos família
  exigem conciliação coletiva.
- **RF-002** Status: Ativo, Inativo, Suspenso, Cancelado, Inadimplente, Trancado.
- **RF-003** Perfil do aluno (dados, tipo, status, modalidades, plano, situação financeira, históricos de
  agendamento/check-in/invalidações/presença, horas gerais e por modalidade, graduações e histórico,
  observações técnicas, documentos, histórico de conciliação).
- **RF-004** Aluno menor de idade vinculado a um responsável (nome, CPF, telefone, e-mail, parentesco,
  responsabilidade financeira).

### Gestão de professores
- **RF-005** Cadastro de professor (nome, CPF, telefone, e-mail, foto, modalidades, status, observações).
- **RF-005.1** No próprio perfil, o professor pode preencher e consentir o envio dos dados obrigatórios
  para solicitar uma subconta Asaas. O botão de criação só é habilitado com o formulário válido; a
  resposta registra `accountId`, `walletId` e o estado de ativação sem expor a chave da subconta.
- **RF-006** Vínculo professor ↔ turmas/horários.
- **RF-007** Professor substituto: gestor altera o professor de uma aula, mantendo registro de quem ministrou.

### Modalidades
- **RF-008** Cadastro de modalidades (lista + personalizadas).
- **RF-009** Configurações da modalidade (nome, descrição, duração padrão, status, graduações associadas,
  professores habilitados, regras específicas de check-in/agendamento).

### Turmas e horários
- **RF-010** Cadastro de turma/horário (modalidade, professor, dia, início, fim, duração, capacidade, local,
  nível, status).
- **RF-011** Grade recorrente por dia da semana.
- **RF-012** Aulas avulsas (aulão, seminário, open mat, sparring day, treino especial, exame).

### Agendamento de aula
- **RF-013** Agendamento de aula disponível.
- **RF-014** Janela de agendamento configurável (padrão 24h antes).
- **RF-015** Cancelamento de agendamento (prazo configurável).
- **RF-016** Limite de vagas (capacidade; bloqueio ou lista de espera se ativa).
- **RF-017** Status do agendamento (Confirmado, Cancelado pelo aluno, Cancelado pelo gestor, Convertido em
  check-in, Ausente, No-show).
- **RF-018** No-show: marcou agendamento mas não fez check-in.

### Check-in
- **RF-019** Realização de check-in (botão, QR Code, geolocalização a até 300 m da academia, lançamento por gestor/professor).
- **RF-020** Validação (aluno ativo; mensalista com plano vinculado e modalidade coberta pelo plano;
  aluno Wellhub/TotalPass confirma que já fez primeiro o check-in no aplicativo da plataforma;
  permissão; plano mensal interno adimplente se configurado; aula
  existente; há agendamento se exigido; vaga disponível). Na janela padrão, o check-in é permitido
  de 30 minutos antes do início até 30 minutos após o término da aula.
- **RF-020.2** Na janela padrão, quando houver mais de uma aula disponível para um novo check-in, o aluno deve
  escolher explicitamente a turma, identificada pelo nome e horário, antes de confirmar por QR Code
  ou geolocalização. Turmas da mesma modalidade também devem aparecer como opções distintas.
- **RF-020.1** A modalidade pode liberar check-in sem restrição de horário. Nesse modo, o sistema
  associa o registro a uma aula oficial do mesmo dia: prioriza agendamento confirmado, aula em andamento,
  próxima aula futura e, após o último horário, a última aula encerrada. O horário real do check-in é
  preservado e sinalizado; sem aula oficial no dia, o check-in é bloqueado.
- **RF-020.3** O aluno pode fazer apenas uma aula por modalidade por dia civil da academia
  (`America/Sao_Paulo`), considerando o início da aula. Check-in válido ou pendente de revisão em
  outra turma da mesma modalidade bloqueia um segundo registro nesse dia, inclusive em lançamentos
  por gestor/professor e retroativos. Registros invalidados ou excluídos não consomem esse limite;
  a aprovação do registro pendente da própria aula continua permitida. Modalidades e dias diferentes
  são independentes. Boxe e Kickboxing compartilham o limite por pertencerem à mesma modalidade.
- **RF-021** Check-in associado ao agendamento correspondente.
- **RF-022** Check-in sem agendamento prévio: permitir / bloquear / apenas com aprovação.
- **RF-023** Check-in válido gera presença automaticamente e horas conforme a duração da aula.
- **RF-024** Histórico de check-ins (data, horário real, aula oficial de referência, modalidade, método,
  responsável, status, validade e indicação de associação automática).

### Presença e invalidação
- **RF-025** Presença derivada de todo check-in válido.
- **RF-026** Lista da aula para o professor (comparecidos, com check-in, presentes, sem check-in, invalidados, observações).
- **RF-027** Professor exclui/invalida check-in → remove presença, estorna horas, registra autor/data/justificativa, mantém histórico.
- **RF-028** Gestor também pode excluir/invalidar check-ins.
- **RF-029** Status de presença (Presente por check-in, Ausente, Check-in invalidado, Check-in excluído, Pendente de revisão).
- **RF-030** Check-in válido gera presença+horas; invalidado/excluído não conta e estorna horas já geradas.
- **RF-031** Registro retroativo (com data da alteração, responsável, justificativa, auditoria).

### Horas treinadas
- **RF-032** Total geral de horas. **RF-033** Total por modalidade.
- **RF-034** Cálculo automático ao check-in válido (soma duração ao total geral e da modalidade).
- **RF-035** Estorno de horas por invalidação, mantendo registro do estorno.
- **RF-036** Progresso rumo às 10 mil horas (engajamento). **RF-037** Marcos intermediários.
- **RF-038** Ajuste manual de horas (modalidade, quantidade, motivo, responsável, auditoria);
  professores só podem lançar horas positivas para alunos vinculados às suas modalidades.
- **RF-039** Prevenção de duplicidade (mesma aula não conta duas vezes).
- **RF-039.1** Cada aluno possui uma ofensiva de treino independente por modalidade. O valor é o
  intervalo de dias civis, inclusivo, entre o primeiro e o último treino da sequência (por exemplo:
  segunda = 1, quarta = 3, sexta = 5 e segunda seguinte = 8).
- **RF-039.2** Um dia só pode quebrar ofensivas de uma modalidade quando pelo menos um aluno fez
  check-in válido nela. A ausência é consolidada depois do encerramento do dia da academia; um dia
  sem qualquer check-in válido é neutro.
- **RF-039.3** O sistema mantém a ofensiva atual e a máxima ofensiva atingida por aluno e modalidade.
  Check-in invalidado/excluído não conta e provoca recálculo do histórico afetado.
- **RF-039.4** O aluno consulta um ranking geral da academia, rankings por modalidade e sua posição.
  Cada ranking classifica pela maior ofensiva histórica. No ranking geral vale o maior recorde do aluno
  entre suas modalidades, sem somá-las; quebrar a ofensiva atual não reduz sua pontuação no ranking.
  Alunos matriculados no Kickboxing Infantil não integram a classificação; seus check-ins e ofensivas individuais são preservados.
- **RF-039.5** O ciclo atual do ranking de ofensivas começa em **31/08/2026**. Check-ins de
  30/08/2026 ou anteriores permanecem no histórico de presença e horas, mas não formam dias ativos,
  ofensivas ou recordes desse ranking.

### Graduação
- **RF-040** Cadastro de graduações por modalidade. **RF-041** Graduação atual por modalidade.
- **RF-042** Histórico de graduação (modalidade, anterior, nova, data, professor, observações, anexo).
- **RF-043** Registro de graduação pelo professor.
- **RF-044** Critérios de elegibilidade (horas, frequência, tempo no grau, exame, avaliação) — **não graduam automaticamente**.
- **RF-045** Exames de graduação (data, modalidade, professor, inscritos, resultado, nova graduação, taxa).

### Financeiro
- **RF-046** Cadastro de plano, com exatamente um plano mensal ativo marcado como padrão para novas
  matrículas. **RF-047** Vínculo do plano ao aluno com mensalidade interna. **RF-048**
  Registro de mensalidades.
- **RF-049** Status financeiro (Em aberto, Paga, Vencida, Cancelada, Isenta).
- **RF-050** Adimplência. **RF-051** Bloqueio por inadimplência (alertar / bloquear agendamento / bloquear check-in / não aplicar).
- **RF-051.1** Alunos operacionais (`ATIVO` ou `INADIMPLENTE`) com mensalidade interna
  `EM_ABERTO` ou `VENCIDA` há mais de sete dias passam automaticamente a `TRANCADO` no 8º dia
  civil de atraso, em `America/Sao_Paulo`, independentemente da configuração de bloqueio do RF-051.
  Exemplo: vencimento no dia 10 permite trancamento a partir de 00h do dia 18; até o fim do
  dia 17, esta regra não tranca a matrícula. A manutenção financeira diária das 00h05, o login
  e a verificação da sessão aplicam a regra, revalidando pagamento e vencimento na transação.
  A mudança registra auditoria e segue o trancamento existente: agenda a isenção das mensalidades
  abertas/vencidas e o cancelamento conciliado das cobranças e do Pix Automático, com retentativa
  em caso de pendência. Pagamentos e aulas anteriores são preservados. O retorno utiliza o fluxo
  de reativação do RF-001.6, disponível após a conclusão da isenção.
- **RF-052** Pagamentos avulsos (aula, diária, pacote, seminário, evento, exame, produto).
- **RF-053** Wellhub/TotalPass podem combinar vínculo externo com plano mensal interno por modalidade.
- **RF-053.1** Divisão de receita de mensalidade interna: cada modalidade define o valor de repasse do
  professor. Descontos reduzem primeiro a sobra e, se a arrecadação não atingir o teto dos professores, reduzem
  proporcionalmente a parte dos professores.
- **RF-053.3** Cada aluno com plano mensal pode usar cobrança PIX mensal pelo Asaas. Cada competência gera
  uma cobrança dinâmica e um QR Code de uso único, sem alterar o valor histórico da mensalidade. A primeira
  cobrança também pode nascer na solicitação pública, antes da existência do aluno, e é transferida para a
  mensalidade canônica durante a aprovação.
  Na geração mensal, o CPF do pagador efetivo deve ser válido antes de reservar uma intenção local:
  quando há responsável financeiro, seu CPF é obrigatório e não é substituído pelo CPF do aluno.
  Se o cadastro se tornar inválido após a reserva, somente a tentativa ainda sob responsabilidade
  daquela operação é marcada como erro, com auditoria.
- **RF-053.3b** Em **Gestão → Financeiro → Mensalidades**, o gestor pode emitir ou recuperar
  o link da fatura Pix de uma mensalidade em aberto ou vencida. O sistema confere o pagador,
  a referência, o valor, o vencimento e o estado da cobrança no Asaas. O pagador abre apenas
  a fatura, sem login na ECVO. A consulta gera auditoria sem gravar a URL no log.
  O pagamento segue a conciliação normal. A emissão não habilita Pix Automático.
- **RF-053.4** O gestor pode habilitar PIX Automático semestral para um aluno, e o próprio aluno pode
  habilitá-lo para si. O sistema materializa exatamente seis competências mensais pelo valor da mensalidade:
  o QR inicial paga a primeira e solicita a autorização; após a autorização ativa, somente as cinco
  instruções futuras são enviadas ao Asaas na janela admitida pelo provedor. Eventos autenticados,
  confirmados na API e idempotentes conciliam pagamento, vencimento, estorno e autorização. Se a janela
  de uma instrução for perdida, o sistema emite uma única cobrança PIX de contingência para a mesma
  competência, alerta aluno e gestores e mantém os ciclos seguintes automáticos.
  A intenção do QR inicial sem ID de pagamento é conciliada pela autorização; após o vínculo, o
  pagamento inicial é consultado por seu ID remoto. Cobranças mensais continuam sendo pesquisadas
  pela referência externa, incluindo a detecção de duplicidade. Intenções antigas sem cobrança
  remota preservam a causa original do erro; a reconciliação não pode sobrescrever pagamentos
  recebidos ou tentativas retomadas enquanto a consulta está em andamento.
- **RF-053.5** O próprio aluno e o gestor podem cancelar o PIX Automático. Antes de liberar o modo mensal
  ou uma baixa manual, o sistema consulta a conta Asaas, preserva cobranças recebidas, encerra a autorização
  e remove somente cobranças pendentes, com estados transitórios e auditoria para tolerar concorrência.
- **RF-053.6** Novas cobranças de mensalidade e da primeira mensalidade da matrícula enviam ao Asaas um
  split fixo por wallet habilitada, usando o `valorRepasseProfessor` congelado para cada modalidade. Itens
  do mesmo professor são agregados. Modalidade sem professor único ou conta sem aprovação geral permanece
  como repasse manual, sem impedir o pagamento do aluno. Cada tentativa preserva seus próprios IDs, valores
  e estados do split. O relatório distingue direito total, split concluído, split em processamento e saldo
  manual por professor e por receita. Splits bloqueados, cancelados, recusados, estornados ou com erro,
  contas sem split habilitado, baixas manuais e repasses Wellhub/Gympass ou TotalPass compõem o saldo
  manual. O QR inicial do PIX Automático não possui split por limitação do provedor; os ciclos futuros em
  modo `MANUAL` possuem. Splits ainda em processamento ficam fora do saldo manual para impedir pagamento
  duplicado.
- **RF-053.2** Da sobra mensal após os professores, são abatidos primeiro os custos fixos configurados
  para o mês do repasse. O gestor pode editar no financeiro aluguel, energia, água, internet, limpeza
  e outros custos, com valores não negativos e até duas casas decimais. Meses sem configuração usam
  aluguel R$ 2.200,00, energia R$ 150,00, água R$ 120,00, internet R$ 90,00, limpeza R$ 80,00 e outros
  R$ 0,00 (total R$ 2.640,00). Salvar altera apenas o mês selecionado, registra auditoria na mesma
  transação e recalcula a sobra; a secretaria tem somente leitura. Um déficit é exibido como valor negativo em vermelho; saldo zero ou
  positivo é exibido em verde. Somente o saldo positivo é dividido igualmente entre Caixa/investimento,
  Sócio A e Sócio B.
- **RF-053.7** Junto dos custos fixos, o gestor pode informar outras fontes de receita por mês:
  aluguel de horário e outros, com valores não negativos e até duas casas decimais. Sem configuração,
  aluguel de horário usa R$ 500,00 a partir de setembro de 2026 e R$ 0,00 nos meses anteriores;
  outros usa R$ 0,00. Valores salvos, inclusive zero, prevalecem somente no mês selecionado.
  Essas receitas pertencem integralmente à escola, sem repasse ou split para professores. Integram o
  recebido e a sobra antes dos custos fixos e da divisão prevista em RF-053.2, sem alterar os totais
  de mensalidades e plataformas. Cada alteração registra auditoria na mesma transação; a secretaria
  tem somente leitura.

### Wellhub e TotalPass
- **RF-054** Cadastro do tipo de vínculo. **RF-055** Mesmo fluxo operacional de treino.
- **RF-056** Sem integração automática via API no MVP.
- **RF-057/058** Importação de planilhas Wellhub/TotalPass (CSV/XLSX) com metadados da importação.
- **RF-059** Identificação do aluno pelo ID externo estável da plataforma; na ausência de vínculo,
  CPF → e-mail → nome normalizado exato → telefone, sempre com correspondência única e sem
  conflito de ID. Nomes abreviados exigem identificação manual.
- **RF-060** Conciliação com histórico interno. **RF-061** Status de conciliação.
- **RF-062** Resolução manual de divergências (com log). **RF-063** Relatório de conciliação. **RF-064** Histórico de importações.
- **RF-064.0** O relatório mensal Wellhub reconhece o cabeçalho após o preâmbulo do XLSX e as
  colunas de unidade, visitante, ID Wellhub, check-ins totais e pagamento total. A importação exige
  competência explícita e aceita até dois arquivos no mesmo lote atômico, ou a segunda conta
  posteriormente. A mesma unidade não pode ser importada duas vezes na competência. Os totais
  são consolidados pelo ID Wellhub, preservando valores zero e visitantes sem cadastro. Esse
  resumo financeiro não cria nem valida check-ins ou horas. Para evitar duplicar receita,
  resumos mensais e registros diários Wellhub não podem coexistir no mesmo mês de acesso.
  A resolução mensal de um ID vincula também os registros pendentes das duas contas na competência,
  com auditoria individual e atualização dos totais das importações.
- **RF-064.0a** O resumo mensal TotalPass reconhece `Nome`, `Documento`, `Email` e
  `Valor líquido total` no CSV, preservando zeros iniciais do CPF e valores em centavos.
  A competência é informada pelo gestor; o arquivo não fornece datas de acesso, quantidade de
  check-ins, ID TotalPass nem unidade. CPF é o identificador prioritário, com correspondência
  única e sem conflito cadastral. CPF nunca é gravado como ID externo. É permitido um relatório
  TotalPass por competência; reenvios e mistura com registros diários TotalPass do mesmo mês
  são bloqueados. Wellhub e TotalPass são consolidados separadamente, mesmo para o mesmo aluno.
- **RF-064.1** Os resumos mensais Wellhub e TotalPass somam a receita do mesmo aluno por plataforma,
  incluindo as duas contas Wellhub da academia,
  dentro da competência informada na importação. O repasse aos professores é o menor valor entre
  60% dessa receita consolidada e a soma de `Modalidade.valorRepasseProfessor` das modalidades
  vinculadas à plataforma do resumo no plano do aluno. O valor é rateado proporcionalmente aos tetos dessas
  modalidades; modalidades pagas internamente não entram nesse cálculo. Exemplo: receita de R$ 200,00
  e tetos de R$ 60,00 e R$ 50,00 geram R$ 110,00 aos professores e R$ 90,00 para a academia.
  Com receita de R$ 50,00 e teto de R$ 60,00, permanecem R$ 30,00 ao professor e R$ 20,00 à academia.
  Alunos do tipo da plataforma sem qualquer vínculo explícito em `AlunoPlanoModalidade` usam as
  modalidades do cadastro legado. Se houver vínculos explícitos, somente os marcados com a plataforma do resumo entram.
  O teto só é atingido quando 60% da receita o cobrem; uma receita de R$ 60,00 com teto de R$ 60,00
  gera R$ 36,00 de repasse. O resumo não exige vínculo com um check-in individual. Modalidade sem
  professor único gera pendência de destinatário; aluno sem modalidade da plataforma gera pendência de
  cálculo, com a receita exibida e integralmente reservada até definir a cobertura. Resumos mensais
  sem aluno identificado ou ainda pendentes também integram o recebido, com reserva integral e sem
  pagamento manual nem distribuição da sobra. O cálculo usa os vínculos e valores cadastrados no momento da consulta.
  Correções históricas podem excluir uma combinação de aluno, plataforma, competência, modalidade e
  professor em `ExclusaoRepasseExternoMensal`, com justificativa e auditoria na mesma transação.
  A exclusão é aplicada após somar as contas e antes de ratear: os 60% e tetos são recalculados
  somente entre modalidades elegíveis. A receita importada, os vínculos atuais, mensalidades internas
  e outras competências são preservados. Se todas as modalidades forem explicitamente excluídas,
  a receita permanece integralmente no caixa, sem gerar pendência. O extrato identifica o ajuste.
  Importações diárias legadas de ambas as plataformas preservam o repasse de 60% por registro conciliado.
  A sobra após professores integra o resultado mensal sujeito aos custos fixos e à RF-053.2.

### Relatórios
- **RF-065..072** Alunos, agendamentos, check-ins, presença, horas, graduação, financeiro, conciliação.

### Notificações
- **RF-073..078** Agendamento, lembrete de treino, cancelamento de aula, financeiro, graduação, check-in invalidado (configurável).
- **Lembrete de aluguel**: no dia 15 de cada mês, às 8h no fuso da academia, notificar somente gestores ativos com “Hoje é dia 15. Lembre-se de pagar o aluguel da academia.”. Registrar notificação interna e tentar Web Push nas inscrições ativas, respeitando a configuração de notificações financeiras e limitando a um lembrete por gestor por mês.

### Auditoria
- **RF-079** Log para ações críticas. **RF-080** Cada log: usuário, data/hora, tipo de ação, entidade, valor anterior, valor novo, justificativa.

## 7. Regras de negócio (RN)

RN-001 agendamento não é presença · RN-002 check-in válido conta presença · RN-003 professor atua nas
exceções · RN-004 professor pode invalidar check-in · RN-005 check-in invalidado não conta horas (estorna) ·
RN-006 horas vinculadas à modalidade · RN-007 horas também somam ao total geral · RN-008 aluno pode ter
várias graduações · RN-009 professor é responsável pela graduação · RN-010 critérios não graduam
automaticamente · RN-011 Wellhub/TotalPass conciliam por planilha no MVP · RN-012 plano mensal interno tem
controle financeiro · RN-013 avulso tem pagamentos pontuais · RN-014 **não existe aluno experimental** ·
RN-015 ID externo estável tem prioridade; CPF é o primeiro critério alternativo, sem conflito de ID · RN-016 check-in invalidado deve aparecer na conciliação ·
RN-017 repasse de mensalidade interna usa cascata: professores até o valor configurado por modalidade, depois sobra mensal ·
RN-018 repasse externo separa 60% para professores; nos resumos mensais Wellhub/TotalPass, há teto por modalidade
aplicado após somar as contas da competência, e todo o restante integra a sobra mensal.

RN-019 vencimento da mensalidade interna é configurado por aluno, com dia 10 como padrão inicial.
No autocadastro, o primeiro pagamento recebido nos dias 29, 30 ou 31 define vencimento recorrente
no dia 01 do mês seguinte à competência, sem mudar a referência paga; dias 1 a 28 mantêm o próprio mês.
RN-020 plano é um pacote comercial disponível para qualquer modalidade; as modalidades contratadas são
definidas no vínculo aluno-plano e devem ser subconjunto das modalidades do aluno. A quantidade opcional
configurada no plano apenas associa a oferta ao autocadastro mensalista; não fixa quais modalidades podem ser escolhidas.
RN-021 a sobra mensal paga primeiro os custos fixos do mês (R$ 2.640,00 por padrão); apenas o saldo positivo é dividido
igualmente entre Caixa/investimento, Sócio A e Sócio B.

RN-022 o PIX Automático semestral possui exatamente seis ciclos; o pagamento imediato conta como ciclo 1
e nenhuma sétima cobrança pode ser emitida. RN-023 somente confirmação financeira do Asaas pode baixar uma
mensalidade automaticamente; gerar ou exibir QR Code não equivale a pagamento.

RN-024 uma cobrança Asaas em processamento ou recebida impede alteração manual incompatível da mensalidade.
Estorno integral reabre a mensalidade; estorno parcial retira a mensalidade dos repasses e exige conciliação
manual auditada. Tentativas remotas permanecem no histórico; somente uma pode estar ativa por mensalidade.

RN-025 o plano padrão deve estar ativo e ter periodicidade mensal. A cobrança de matrícula preserva plano,
competência e valor apresentados ao candidato; uma troca posterior do padrão não altera essa cobrança.

RN-025.1 aula avulsa de cadastro é um acesso financeiro a uma `Aula` exata, não uma liberação geral da
modalidade. O acordo é fixo em R$ 20,00 + R$ 80,00 = R$ 100,00 e fica indisponível se o plano padrão não
corresponder a R$ 100,00. Alunos avulsos legados, criados fora desse fluxo, preservam seu comportamento.

RN-026 ofensivas usam somente `Checkin.status = VALIDO` e a data civil da aula no fuso da academia.
RN-027 vários check-ins do mesmo aluno, modalidade e dia contam uma única vez para a ofensiva.
RN-028 uma falta só quebra a ofensiva quando o dia terminou e houve ao menos um check-in válido de outro
aluno na modalidade; o primeiro check-in do dia não pode quebrar antecipadamente quem treinará mais tarde.
RN-029 ofensivas de modalidades diferentes nunca são combinadas; os rankings usam a maior ofensiva histórica
e o ranking geral seleciona o maior recorde do aluno entre suas modalidades.
RN-030 correções retroativas e invalidações recalculam ofensiva atual e máxima, pois presença inválida não
pode sustentar recorde.
RN-031 o ranking de ofensivas ignora integralmente check-ins anteriores a 31/08/2026; a partir desse marco,
mantém as mesmas regras de dia ativo, quebra, deduplicação e independência por modalidade.

RN-032 inadimplência de mensalidade interna superior a sete dias civis tranca automaticamente a
matrícula no 8º dia de atraso (RF-051.1). O vencimento é o dia zero; o primeiro dia de atraso é o
dia seguinte. A reativação segue o fluxo existente, sem liberação pela simples geração da cobrança.

## 8. Requisitos não funcionais (RNF)

RNF-001 web responsivo · RNF-002 experiência mobile do aluno · RNF-003 performance em telas críticas ·
RNF-004 segurança (autenticação usuário+senha, sessão, RBAC por papel, proteção de acesso, criptografia em
trânsito) · RNF-005 privacidade/LGPD · RNF-006 auditoria · RNF-007 backup · RNF-008 escalabilidade ·
RNF-009 disponibilidade · RNF-010 usabilidade (ações principais simples e rápidas).

## 9. Critérios de aceite (CA)

CA-001 cadastro de aluno · CA-002 tipos válidos · CA-003 agendamento na janela · CA-004 janela de 24h ·
CA-005 check-in registra data/hora/aluno/aula · CA-006 check-in gera presença · CA-007 contagem de horas
(1h30 → +1h30 geral e modalidade) · CA-008 invalidação remove presença e estorna horas · CA-009 auditoria da
invalidação · CA-010 mensalista inadimplente aplica regra configurada · CA-011/012 Wellhub/TotalPass sem API
e check-in do aluno exige confirmação prévia no aplicativo externo ·
CA-013/014 importação concilia com histórico · CA-015 registro não conciliado → pendente · CA-016 conciliação
manual com log · CA-017 check-in invalidado sinaliza divergência · CA-018 graduação atualiza atual + histórico.

CA-019 check-ins válidos em segunda, quarta, sexta e segunda seguinte exibem 1, 3, 5 e 8 dias ·
CA-020 se ninguém treinar em um feriado, nenhuma ofensiva da modalidade quebra · CA-021 se ao menos um aluno
treinar e outro faltar, a ofensiva do ausente zera após o fechamento do dia e preserva o recorde válido ·
CA-022 aluno multimodal visualiza ofensivas separadas, ranking geral, ranking por modalidade e sua posição;
após quebrar uma ofensiva de 50 dias e iniciar outra de 1, 2 ou 5 dias, continua classificado pelos 50 dias.

## 10. Fluxos principais

Mensalista/Wellhub/TotalPass/Avulso seguem: cadastro → grade → agendamento → check-in → presença → horas;
professor invalida nas exceções. Wellhub/TotalPass adicionam importação + conciliação. Graduação: professor
avalia → registra → atualiza atual + histórico. Importação: selecionar plataforma → importar CSV/XLSX →
identificar alunos → comparar com check-ins → classificar status → revisar/resolver → log.

### Retomada de solicitação de matrícula

Somente quando uma nova tentativa é bloqueada por CPF ou e-mail já cadastrado, o aviso oferece **Retomar matrícula** e **Entrar na minha conta**. O pedido de link por e-mail fica disponível temporariamente no navegador que recebeu o aviso, sem aparecer nas opções iniciais. O link recebido por e-mail pode ser aberto em outro navegador. O envio do link não informa se o endereço tem uma solicitação. O link leva ao pedido existente (para plano família, somente pelo e-mail do titular). A retomada não cria novo pedido nem gera cobrança ao abrir a página. O PIX existente pode ser verificado ou atualizado pelo fluxo normal de pagamento. Para Wellhub ou TotalPass aguardando aprovação, a confirmação, a retomada e o login com a senha correta mostram que o acesso aguarda aprovação. O login não cria sessão antes da aprovação e não revela a situação com senha incorreta. Em nova tentativa individual, o aviso específico exige e-mail, CPF e senha correspondentes ao pedido; do contrário, o aviso não revela o estado do pedido. Não oferecer pagamento via retomada se a aula avulsa já passou ou foi cancelada. Mudança de plano ou horário, e casos sem acesso ao e-mail cadastrado, continuam com a equipe, sem cancelar cobranças automaticamente.

Usa a configuração existente de envio por Resend e a URL do sistema (ver `.env.example`). O link tem assinatura própria e expiração de cerca de uma hora; pedidos repetidos no mesmo intervalo de 15 minutos usam a mesma chave de idempotência.
