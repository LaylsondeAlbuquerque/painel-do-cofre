# Painel do Cofre

Encontre um arquivo pelo assunto, mesmo quando esqueceu a pasta. O painel reúne notas, PDFs e documentos do Office em três visualizações dentro do Obsidian. A interface está em português.

## Primeiros passos

1. Abra a paleta de comandos e escolha **Painel do Cofre → Abrir painel**.
2. Em **Tags**, navegue por etiquetas aninhadas, como `#estudo/linguagem`, e alterne entre lista e pastas. Agrupe por tipo para separar notas e documentos.
3. Em **Grafo**, explore as conexões pelas tags em comum. Use Ctrl ao passar o mouse ou pressione um ponto no celular para destacar relações.
4. Em **Assuntos**, monte coleções por tema. Um documento pode aparecer em várias coleções sem mudar de lugar no explorador.

Para iniciar com o painel aberto ou refazer os índices ao entrar no cofre, ative as respectivas opções nas configurações. As duas são opcionais.

## Edição e armazenamento

Na primeira ativação, o plugin lê os metadados disponíveis e cria os índices `Tags.md` e `Ligações.md` em `Sistema/Painel do Cofre`. As listas geradas são atualizadas entre marcadores. Guarde comentários pessoais fora desses trechos. Sincronize também as coleções nessa pasta se usar mais de um dispositivo.

Clique com o botão direito em um arquivo ou use **+** na aba Tags para editar etiquetas. A edição de uma tag pode mudar as propriedades e o texto das notas ou as palavras-chave dos documentos. Confira a quantidade de arquivos antes de renomear uma árvore inteira. Mantenha uma cópia de segurança, especialmente antes de edições em lote. **Excluir do cofre** remove o próprio arquivo conforme a preferência do Obsidian. Retirar de uma coleção desfaz a relação.

- **Office**. O painel consulta e edita localmente palavras-chave com `#` em DOCX, XLSX e PPTX compatíveis. Arquivos protegidos ou assinados podem impedir alterações. A lista de metadados é armazenada em cache no aparelho.
- **PDF**. A edição exige o [PDF Marcacoes](https://community.obsidian.md/plugins/pdf-marcacoes) ativo e compatível. O painel lê o catálogo `Sistema/Marcações de PDF/Tags dos PDFs.json`. Alguns PDFs usam apenas o catálogo. Consulte as opções de privacidade e tradução desse plugin antes de ativá-lo.
- **Grafô**. Quando instalado e ativo, permite abrir projetos diretamente pelo painel.
- **Léxico**. A busca BDAG só aparece quando encontra um localizador ou transcrições locais compatíveis. O plugin não distribui livros nem dados de pesquisa.

O painel não envia conteúdo a servidores e não inclui telemetria. O compartilhamento de notas e índices depende das configurações de sincronização do seu cofre.

## Novidades da versão 1.0.2

Ajustes de compatibilidade nos estilos das barras de ferramentas e de rolagem. O filtro de índices no grafo continua destacado quando está ativo. A organização das notas e das coleções permanece igual.

## Instalação

No catálogo da comunidade, procure **Painel do Cofre** e ative o plugin após instalar. Para instalar manualmente, baixe os três arquivos individuais em [Releases](https://github.com/LaylsondeAlbuquerque/painel-do-cofre/releases/latest). Confira se os arquivos main.js, manifest.json e styles.css ficam diretamente em `.obsidian/plugins/painel-do-cofre/`. Recarregue o Obsidian. Ao atualizar, preserve data.json.

## Installation

Find **Painel do Cofre** in Community plugins, install it and enable it. For manual installation, download main.js, manifest.json and styles.css from the same GitHub release into `.obsidian/plugins/painel-do-cofre/` and reload Obsidian.

## Usage

Open the command palette and choose **Painel do Cofre → Abrir painel** to explore tags, view the tag graph or build subject collections. The interface is in Portuguese.

## Contribuição

Com Node.js 22 ou mais recente, execute `node build.js` e `node --test test.js`. O código principal está em panel.js. O build gera os arquivos de instalação em dist/. Os testes opcionais `node test-browser.cjs` e `node test-gestures.cjs` usam Playwright com Chromium ou o navegador definido em CHROME_PATH.

[Relate problemas](https://github.com/LaylsondeAlbuquerque/painel-do-cofre/issues) com a versão do Obsidian, o sistema e um exemplo sem dados pessoais. Desenvolvimento com auxílio de IA. Licença [GPL-3.0-only](LICENSE). Inclui JSZip sob a [licença MIT](LICENSE-jszip.txt).
