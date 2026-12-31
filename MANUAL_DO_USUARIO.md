# SMK37 Live Layers — manual do usuário

Este manual descreve o firmware **1.7.0** e o simulador correspondente. O projeto é independente e desenvolvido para o **M-VAVE SMK-37 Pro**. Não presuma que o pacote funcione no Elite, no MKE-P37 ou em outro instrumento.

Para orientações antes de instalar, leia [instalação e recuperação](DOCs/install-safety.md). O procedimento completo de primeira instalação a partir do firmware original ainda não foi validado para esta versão. Preserve um backup completo do instrumento, incluindo a calibração, além dos backups de dados feitos no simulador.

## Índice

- [Conceitos e controles](#conceitos-e-controles)
- [Escolher o modo](#escolher-o-modo)
- [Modo MIDI](#modo-midi)
- [Modo synth e performance](#modo-synth-e-performance)
- [Catálogo e favoritos](#catálogo-e-favoritos)
- [Editar uma camada e salvar](#editar-uma-camada-e-salvar)
- [Efeitos](#efeitos)
- [Páginas de síntese e arpejador](#páginas-de-síntese-e-arpejador)
- [Simulador, biblioteca e backups](#simulador-biblioteca-e-backups)
- [Diagnóstico e dúvidas frequentes](#diagnóstico-e-dúvidas-frequentes)

## Conceitos e controles

**K1–K8** são os knobs da esquerda para a direita; **F1–F4**, os faders; **P1–P16**, os pads na ordem do painel. Os nomes em maiúsculas, como **PARA**, são botões físicos. Um toque e uma pressão mantida podem ter funções diferentes.

| Termo | O que significa |
| --- | --- |
| Timbre ou patch | Um som individual do catálogo de fábrica ou uma voz DX7 importada. |
| Favorito | Uma referência a um timbre, sem guardar ajustes próprios. Há 128 posições. |
| Camada ou layer | Uma parte da performance: EP1, EP2 ou PAD. Os nomes não limitam o tipo de timbre que pode ser usado. |
| Performance, cena ou preset | Combinação de até três camadas e seus ajustes. Existem 16 posições compartilhadas entre o painel e o computador. |
| Envio ou send | Quantidade do sinal de uma camada encaminhada a um efeito. |

O catálogo de fábrica tem 349 entradas. O banco de usuário comporta até 48 vozes DX7 importadas. Um timbre pode aparecer no catálogo sem estar nos favoritos.

## Escolher o modo

Ao ligar, a tela de abertura mostra **SMK37 LIVE LAYERS** e a versão. Em seguida, o instrumento abre o modo selecionado anteriormente quando essa configuração foi salva.

Segure **PATCH** por aproximadamente um segundo para alternar entre:

- **MIDI CONTROLLER:** teclas e controles enviam MIDI ao computador ou celular; o áudio produzido pelo host pode retornar pelo USB e sair pelo SMK.
- **SYNTH:** o próprio SMK gera o som e mostra a tela de performance com EP1, EP2 e PAD.

Um toque curto em PATCH não faz essa troca. Para ouvir um instrumento virtual no modo MIDI é necessário que o aplicativo no host receba o MIDI e envie áudio ao SMK; o teclado sozinho não cria o som desse aplicativo.

## Modo MIDI

### Tocar e usar os controles

Na tela inicial aparecem o volume de saída e as curvas de velocity. Ao tocar ou mover um controle, o visor mostra temporariamente a atividade correspondente. O cabeçalho inclui o indicador de bateria.

No perfil padrão, as teclas usam o canal 1 e vão de **C3 (nota MIDI 48) a C6 (84)** na oitava central. Os pads enviam notas 36–51 no canal 10. Os mapeamentos e canais podem ser personalizados no computador; ao seguir uma configuração diferente, os valores abaixo podem mudar.

| Controle | Comportamento padrão |
| --- | --- |
| OCT− / OCT+ | Deslocam o teclado em oitavas; juntos retornam ao centro. |
| Pedal | Sustain, CC64. |
| Rodas | Pitch bend e modulação CC1. |
| FADER BANK | Alterna os bancos dos quatro faders: CC20–23 e CC24–27. |
| KNOB BANK | Alterna os bancos de K1–K7: CC70–76 e CC102–108. |
| K8 | Ajusta o volume geral da saída de áudio; não envia CC7. |
| Pads | Podem ser configurados como notas, CC momentâneo ou CC toggle, com canal e cor próprios. Pads em modo nota também podem enviar aftertouch. |

Para um pad **toggle**, cada toque alterna o CC entre ligado e desligado. No aplicativo receptor, confira o mesmo número de CC e canal MIDI configurados para o pad.

### GLOBE: configurações MIDI

Toque **GLOBE** para abrir a tela; toque GLOBE novamente para cancelar. **PARA** salva e fecha. Se a gravação não puder ser concluída, aparece uma mensagem de falha e é possível tentar novamente ou cancelar.

| Knob | Ajuste |
| --- | --- |
| K1 | Curva de velocity das teclas: HARD, BALANCED, SOFT ou FIXED (110). |
| K2 | Curva de velocity dos pads. |
| K3 | Faixa de pitch bend, de 1 a 12 semitons. O instrumento envia a configuração ao host, que precisa reconhecê-la para aplicar a mesma faixa. |
| K4 | Duplicação de oitava: OFF, DOWN, UP ou BASS DOWN. |
| K5 | Retorno de áudio USB em STEREO ou MONO. |
| K8 | Inicia ou finaliza a calibração das rodas. |

HARD responde de forma mais contida, BALANCED aumenta a resposta, SOFT facilita velocities altas e FIXED envia sempre 110. As três curvas dinâmicas partem de 25; FIXED não varia com o toque. Perfis antigos que usavam LINEAR passam a HARD; os que usavam BOOST passam a FIXED e devem ser revisados.

K4 e K5 podem ser experimentados com a tela aberta. Salve com PARA para manter a configuração. As teclas físicas no MIDI e no synth, e os pads MIDI configurados como nota, usam piso de velocity 25; o aftertouch dos pads é independente.

**BASS DOWN:** acrescenta uma nota uma oitava abaixo da nota mais grave elegível quando ela é tocada. Ao soltar a nota grave, não promove automaticamente outra tecla que já estava pressionada: aguarde uma nova pressão. O pedal é considerado; há uma janela de um segundo para liberar a seleção do baixo sustentado. Repetir a mesma nota pode reativar a duplicação. O resultado audível do sustain também depende do instrumento virtual.

**Calibração das rodas:** deixe a roda de pitch no centro e toque K8 para iniciar. Mova as duas rodas por seus extremos, retorne o pitch ao centro e toque K8 novamente para concluir. Se aparecer falha, repita; após uma calibração válida, use PARA para salvar. As configurações são locais ao instrumento.

**Áudio USB:** MONO soma os canais esquerdo e direito para fornecer o mesmo mix aos dois lados; STEREO mantém os canais separados. O firmware aplica ganho automático e um limitador de picos, sem controle específico na tela. K8 continua controlando o volume geral fora do GLOBE.

### Diagnóstico MIDI

Pressione **SEQ REC** no modo MIDI para abrir ou fechar o diagnóstico de áudio. Ele mostra níveis digitais e contadores do retorno USB. **USB FALTA** conta ocorrências em que faltaram amostras para um bloco; a tela não mede o volume acústico nem prova, sozinha, a origem de uma falha.

## Modo synth e performance

A tela principal apresenta as três camadas, seus timbres, estados, volumes e atividade, além da cena, banco de pads e bateria. Setas **< / >** selecionam a camada em foco sem trocar seu timbre. K1, K2 e K3 percorrem os favoritos disponíveis de EP1, EP2 e PAD, respectivamente; ao girar um deles, a camada correspondente também passa a ser o foco. A troca de timbre encerra notas ativas: prefira fazê-la entre frases.

F1, F2 e F3 ajustam os volumes das camadas; F4 ajusta o volume master. Se um fader não responder logo após mudar de contexto, mova-o até alcançar ou cruzar o valor salvo: é a retomada suave. K8 ajusta o volume geral físico. OCT−/+ altera a oitava geral das teclas físicas.

### Pads e cenas

P1–P8 selecionam cenas. Um toque curto em **KNOB BANK + FADER BANK** juntos alterna entre o banco das cenas 1–8 e o das cenas 9–16.

| Pads | Banco 1 |
| --- | --- |
| P9 / P10 / P11 | Ligam ou desligam EP1 / EP2 / PAD. |
| P12 | Silencia as camadas e depois restaura a combinação anterior. |
| P13 / P14 / P15 | Abrem os efeitos individuais de EP1 / EP2 / PAD. |
| P16 | Abre os efeitos gerais. |

No **banco 2**, P16 abre ou fecha o diagnóstico de áudio. O limite normal é de até **10 vozes compartilhadas**, com até três vozes no PAD; uma tecla tocando duas camadas pode consumir mais de uma voz. Com muitas notas e efeitos pode haver sobrecarga e cortes de áudio.

## Catálogo e favoritos

1. Na performance, selecione a camada com as setas ou com seu knob e pressione **KNOB BANK**.
2. Use as setas para mudar de categoria, **K1** para percorrer timbres e **K2** para avançar ou voltar grupos de 16. Os pads selecionam posições do grupo. A categoria **DX7 USER** reúne as vozes DX7 instaladas, mesmo fora dos favoritos.
3. Toque para experimentar. Enquanto o catálogo está aberto, somente o timbre escolhido é ouvido, usando o volume da camada de destino. Os faders e OCT−/+ continuam funcionando.
4. Pressione **KNOB BANK** para aplicar o timbre à camada. Pressione **FADER BANK** para voltar sem trocá-lo. Para preservar a performance depois de confirmar, salve um preset.

No catálogo, pressione **SEQ REC** para adicionar ou remover o timbre dos favoritos; a estrela indica que ele está na lista. A inclusão usa a primeira posição depois da última ocupada e, se necessário, uma lacuna anterior. Se a lista estiver cheia, aparece um aviso. Ao remover um timbre, suas referências repetidas são retiradas sem deslocar as demais posições. Para escolher posições e reorganizar em lote, use a Biblioteca no computador.

## Editar uma camada e salvar

Na performance, selecione EP1, EP2 ou PAD e pressione **PARA**. Os ajustes pertencem à camada em foco; as outras camadas ligadas continuam audíveis.

| Knob | Ajuste da camada |
| --- | --- |
| K1 | Oitava relativa, de −2 a +2. |
| K2 | Afinação fina, de −100 a +100 cents. |
| K3 | Pan, posição entre esquerda e direita. |
| K4 | Resposta ao pedal de sustain: gire à direita para ligar, à esquerda para desligar. |
| K5 | Resposta ao pitch bend: direita liga, esquerda desliga. |
| K6 | Ação da mod wheel: DEFAULT, OFF, FILTER, BRIGHT, SWELL ou REVERB. |

A oitava relativa acompanha a geral. Por exemplo, se EP2 estiver uma oitava acima de EP1, a diferença continua ao mudar a oitava geral. A transposição geral das teclas físicas não é aplicada a notas MIDI externas. Pressione **PARA** para sair: as alterações ficam em uso, mas ainda não foram salvas.

### Salvar um preset pelo painel

1. Na performance ou no editor, pressione **BT**.
2. Escolha uma das 16 posições com **K1**. Se estiver ocupada, a tela mostra os três timbres e seus estados.
3. Pressione **CHORD** para confirmar a substituição ou **BT** para cancelar.

O preset guarda as configurações de camada, volumes, envios e estados dos efeitos, parâmetros gerais dos efeitos e BPM. As páginas de síntese usam quatro controles de timbre guardados por camada: ajustes que não correspondam a esses controles **não devem ser presumidos como salvos**. Favoritos guardam somente a referência ao timbre. Salve a performance antes de fazer backup dos presets.

Nos padrões de fábrica da versão 1.6.17, o preset 1 usa FM6 Piano 1 nas duas primeiras camadas, com EP2 uma oitava acima e FINE em +10; o PAD de cordas começa desligado. Os três presets de fábrica anteriores ocupam as posições 2 a 4. Os padrões são carregados quando não há um banco salvo válido; não substituem automaticamente um banco salvo que seja carregado. Faça backup dos seus presets antes de trocar o firmware: a preservação durante a atualização não é garantida.

## Efeitos

### Efeitos individuais

Na performance com banco de pads 1, pressione **P13**, **P14** ou **P15** para abrir os efeitos de EP1, EP2 ou PAD. Uma tela reúne:

| Knob | Função |
| --- | --- |
| K1 | Envio de chorus. |
| K2 | Envio de delay. |
| K3 | Envio de reverb. |
| K4 | Envio de drive. |
| K5 | Cutoff do PAD, somente na tela do PAD. |

Pressione o mesmo pad ou **FX** para sair. Segure **SEQ PLAY** por um segundo para zerar os quatro envios daquela camada; no PAD, o cutoff retorna a 127. Os parâmetros gerais dos efeitos não são zerados.

### Efeitos gerais

Pressione **FX** ou **P16**. P16 percorre **chorus → delay → reverb → drive** e, depois da última página, fecha a tela. **FX** também fecha.

| Efeito | Controles gerais |
| --- | --- |
| Chorus | K1 rate; K2 depth. |
| Delay | K1 divisão rítmica; K2 feedback; K3 tone; K4 BPM global. |
| Reverb | K1 tamanho; K2 damping; K3 pré-delay. |
| Drive | K1 tipo; K2 intensidade; K3 tone. |

Em todas as páginas gerais, **K5** ajusta juntos os envios de EP1 e EP2; a tela mostra a média e a diferença entre eles é mantida até um dos valores alcançar o limite. O PAD não é alterado por K5. **K6** liga ou desliga o efeito atual; seu estado é salvo no preset.

Segure **SEQ PLAY** por um segundo na tela geral para zerar o envio **do efeito atual nas três camadas**, sem zerar seus parâmetros de tempo ou caráter. Desligar um efeito ou zerar seus envios silencia sua saída com transição curta; não conte com uma cauda longa após desligá-lo.

O BPM do delay é global e também é usado pelo arpejador. Ele é salvo no preset. No modo synth, clock e comandos de transporte MIDI externos não controlam esse tempo.

## Páginas de síntese e arpejador

Na performance, selecione a camada primeiro. O botão abre seu grupo de páginas; pressioná-lo novamente avança e, depois da última página disponível, retorna à performance. Os parâmetros exatos e valores aparecem na tela.

| Botão | Páginas e controles |
| --- | --- |
| ARP | Arpejador: K1 modo, K2 divisão, K3 oitavas, K4 gate. Pressione novamente para sair. |
| NOTE REPEAT | LFO e LFO DEST: forma, velocidade, atraso e fase; depois quantidades de modulação de pitch, PWM, filtro e amplitude. |
| SCALE | OSC 1, OSC 2, OSC MOD, FILTER e FILTER+. Incluem formas de onda, níveis, ruído, afinação e parâmetros de filtro. |
| CHORD | AMP ENV: ataque, decay, sustain e release. No motor SYN, a página seguinte é FILTER ENV. |
| GLOBE | POLYPHONY e OUTPUT: modo de voz, uníssono, detune, glide e parâmetros de saída do timbre. |

As páginas detalhadas de oscilador, filtro, LFO, polifonia e saída são do motor **SYN**. Nos outros motores, ARP e AMP ENV estão disponíveis, exceto no motor DRM, que bloqueia páginas de timbre. Uma função não disponível pode ser pulada ou mostrar um aviso. Os desenhos de forma de onda são prévias visuais; os modos aleatórios são ilustrativos.

## Simulador, biblioteca e backups

O simulador funciona no computador e contém uma representação do SMK, tela ampliada, editor MIDI e Biblioteca. Para construí-lo e iniciá-lo, siga [as instruções de desenvolvimento](src/web/sim/README.md). No navegador, clique em **Iniciar áudio** para ouvir pelo computador.

O simulador inicia na performance do modo synth. Durante a sessão, segure **PATCH** para alternar entre synth e MIDI. Essa escolha de inicialização não altera o comportamento do SMK físico.

Para conectar o SMK, use **Conectar SMK** no topo, permita MIDI e mensagens SysEx quando o navegador solicitar e, se necessário, selecione as portas de entrada e saída. Apenas conectar não grava configurações. O simulador não reproduz o caminho físico de retorno de áudio USB do SMK.

### Perfis da aba MODO MIDI

Os quatro perfis A–D permitem ajustar canais, notas, tipos e cores dos pads, CCs dos knobs e faders e curvas. Abra somente a seção que deseja editar. Leia o perfil do teclado para comparar; prepare o perfil escolhido antes de aplicar ou gravar no SMK. **Aplicar sem salvar** é temporário; **Salvar no teclado** grava após confirmação.

**Salvar arquivo de perfis** guarda os quatro perfis no computador; **Abrir arquivo de perfis** os carrega no navegador. Abrir um arquivo não grava automaticamente no teclado. Para restaurar, revise o perfil, prepare-o e use a ação de gravação no SMK.

### Biblioteca: importar DX7

1. Em **Importar vozes DX7**, abra um arquivo `.syx` de uma voz ou um banco de 32 vozes. Busque pelo nome e selecione uma ou mais vozes; Ctrl ou Shift auxiliam a seleção múltipla.
2. Use **Atualizar timbres instalados** para consultar os 48 espaços. Escolha o primeiro destino numérico e confira se alguma posição ocupada será substituída.
3. Use **Enviar voz** ou **Enviar seleção em lote**. O lote segue a ordem de seleção, solicita confirmação e confere cada gravação por leitura.

Se o lote parar ou for cancelado, algumas posições podem já ter sido gravadas. Atualize a consulta antes de repetir. Substituir uma voz DX7 usada por favoritos ou presets pode alterar o som deles.

### Biblioteca: organizar favoritos

1. Em **Favoritos do SMK**, clique em **Ler favoritos e timbres do SMK**.
2. Busque ou filtre os timbres de fábrica por motor e veja também os DX7 instalados. Selecione um ou mais timbres e use **Ouvir último selecionado** para experimentar no computador.
3. Escolha a posição e use **Favoritar seleção em sequência**. Os botões de subir, descer e remover alteram a lista preparada no computador; **Ouvir favorito** permite experimentar a posição escolhida.
4. Clique em **Gravar favoritos no SMK** para transferir a lista. Alterar a lista no navegador, por si só, não a grava no teclado.

### Biblioteca: montar uma performance

Em **Montar performance**, atualize os timbres instalados e escolha um timbre para cada layer. **Aplicar ao vivo** usa a performance no instrumento sem salvá-la como preset; para aplicar, deixe o synth na tela PERFORMANCE, sem notas ou vozes ativas. Para guardar, escolha uma posição de 1 a 16 e use **Salvar preset no SMK**: a posição ocupada será substituída.

### Backups: ler, guardar e restaurar

Os backups são arquivos JSON separados no computador. **Atualizar timbres instalados** apenas consulta; não obriga a salvar backup. Já os botões **Ler SMK e salvar backup** leem o instrumento e baixam um arquivo.

| Dados | Como restaurar |
| --- | --- |
| DX7 | Abra o backup DX7 e envie as posições ao SMK. A restauração grava as posições ocupadas no arquivo. |
| Favoritos | Abra o backup, clique em **Ler favoritos e timbres do SMK** para comparar e habilitar a gravação, confira a lista e use **Gravar favoritos no SMK**. |
| Presets | Abra o backup e escolha **Restaurar os 16 presets no SMK**; todas as posições originais são restauradas, inclusive as vazias. |
| Perfis MIDI | Abra o arquivo de perfis na aba MODO MIDI, prepare e grave o perfil desejado. |

Se os presets usam vozes DX7, restaure primeiro as vozes nas posições originais. Backups de presets anteriores à versão 1.4.0 usam outro formato e não são restaurados nesse banco unificado. Uma falha de validação do banco principal pode levar a um pedido de inicialização; leia a mensagem antes de confirmar, pois dados não legíveis podem ser substituídos. Após uma transferência interrompida, consulte novamente o SMK.

Esses backups de configuração **não são um backup completo da flash** e não substituem cópia de calibração, boot e demais dados únicos do aparelho.

## Diagnóstico e dúvidas frequentes

**Como abrir o diagnóstico synth?** Segure **KNOB BANK** por cerca de 0,7 segundo; ele fecha ao soltar. Para mantê-lo aberto, selecione o banco de pads 2 na performance e toque P16; toque novamente para fechar. A tela mostra tempo de áudio, picos, atrasos e vozes; não representa o uso total de CPU.

**Por que um timbre escolhido no catálogo não permanece após reiniciar?** Confirmar com KNOB BANK altera a performance em uso. Salve-a com BT → K1 → CHORD para guardar no preset.

**Por que um timbre não aparece ao girar o knob da camada?** Na performance, K1–K3 percorrem favoritos. Abra o catálogo para acessar também as categorias de fábrica e DX7 instalados.

**Por que não ouço o computador ou celular no modo MIDI?** Confira o cabo USB, o reconhecimento da interface de áudio pelo aplicativo, a saída selecionada e K8. MIDI e áudio são conexões diferentes: ver eventos MIDI não garante que o retorno de áudio esteja configurado.

**Por que a tela de salvar informa que não concluiu?** Pare o áudio USB e tente novamente; se continuar falhando, registre a mensagem e preserve seus backups. Não faça erase ou recuperação para resolver uma dúvida de navegação.

**Por que o pitch bend no aplicativo tem outra amplitude?** O ajuste em GLOBE envia a faixa configurada, mas o instrumento virtual precisa aceitar essa mensagem ou ter sua própria faixa ajustada.

**As configurações da Biblioteca são gravadas automaticamente?** Não. Ler, ouvir e preparar listas no computador são ações distintas de aplicar ou gravar no SMK. Confira os avisos de substituição antes de confirmar.
