# Umbrel Kaggle — execução nativa

O instalador inicia a interface original do Umbrel e o backend Umbreld como processos nativos do Linux do Kaggle. Não inicia uma imagem UmbrelOS, não usa QEMU e não precisa de `/dev/kvm`.

## Instalação

Em uma célula do Kaggle Notebook:

```python
!curl -fsSL https://raw.githubusercontent.com/brawlstarsarthurgg415-byte/umbrel-on-android/feature/kaggle-udocker-compose/install-umbrel-kaggle.sh | bash
```

O script instala Node.js 22 localmente, instala as dependências e inicia Umbreld API em `127.0.0.1:3001` e a interface Vite em `0.0.0.0:3000`. Os dados ficam em `/kaggle/working/umbrel-data`.

Depois da instalação, execute esta célula Python no mesmo Notebook para mostrar o link da sessão:

```python
%run /kaggle/working/umbrel-on-android/kaggle/open_umbrel.py
```

## Execução de aplicativos

O instalador agora tenta preparar automaticamente uma alternativa sem daemon:
- **udocker 1.3.17** executa imagens OCI/Docker no espaço do usuário, usando PRoot.
- **ucompose** traduz um subconjunto do Docker Compose para udocker. O código upstream fica fixado em um commit, é verificado pelo hash Git do arquivo e recebe uma pequena adaptação para o modo root do Kaggle.
- A integração com a App Store só é ativada depois de um teste real de pull, execução de imagem, `compose config`, `up`, `ps` e `down`. Se o teste falhar, o painel e a API continuam funcionando e a instalação de apps Docker permanece bloqueada.

**Não é Docker Engine e não executa todos os apps do Umbrel.** Os containers compartilham a rede do host: não há redes isoladas, DNS entre serviços nem publicação/isolamento de portas Docker. Também não há build de imagens, execução automática das políticas `restart`, monitoramento de `healthcheck` ou sidecars Tor. Essas opções podem ser ignoradas pelo ucompose. Apps com serviços múltiplos que dependem de nomes de serviço, redes próprias ou portas conflitantes podem falhar. O app precisa fornecer imagens pré-construídas e funcionar em rede compartilhada.

## Segurança

O Kaggle executa o notebook como root, então o instalador precisa usar `udocker --allow-root`. **Isso não oferece isolamento de segurança equivalente ao Docker.** Um aplicativo pode acessar arquivos e recursos disponíveis ao processo do notebook. Instale somente imagens de fontes confiáveis; não use esse modo para testar imagens aleatórias ou aplicativos desconhecidos. Para aplicativos não confiáveis, use um host com Docker Engine e isolamento real.

O projeto alternativo ucompose é mantido em [jimkardy/ucompose-for-udocker](https://github.com/jimkardy/ucompose-for-udocker), e o runtime em [indigo-dc/udocker](https://github.com/indigo-dc/udocker). O aviso MIT de ucompose está em `kaggle/third-party/ucompose-LICENSE`.

## Diagnóstico

```bash
tail -100 /kaggle/working/.umbrel-kaggle/backend.log
tail -100 /kaggle/working/.umbrel-kaggle/ui.log
tail -100 /kaggle/working/.umbrel-kaggle/userland-compose.log
```

O notebook é temporário: sessões podem parar e apagar processos/dados locais. Exporte os dados antes de encerrar a sessão.
