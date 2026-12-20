# Como contribuir

Antes de abrir uma solicitação de mudança, descreva o comportamento atual e o esperado. Para reproduzir um problema, use documentos fictícios. Não inclua o conteúdo do seu cofre ou dados de acesso.

## Testes e distribuição

Com Node.js 22 ou superior, rode `npm run build` e `npm test`. O build usa apenas módulos nativos e o código deste repositório. Confira também os controles com mouse e toque em um cofre de teste. Para conferir uma release, compile a tag correspondente e compare os arquivos de dist/ com os anexos. O GitHub Actions emite atestados de procedência para os três arquivos.

## Biblioteca de documentos

A distribuição inclui JSZip 3.10.1 sob a licença MIT. A partir da versão 1.0.1, o módulo 32 chama um agendador local. Os módulos 36 e 54 usam as filas nativas dos navegadores modernos, sem instalar funções globais nem criar elementos de script no DOM. A versão original fica na tag 1.0.0. Ao atualizar a biblioteca, preserve os avisos de licença e teste um ciclo completo de escrita e leitura de um documento.
