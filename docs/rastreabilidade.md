# Rastreabilidade — requisito ↔ entidade ↔ código

Mapa para localizar onde cada requisito vive. Atualize ao implementar cada fase.
Status: ✅ feito · 🚧 em andamento · ⬜ pendente.

## Fundação (Fase 0) — ✅
| Tema | Entidade(s) | Arquivos |
| --- | --- | --- |
| Autenticação usuário+senha, troca própria e redefinição por gestor (RNF-004) | `Usuario`,`LogAuditoria` | `src/lib/auth/{session,senha,dal}.ts`, `src/lib/services/usuario.service.ts`, `src/app/actions/auth.ts`, `src/app/(auth)/login/*`, `{gestao,professor}/perfil`, `aluno/perfil`, `gestao/usuarios` |
| RBAC por papel (RNF-004) | — | `src/lib/auth/dal.ts` (`exigirPapel`, `exigirGestao`), `src/proxy.ts` |
| Cadastro/listagem de gestores e secretaria do sistema | `Usuario` | `src/lib/services/gestor.service.ts`, `src/app/actions/cadastros.ts`, `gestao/gestores` |
| Auditoria (RF-079/080) | `LogAuditoria` | `src/lib/services/auditoria.service.ts` |
| Design system (paleta/logo) | — | `src/app/globals.css`, `src/components/ui/*`, `src/components/marca.tsx` |
| Configuração da academia (RF-014/022/051) | `ConfiguracaoAcademia` | `prisma/schema.prisma` |

## Núcleo de treino (Fase 1) — ✅
| Requisito | Entidade(s) | Arquivos |
| --- | --- | --- |
| Cadastro aluno/professor/modalidade com foto e auditoria (RF-001/005/008/RF-079) | `Aluno`,`Professor`,`Modalidade`,`LogAuditoria` | `src/lib/services/{aluno,professor,modalidade}.service.ts`, `gestao/{alunos,professores,modalidades}` |
| Solicitação não-BaaS da conta Asaas pelo professor, com consentimento, validação completa, proteção contra duplicidade e registro da wallet (RF-005.1/RF-079) | `ContaAsaasProfessor`,`Professor`,`LogAuditoria` | `src/lib/validations/conta-asaas-professor.ts`, `src/lib/services/conta-asaas-professor.service.ts`, `src/app/actions/conta-asaas-professor.ts`, `professor/perfil`, `src/lib/asaas/client.ts` |
| Autocadastro com uma a três modalidades mensalistas e plano/valor associado à quantidade, pré-seleção aula avulsa/Wellhub/TotalPass, ocorrência real do calendário, cobrança Asaas de R$ 20,00, acesso de check-in restrito e conversão na mesma semana por complemento de R$ 80,00; declaração de benefício externo, comprovante privado opcional, aprovação automática interna no `PAYMENT_RECEIVED` e análise administrativa apenas dos parceiros (RF-001.1/001.2/001.3/001.4/RF-020/RF-046..048/RF-053.3/RF-079) | `Plano.padrao`,`Plano.quantidadeModalidadesMatricula`,`SolicitacaoMatricula.tipoPagamento`,`SolicitacaoMatriculaModalidade`,`SolicitacaoMatricula.aulaAvulsaId`,`AcessoAulaAvulsa`,`CobrancaMatriculaAsaas.finalidade`,`Usuario`,`Aluno`,`AlunoPlanoModalidade`,`Mensalidade`,`CobrancaAsaas.valorCobrado`,`Notificacao`,`InscricaoPush`,`LogAuditoria` | `src/lib/aula-avulsa.ts`, `src/lib/services/matricula.service.ts`, `src/lib/services/pagamento-matricula.service.ts`, `src/lib/services/notificacao.service.ts`, `src/lib/services/push.service.ts`, `src/lib/validations/matricula.ts`, `src/app/actions/{matriculas,financeiro}.ts`, `src/app/(auth)/matricula`, `src/app/(aluno)/aluno/{financeiro,checkin}`, `gestao/matriculas-pendentes`, `gestao/financeiro`, `api/comprovantes-matricula/[id]`, `api/webhooks/asaas`, `checkin.service.ts` |
| Status e tipo do aluno com auditoria (RF-002/RF-054/RF-079) | `Aluno`,`LogAuditoria` | `src/lib/services/aluno.service.ts`, `src/app/actions/cadastros.ts`, `gestao/alunos` |
| Status do professor com bloqueio de login e auditoria (RF-005/RF-079) | `Professor`,`Usuario`,`LogAuditoria` | `src/lib/services/professor.service.ts`, `src/app/actions/cadastros.ts`, `gestao/professores` |
| Configuração de modalidade, status, professores habilitados, regras próprias de treino e catálogo de graduações (RF-009/RF-040) | `Modalidade`,`Professor`,`Graduacao` | `src/lib/services/{modalidade,configuracao,graduacao}.service.ts`, `src/app/actions/cadastros.ts`, `gestao/modalidades` |
| Professor substituto em aula (RF-007) | `Aula`,`LogAuditoria` | `src/lib/services/turma.service.ts`, `src/app/actions/turmas.ts`, `gestao/turmas` |
| Turmas com status, edição operacional e geração de aulas com auditoria (RF-010/011/RF-079) | `Turma`,`Aula`,`LogAuditoria` | `src/lib/services/turma.service.ts`, `src/app/actions/cadastros.ts`, `src/app/api/tarefas/gerar-aulas-futuras/route.ts`, `gestao/turmas` |
| Aulas avulsas e cancelamento (RF-012/RF-073..078) | `Turma`,`Aula`,`LogAuditoria`,`Notificacao` | `src/lib/services/turma.service.ts`, `src/app/actions/turmas.ts`, `gestao/turmas`, `{aluno,gestao}/notificacoes` |
| Configurações operacionais (RF-014/022/051) | `ConfiguracaoAcademia` | `src/lib/services/configuracao.service.ts`, `src/app/actions/configuracoes.ts`, `gestao/configuracoes` |
| Agendamento de aula + janela + lista de espera + no-show (RF-013..018) | `Comparecimento`,`LogAuditoria`,`Notificacao` | `src/lib/services/comparecimento.service.ts`, `src/app/actions/treino.ts`, `aluno`, `professor/aula/[id]` |
| Check-in por QR global ou geolocalização a até 300 m, confirmação prévia no aplicativo para Wellhub/TotalPass, token rotacionável, horário livre por modalidade com aula oficial de referência, lançamento por professor/gestor, histórico e validações de status, financeiro, agendamento, janela e vagas (RF-019..024) | `Modalidade`,`Checkin`,`TokenCheckinAcademia`,`TentativaCheckinInadimplente`,`Notificacao` | `src/lib/{checkin-horario,checkin-plataforma,geolocalizacao}.ts`, `src/lib/services/{checkin,checkin-token,aula-monitoramento}.service.ts`, `src/app/actions/{treino,checkin-qrcode}.ts`, `gestao/checkin/qrcode`, `{professor,gestao}/aula/[id]`, `aluno/checkin`, `aluno/checkin/passe/[checkinId]`, `aluno/perfil` |
| Limite de uma aula por aluno, modalidade e dia civil da academia, com revalidação transacional e bloqueio das opções na tela (RF-020.3) | `Checkin`,`Aula`,`Turma`,`Modalidade` | `src/lib/checkin-limite-diario.ts`, `src/lib/services/checkin.service.ts`, `src/lib/services/checkin-limite-diario.service.test.ts`, `aluno/checkin`, `aluno/checkin/[aulaId]` |
| Presença derivada e pendência de revisão (RF-025/026/029) | `Checkin` | `checkin.service.ts`, `professor/turmas` (lista da aula), `aluno/checkin/[aulaId]` |
| Observações técnicas do aluno pelo professor (RF-003/RF-026/RF-079) | `Aluno`,`LogAuditoria` | `src/lib/services/aluno.service.ts`, `src/app/actions/treino.ts`, `professor/aula/[id]`, `aluno/perfil` |
| Registro retroativo de check-in com justificativa e auditoria (RF-031) | `Checkin`,`LogAuditoria` | `checkinRetroativo`, `realizarCheckin`, `acaoLancarCheckin`, `professor/aula/[id]` |
| Horas + estorno (RF-030..039) | `MovimentoHoras` | `src/lib/services/horas.service.ts`, `aluno/horas` |
| Ofensivas por modalidade, marco inicial, recorde, fechamento diário e rankings do aluno (RF-039.1..039.5/RN-026..031/CA-019..022) | `OfensivaTreino`,`Checkin`,`MovimentoHoras` | `src/lib/services/ofensiva.service.ts`, `src/lib/services/ofensiva.service.test.ts`, `src/lib/services/checkin.service.ts`, `src/app/api/tarefas/sincronizar-ofensivas`, `aluno/ranking` |
| Acompanhamento de horas por modalidade pelo professor (RF-026/RF-032/RF-033) | `MovimentoHoras`,`Aluno`,`Modalidade` | `professor/graduacoes` |
| Ajuste manual de horas com auditoria (RF-038) | `MovimentoHoras`,`LogAuditoria` | `src/lib/services/horas.service.ts`, `src/app/actions/horas.ts`, `gestao/alunos`, `professor/graduacoes` |
| Invalidação por professor/gestor (RF-027/028/035) | `Checkin`,`MovimentoHoras`,`LogAuditoria` | `checkin.service.ts`, `auditoria.service.ts`, `professor/aula/[id]`, `gestao/turmas/aula/[id]` |
| Perfil do aluno com histórico de graduações, agendamentos/check-ins, documentos e conciliação (RF-003/RF-041/RF-042/RF-063/RF-064) | `Aluno` e relações, `GraduacaoAluno`,`Comparecimento`,`Checkin`,`DocumentoAluno`, `RegistroImportado` | `aluno/perfil`, `gestao/alunos`, `aluno/graduacoes` |

## Graduação (Fase 2) — ✅
| Requisito | Entidade(s) | Arquivos |
| --- | --- | --- |
| Graduação atual + histórico com grau anterior e novo (RF-041/042) | `GraduacaoAluno.graduacaoAnteriorId` | `src/lib/services/graduacao.service.ts`, `professor/graduacoes`, `aluno/graduacoes`, `aluno/perfil` |
| Listagem pública de alunos graduados para integração com a landing | `Aluno`,`Usuario`,`GraduacaoAluno` | `src/lib/services/alunos-graduados-publicos.service.ts`, `src/app/api/publico/alunos-graduados`, `docs/api-publica-alunos-graduados.md` |
| Registro manual pelo professor (RF-043/RN-010/CA-018) | `GraduacaoAluno`,`LogAuditoria` | `src/app/actions/graduacoes.ts`, `src/lib/services/graduacao.service.ts` |
| Critérios de elegibilidade sem graduação automática (RF-044/RN-010) | `Graduacao`,`MovimentoHoras` | `avaliarElegibilidade`, `professor/graduacoes`, `aluno/graduacoes` |
| Exames de graduação: criação, inscrição, resultado, taxa e nova graduação (RF-045) | `Exame`,`InscricaoExame`,`GraduacaoAluno` | `src/lib/services/graduacao.service.ts`, `src/app/actions/graduacoes.ts`, `professor/graduacoes`, `aluno/graduacoes` |

## Financeiro (Fase 3) — ✅
| Requisito | Entidade(s) | Arquivos |
| --- | --- | --- |
| Comparativo da receita acumulada na homepage da gestão: mês vigente, anterior e média/mediana de 3 ou 6 meses, por dia ou semana; recebimentos brutos por data e projeção tracejada das mensalidades em aberto de hoje ao fim do mês, pelo valor pontual; sem receitas externas por competência ou recuperação de atrasadas | `Mensalidade`,`CobrancaReativacaoAsaas` | `src/lib/services/evolucao-receita.service.ts`, `src/lib/financeiro/evolucao-receita.ts`, `src/components/gestao/evolucao-receita.tsx`, `gestao` |
| Cadastro de plano, seleção única de padrão, associação opcional à quantidade do autocadastro e vínculo ao aluno com mensalidade interna (RF-046/047/RN-019/RN-020/RN-025) | `Plano.padrao`,`Plano.quantidadeModalidadesMatricula`,`Aluno.diaVencimento`,`Aluno.vencimentoMesSeguinte` | `src/lib/financeiro/vencimento.ts`, `src/lib/services/financeiro.service.ts`, `src/app/actions/financeiro.ts`, `gestao/financeiro`, `gestao/alunos` |
| Mensalidades, status ajustável com auditoria, adimplência, lembretes para gestores e alerta automático ao aluno inadimplente (RF-048..051/RF-073..078/RF-079) | `Mensalidade`,`ConfiguracaoAcademia`,`LogAuditoria`,`Notificacao` | `financeiro.service.ts`, `src/app/api/tarefas/lembretes-financeiros/route.ts`, `gestao/financeiro`, `aluno/financeiro`, `checkin.service.ts`, `comparecimento.service.ts` |
| Lembrete de mensalidade por e-mail cinco dias antes do vencimento, com prazo do valor promocional (RF-048..051/RF-073..078) | `Mensalidade`,`LembretePagamentoEmail`,`Responsavel` | `src/lib/services/lembrete-pagamento-email.service.ts`, `financeiro.service.ts`, `rotinas-agendadas.service.ts`, `src/app/api/tarefas/lembretes-financeiros/route.ts` |
| Trancamento automático no 8º dia de atraso e retorno pela reativação existente (RF-051.1/RN-032/RF-001.6) | `Aluno`,`Mensalidade`,`OperacaoIsencaoTrancamento`,`LogAuditoria` | `src/lib/services/trancamento-inadimplencia.service.ts`, `src/lib/services/trancamento-inadimplencia.service.test.ts`, `src/lib/services/rotinas-agendadas.service.ts`, `src/app/api/tarefas/manutencao-financeira/route.ts`, `src/lib/auth/dal.ts`, `src/app/actions/auth.ts`, `src/lib/services/isencao-trancamento.service.ts`, `src/lib/services/matricula-trancada.service.ts`, `src/lib/services/cobranca-reativacao.service.ts` |
| Destrancamento administrativo com pagamento manual da competência atual, validação financeira e auditoria atômica (RF-001.7/RF-048/049/RF-079) | `Aluno`,`Mensalidade`,`LogAuditoria` | `src/lib/services/destrancamento-manual.service.ts`, `src/app/actions/destrancamento.ts`, `gestao/alunos/form-destrancamento.tsx`, `gestao/alunos/acoes-aluno.tsx` |
| Pagamentos avulsos (RF-052) | `Pagamento` | `financeiro.service.ts`, `gestao/financeiro`, `aluno/financeiro` |
| Wellhub/TotalPass com plano mensal interno por modalidade (RF-053) | `Aluno.tipo`,`Aluno.planoId`,`AlunoPlanoModalidade` | `financeiro.service.ts`, `checkin.service.ts`, `comparecimento.service.ts`, `aluno/financeiro` |
| Divisão de receita, custos fixos e repasses (RF-053.1/RF-053.2/RF-053.7/RF-064.1/RN-017/RN-018/RN-021) | `Modalidade.valorRepasseProfessor`,`Mensalidade.repasseSnapshot`,`RegistroImportado.valorRepasse`,`CustoFixoMensal`,`OutraReceitaMensal`,`ExclusaoRepasseExternoMensal` | `calcularRepasseFinanceiro`, `calcularRepasseExternoMensal`, `calcularDistribuicaoSobraFinanceira`, `custos-fixos.service.ts`, `outras-receitas.service.ts`, `exclusoes-repasse.service.ts`, `modalidade.service.ts`, `gestao/modalidades`, `gestao/financeiro/repasses` |
| Link de pagamento Pix pelo gestor (RF-053.3b/RF-079) | `Mensalidade`, `CobrancaAsaas`, `ClienteAsaas`, `LogAuditoria` | `src/app/actions/pix-mensal-gestao.ts`, `src/lib/services/pix-mensal-gestao.service.ts`, `src/lib/financeiro/pix-mensal-gestao.ts`, `gestao/financeiro` |
| PIX mensal, PIX Automático semestral e cancelamento conciliado via Asaas (RF-053.3..053.5/RN-022/023/024) | `Aluno.tipoCobrancaPix`,`ClienteAsaas`,`ContratoPixAutomatico`,`CobrancaAsaas`,`EventoWebhookAsaas` | `src/lib/asaas/*`, `src/lib/services/asaas.service.ts`, `src/app/actions/financeiro.ts`, `src/app/api/webhooks/asaas/route.ts`, `src/app/api/tarefas/cobrancas-pix-automatico/route.ts`, `gestao/financeiro`, `aluno/financeiro` |
| Split automático fixo de mensalidades para wallets aprovadas, com snapshot por tentativa e conciliação idempotente (RF-053.6) | `ContaAsaasProfessor`,`CobrancaMatriculaAsaas.repasseSnapshot`,`SplitPagamentoAsaas`,`EventoWebhookAsaas` | `src/lib/services/split-asaas.service.ts`, `src/lib/services/{asaas,pagamento-matricula,conta-asaas-professor}.service.ts`, `src/lib/asaas/client.ts`, `src/app/api/webhooks/asaas/route.ts`, `gestao/financeiro/repasses`, `gestao/professores` |

## Conciliação (Fase 4) — ✅
| Requisito | Entidade(s) | Arquivos |
| --- | --- | --- |
| Importação CSV/XLSX Wellhub/TotalPass com metadados (RF-057/058/064) | `Importacao`,`RegistroImportado` | `src/lib/services/conciliacao.service.ts`, `src/app/actions/conciliacao.ts`, `src/app/api/importacao/route.ts`, `gestao/conciliacao` |
| Identificação do aluno por prioridade (RF-059/RN-015) | `Aluno` | `identificarAluno`, `normalizarLinha` |
| Conciliação com check-ins e status (RF-060/061/RN-016) | `RegistroImportado`,`Checkin` | `classificarConciliacao`, `gestao/conciliacao` |
| Resolução manual com log (RF-062/CA-016) | `RegistroImportado`,`LogAuditoria` | `resolverConciliacaoManual`, `acaoResolverConciliacao` |
| Relatório/histórico de conciliação (RF-063/064) | `Importacao`,`RegistroImportado` | `gestao/conciliacao` |

## Relatórios / Notificações / Auditoria UI (Fase 5) — ✅
| Requisito | Entidade(s) | Arquivos |
| --- | --- | --- |
| Relatórios básicos com filtro de período, quebras por status/tipo e ranking configurável de horas (RF-065..072) | vários | `gestao/relatorios`, `ConfiguracaoAcademia.rankingHorasAtivo` |
| Evolução mensal da base pagante por competência: saídas, recorrentes, novos e retornos, histórico de até 12 meses, filtro pela modalidade atual do cadastro e cópia das listas para WhatsApp; isenção não é pagamento | `Mensalidade`,`Aluno`,`Usuario`,`Modalidade` | `evolucao-pagantes.service.ts`, `gestao/relatorios/evolucao-pagantes`; acesso pelo Financeiro e pelos Relatórios |
| Notificações configuráveis de eventos críticos, agendamento, lembrete de treino, financeiro, aniversário, graduação, check-in invalidado e Web Push opcional (RF-073..078) | `Notificacao`,`InscricaoPush`,`ConfiguracaoAcademia` | `src/lib/services/notificacao.service.ts`, `src/lib/services/push.service.ts`, `src/lib/services/{comparecimento,financeiro,graduacao,checkin}.service.ts`, `src/app/api/tarefas/lembretes-diarios/route.ts`, `src/app/api/tarefas/lembretes-agendamento-aulas/route.ts`, `src/app/api/tarefas/lembretes-treino/route.ts`, `src/app/api/notificacoes/push/route.ts`, `gestao/configuracoes`, `src/components/notificacoes-page.tsx`, `{gestao,professor,aluno}/notificacoes` |
| Lembrete mensal de aluguel no dia 15, somente para gestores ativos, com Web Push e deduplicação mensal | `Usuario`,`Notificacao`,`InscricaoPush`,`ConfiguracaoAcademia` | `gerarLembretesAluguelGestores` em `src/lib/services/notificacao.service.ts`, `src/lib/services/notificacao.service.test.ts`, `src/app/api/tarefas/lembretes-diarios/route.ts`, `vercel.json` |
| Auditoria de ações críticas (RF-079/080) | `LogAuditoria` | `src/lib/services/auditoria.service.ts`, `gestao/auditoria` |

## Operação das tarefas automáticas

| Requisito | Entidade(s) | Arquivos |
| --- | --- | --- |
| Cron Pro, execução exclusiva, histórico com contagens seguras, recuperação Asaas horária e alertas operacionais para gestores | `ControleTarefaAgendada`, `ExecucaoTarefaAgendada`, `Notificacao` | `src/lib/tarefas-agendadas.ts`, `src/lib/tarefa-agendada-http.ts`, `src/lib/services/{tarefa-agendada,monitoramento-tarefas,rotinas-agendadas}.service.ts`, `src/app/api/tarefas/*`, `gestao/configuracoes/tarefas`, `vercel.json`, `docs/decisoes/0017-tarefas-agendadas-pro.md` |
