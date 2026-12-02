# Integração Umbrel Android ↔ Moby Termux

Este documento descreve a arquitetura híbrida em desenvolvimento entre o
repositório Umbrel e o fork auxiliar Moby. O fork é um backend de execução; o
produto continua sendo a interface e o ciclo de vida originais do Umbrel.

## Repositórios

- Umbrel: https://github.com/brawlstarsarthurgg415-byte/umbrel-on-android
- Moby: https://github.com/brawlstarsarthurgg415-byte/moby-for-umbrel-on-android
- Branch Moby de integração em validação: `feature/hybrid-vm-lab-integration`

## Arquitetura de execução

1. **Componentes nativos Termux**: binários/scripts Android compatíveis executam
   diretamente no Termux, sem PRoot ou VM.
2. **Compose PRoot**: projetos que usam apenas o subconjunto compatível continuam
   no host via PRoot. Isso compartilha o kernel Android e não é isolamento.
3. **VM Lab compartilhado**: se algum serviço de um projeto Compose exige kernel
   Linux, recursos completos de Docker Compose ou funcionalidades não suportadas
   pelo runner local, o projeto inteiro é encaminhado para um único guest Debian
   ARM64. Isso preserva DNS e dependências entre serviços.
4. **Docker no guest**: o guest recebe Docker Engine e Docker Compose via
   cloud-init. O daemon não roda diretamente no Android.
5. **App Gateway**: o app gateway do Umbrel usa loopback para apps PRoot. Para
   apps VM Lab, o Compose injeta a publicação de `APP_PORT` no serviço indicado
   por `APP_HOST`, e QEMU encaminha essa porta para `127.0.0.1` no telefone.
6. **Termux/Android**: continua sendo o host real, com os limites de permissões,
   armazenamento e ciclo de vida do Android.

## Limites de segurança e compatibilidade

- PRoot não cria namespaces, cgroups ou uma fronteira de isolamento. Um processo
  PRoot continua sendo um processo da aplicação Termux.
- VM Lab fornece kernel Linux dentro do guest, mas QEMU continua executando com
  o UID do Termux. Não equivale a uma VM hospedada com isolamento de hypervisor
  privilegiado.
- Em Android sem root/KVM, QEMU usa TCG (emulação por software); desempenho,
  consumo de RAM, aquecimento e bateria precisam ser medidos no aparelho.
- Dispositivos físicos Android não são passados ao guest; serviços que pedem
  `devices:` são recusados.
- Bind mounts do VM Lab precisam estar dentro do HOME compartilhado do Termux.
- Portas publicadas precisam ser mapeamentos numéricos explícitos, com porta de
  host acima de 1023. O encaminhamento é loopback-only; ranges e portas
  dinâmicas não são aceitos.
- `network_mode: host` não representa a rede do Android e é recusado.
- Um projeto Compose é roteado como unidade quando precisa do VM Lab. Não
  dividimos dependências entre PRoot e Docker guest porque isso quebraria DNS,
  redes e ordem de inicialização. Componentes nativos declarados separadamente
  ainda podem ser gerenciados pelo supervisor nativo do Umbrel.

## Estado de integração

- O PR #6 do Umbrel contém o início do runtime híbrido e a integração com o
  Moby Termux, mas ainda não prova um boot real no S23+.
- O fork Moby possui uma branch de integração que combina o supervisor VM Lab,
  provisionamento Debian/Docker e encaminhamento do Compose híbrido. Essa branch
  ainda precisa passar CI e revisão antes de ser a versão fixada pelo pacote.
- O Umbrel exporta `UMBREL_ENGINE_DATA_DIR` e `UMBREL_COMPOSE_DATA_DIR` para
  que o supervisor, o app gateway e o adaptador compartilhem os mesmos diretórios.
- O erro de `chown` do diretório Tor é evitado no provider Android, que não
  tenta executar `sudo chown` no armazenamento privado do Termux.
- O proxy de desenvolvimento usa a porta UI configurada, evitando o alvo fixo
  3000 nos testes isolados.

## Critérios antes de habilitar apps em produção

1. CI Moby e Umbrel sem falhas.
2. No S23+: primeiro boot e provisionamento do guest; Docker Compose funcional.
3. Teste de app simples em PRoot e app com recursos de kernel no VM Lab.
4. Confirmar `APP_HOST/APP_PORT`, acesso pelo App Gateway, WebSocket e uploads.
5. Confirmar persistência de bind mounts, volumes Docker e estado após reinício.
6. Testar shutdown/recovery, interrupção de rede, Android encerrando processos,
   espaço livre, RAM e temperatura.
7. Só habilitar no catálogo os apps que passaram seus testes específicos.

Não declarar o catálogo inteiro compatível: cada app pode exigir kernel,
arquitetura, dispositivos, portas ou volumes diferentes.
