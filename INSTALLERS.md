# Instaladores Umbrel Mobile e Umbrel Kaggle

Os instaladores baixam este repositório e preparam as dependências de cada ambiente. Eles não apagam diretórios de destino existentes.

## Umbrel Mobile (Android / Termux)

No Termux nativo (não dentro do Ubuntu/proot):

```bash
curl -fsSL https://raw.githubusercontent.com/brawlstarsarthurgg415-byte/umbrel-on-android/feature/umbrel-kaggle/install-umbrel-mobile.sh | bash
```

O instalador chama o instalador Android/Termux mantido em `platforms/android-termux/install.sh`. Ele prepara as dependências do host e o runtime móvel do projeto; o diagnóstico em `platforms/android-termux/doctor.sh` mostra os recursos disponíveis no aparelho.

## Umbrel Kaggle

Em uma célula de código do Kaggle Notebook:

```python
!curl -fsSL https://raw.githubusercontent.com/brawlstarsarthurgg415-byte/umbrel-on-android/feature/kaggle-udocker-compose/install-umbrel-kaggle.sh | bash
```

O alvo Kaggle executa a interface e o backend nativamente. Não usa KVM. O instalador também tenta habilitar um runtime comunitário sem daemon (udocker + ucompose); ele só habilita a integração com a App Store quando os testes de imagem e Compose passam.

**Compatibilidade parcial:** udocker/ucompose não são substitutos completos do Docker Engine. Não oferecem redes isoladas, publicação de portas, build de imagens, reinício automático nem monitoramento de saúde. Apenas apps que funcionam com imagens pré-construídas e rede compartilhada podem executar. Se o teste automático falhar, o painel permanece disponível, mas a instalação dos apps Docker fica desativada. Como o Kaggle executa o notebook como root e o udocker não é uma barreira de segurança robusta, instale somente imagens de fontes confiáveis; para imagens desconhecidas, use um host com Docker Engine.

Após a instalação, abra o painel executando:

```python
%run /kaggle/working/umbrel-on-android/kaggle/open_umbrel.py
```

## Limitações gerais

- Não execute os instaladores com `sudo` no Android.
- Os scripts recusam sobrescrever pastas de destino existentes.
- Kaggle é temporário; arquivos podem desaparecer quando a sessão termina.
