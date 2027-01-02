# TV da escola

## Conectar uma vez

1. No app do gestor, abra [TV da escola](https://app.ecvo.com.br/gestao/tv) e selecione **Gerar código**.
2. No navegador da TV, use uma janela comum que permita salvar cookies. Abra o endereço completo mostrado no app, por exemplo `https://app.ecvo.com.br/tv?codigo=12345678`. Substitua o exemplo pelos oito números, sem espaços. A TV remove o código da barra e tenta conectar automaticamente. Se preferir, abra `https://app.ecvo.com.br/tv`, digite o código e selecione **Conectar**.
3. Salve nos favoritos apenas `https://app.ecvo.com.br/tv`. Use o controle de tela cheia no canto superior direito, se o navegador permitir. Verifique a configuração de repouso da TV. O painel solicita que o navegador mantenha a tela ativa quando há suporte.

Abra o endereço com código somente na TV. Quem abrir primeiro em um navegador sem vínculo poderá consumir o código. O endereço inicial pode ficar nos registros de acesso do servidor.

O código vale por dez minutos e deixa de funcionar após cinco erros ou um uso. Gerar um código mantém a TV atual funcionando até que outro dispositivo o use. Para retirar o acesso ou cancelar o código, use **TV da escola** no app do gestor. Se apagar os cookies da TV, gere outro código.

## TV Box com navegador antigo

A mesma página `/tv` usa um script compatível com ES5 e consulta a grade sem carregar o aplicativo do gestor. Se ainda aparecer “Carregando a grade…”, feche a aba antiga e abra `https://app.ecvo.com.br/tv` novamente. Preserve os cookies. A nova versão mostra “Conectando à ECVO…” ao iniciar.

Se aparecer “Conectar TV”, use um novo código do gestor. Se aparecer “Reconectando…”, confira a conexão com a internet. O painel tenta novamente sozinho.

## Durante o treino

![Painel da TV com dados fictícios](painel.png)

A tela usa o horário da escola. A cada dez segundos durante a aula, consulta os check-ins válidos. A lista mostra até 12 nomes por página em ordem alfabética, com a inicial do último sobrenome. Alunos com o mesmo nome abreviado ocupam linhas separadas. O total é da aula inteira. Turmas simultâneas se alternam a cada dez segundos e a lista avança uma página a cada volta.

Na hora de término, os nomes desaparecem. Entre aulas, a tela mostra o próximo horário e consulta a grade e os avisos a cada minuto ou antes, se a próxima aula estiver prestes a começar. Se a internet cair com o painel aberto, ele tenta se reconectar sozinho. Após 90 segundos sem atualização, oculta os dados.

## Publicar um aviso

No app do professor ou gestor, abra **TV da escola**, escreva até 140 caracteres, escolha a duração e toque em **Publicar aviso**. Cada autor tem um aviso para toda a escola, até o fim do dia ou por sete dias a partir da publicação. Evite informações pessoais.

Os avisos se alternam a cada 15 segundos. Use **Atualizar aviso** para substituir o seu e reiniciar a duração ou **Retirar da TV** para removê-lo. O gestor pode retirar qualquer aviso.

[Ver a tela do professor com dados fictícios](avisos.png)

## Playlist do YouTube

No app do [professor](https://app.ecvo.com.br/professor/tv) ou do [gestor](https://app.ecvo.com.br/gestao/tv), abra **TV da escola**. Cole o link de uma playlist com o parâmetro `list` e escolha **Tocar na TV**. Use conteúdo autorizado para exibição na escola e que permita incorporação. A TV usa o player oficial do YouTube. O sistema salva o identificador da lista e os comandos.

O primeiro envio pode levar até um minuto no intervalo e dez segundos durante a aula. Depois, a TV consulta o controle a cada três segundos. Os dois perfis podem tocar, pausar, avançar, voltar, mudar o volume, repetir, substituir ou remover a lista. Se outro aparelho enviar um comando antes, confira a versão atualizada e tente de novo. **Comando enviado** confirma o registro no sistema. Confira a reprodução na TV.

Se o Chrome bloquear o som, aperte **▶** no vídeo com o controle da TV. Se um vídeo estiver indisponível, avance ou experimente outra lista. Em caso de incompatibilidade, atualize o navegador. A lista continua configurada até ser substituída ou removida. Ao reabrir o painel, a posição exata do vídeo não é recuperada.

O painel reserva 10% da altura ao cabeçalho, 74% à chamada ou à próxima aula e 16% aos avisos. Quando há espaço, o player aparece à direita. Em telas estreitas ou com menos de 200 pixels de altura, role para baixo até o vídeo para iniciar. A reprodução automática depende da visibilidade do player. **Remover** devolve toda a largura à chamada.

## Implantação

Aplique a migração `20261228010000_painel_tv` antes de habilitar a versão com o painel. A rota pública `/tv` contém apenas a interface. A API `/api/tv` verifica a credencial exclusiva do dispositivo a cada consulta. A TV não precisa de uma sessão de gestor ou professor.

Para o controle remoto, aplique também `20270102160000_playlist_tv`. A TV só carrega o YouTube quando vinculada e com playlist configurada. A consulta `/api/tv?controle` usa a mesma autenticação e retorna somente o estado da playlist.
