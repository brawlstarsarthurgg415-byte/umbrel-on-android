# Umbrel Kaggle — execução nativa

O instalador inicia a interface original do Umbrel e o backend Umbreld como processos nativos do Linux do Kaggle. Não inicia uma imagem UmbrelOS, não usa QEMU e não precisa de `/dev/kvm`.

## Instalação

Em uma célula do Kaggle Notebook:

```python
!curl -fsSL https://raw.githubusercontent.com/brawlstarsarthurgg415-byte/umbrel-on-android/feature/umbrel-kaggle/install-umbrel-kaggle.sh | bash
```

O script instala Node.js 22 localmente, instala as dependências e inicia Umbreld API em `127.0.0.1:3001` e a interface Vite em `0.0.0.0:3000`. Os dados ficam em `/kaggle/working/umbrel-data`. Use o proxy de portas do Kaggle para abrir a porta 3000.

## Limitações

O perfil Kaggle usa o modo de compatibilidade nativo do projeto e evita boot do UmbrelOS, systemd/D-Bus, reboot, alterações de rede e Docker. O ambiente desta sessão não expõe `/dev/kvm`, não tem daemon Docker e bloqueia criação de namespaces. Portanto, apps que exigem Docker Compose/OCI não executam só por instalar o Umbrel. As GPUs não substituem esses recursos.

O notebook é temporário: sessões podem parar e apagar processos/dados locais. Exporte os dados antes de encerrar a sessão.

## Diagnóstico

```bash
tail -100 /kaggle/working/.umbrel-kaggle/backend.log
tail -100 /kaggle/working/.umbrel-kaggle/ui.log
```
