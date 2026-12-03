# VM Lab — guest Linux compartilhado

O VM Lab é gerenciado pelo binário **Termux Engine** do fork Moby. O Umbrel
não deve iniciar um segundo QEMU nem exigir um disco criado manualmente.

## Como funciona

- O supervisor do Moby cria e mantém um único guest Debian 13 ARM64.
- A primeira inicialização baixa a imagem cloud verificada e usa cloud-init
  para configurar Docker Engine, Docker Compose, SSH e suporte binfmt para
  imagens AMD64.
- Somente `~/umbrel-data` (ou o caminho definido em `UMBREL_DATA_DIR`) é compartilhado com o guest por 9p; o restante do HOME do Termux permanece privado.
- O Docker API proxy e as portas publicadas ficam vinculados ao loopback do
  telefone; o daemon Docker do guest não é exposto diretamente à LAN.
- O Termux Compose decide o backend por aplicativo: projetos PRoot-safe
  continuam no host; projetos que exigem kernel Linux ou Compose completo são
  encaminhados juntos para o guest. Dependências de um mesmo projeto não são
  divididas entre host e guest.
- O app gateway recebe um encaminhamento local para APP_PORT, de modo que
  aplicativos no guest possam continuar acessíveis pelo proxy do Umbrel.

## Comandos

Na console do Umbrel:

- `vm-lab status` — mostra o estado do guest.\n- `vm-lab stop` — desliga o guest sem apagar o disco nem os dados persistentes.
- `vm-lab doctor` — verifica se o guest está pronto.
- `vm-lab start` — solicita o provisionamento/boot. A primeira inicialização
  pode demorar bastante por causa do download e instalação do Docker.

O VM Lab inicia sob demanda quando um app precisa dele. Não há comando `stop`
na console para evitar desligar o guest enquanto outros aplicativos o usam.

## Limites atuais

- QEMU usa TCG em Android sem root/KVM; desempenho será inferior a Docker nativo.
- Dispositivos físicos Android não são passados para o guest.
- Bind mounts precisam estar dentro do HOME compartilhado do Termux.
- Portas publicadas precisam ser mapeamentos numéricos explícitos e usar
  portas de host acima de 1023; ranges e portas aleatórias não são aceitos.
- `network_mode: host` não equivale à rede do Android e é recusado.
- PRoot continua compartilhando o kernel Android e não é uma VM/sandbox.
- A validação final exige boot real, pulls, start/stop, portas, dados persistentes,
  desligamento e recuperação no S23+. CI Linux não comprova desempenho ou
  compatibilidade no aparelho.
