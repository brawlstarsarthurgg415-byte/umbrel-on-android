# Instaladores Umbrel Mobile e Umbrel Kaggle

Os instaladores baixam o projeto oficial deste repositório, na branch `feature/umbrel-kaggle`, e preparam as dependências de cada ambiente. Eles não apagam diretórios existentes.

## Umbrel Mobile (Android / Termux)

No Termux nativo (não dentro do Ubuntu/proot):

```bash
curl -fsSL https://raw.githubusercontent.com/brawlstarsarthurgg415-byte/umbrel-on-android/feature/umbrel-kaggle/install-umbrel-mobile.sh | bash
```

O instalador chama o instalador Android/Termux já mantido em `platforms/android-termux/install.sh`. Ele prepara as dependências do host e o QEMU; a execução da VM e a validação dos serviços são etapas separadas.

## Umbrel Kaggle

Em uma célula de código do Kaggle Notebook:

```bash
!curl -fsSL https://raw.githubusercontent.com/brawlstarsarthurgg415-byte/umbrel-on-android/feature/umbrel-kaggle/install-umbrel-kaggle.sh | bash
```

O instalador instala QEMU/OVMF e ferramentas de download, clona o projeto e executa o preflight. Ele não declara o UmbrelOS iniciado: a inicialização da imagem oficial e o acesso web precisam ser testados na sessão Kaggle.

## Segurança e limitações

- Não execute estes instaladores com `sudo` no Android.
- Os scripts recusam sobrescrever pastas de destino existentes.
- Kaggle é temporário; arquivos podem desaparecer quando a sessão termina.
- O UmbrelOS oficial é um sistema operacional completo, não um pacote que se instala sobre o Termux. O alvo Mobile usa a implementação/VM do projeto; o alvo Kaggle prepara uma VM x86_64.
