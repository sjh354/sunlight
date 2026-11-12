import {test} from 'node:test';
import assert from 'node:assert/strict';
import {relevantContext} from '../server/context.js';

test('local retrieval chooses matching passages within a bounded context',()=>{
 const paper='Overview '.repeat(300)+'\n'+'irrelevant '.repeat(1200)+'\nSpecific method uses zirconium catalysts for hydrogen production. '+'conclusion '.repeat(200);
 const result=relevantContext(paper,'How are zirconium catalysts used?',6500);
 assert.ok(result.length<=6500);assert.match(result,/zirconium catalysts/);assert.match(result,/Overview/);
});

import {expandLatexMacros,flattenLatex,prepareLatex} from '../server/latex.js';

test('LaTeX includes are resolved in document order without executing source',()=>{
 const result=flattenLatex({'main.tex':'\\begin{document}Start \\input{parts/method} End\\end{document}','parts/method.tex':'Method \\input{result}','parts/result.tex':'Result'});
 assert.match(result,/Start Method Result End/);
 assert.match(flattenLatex({'main.tex':'\\begin{document}\\input{latex.macro}Body\\end{document}','latex.macro':'Macro '}),/Macro Body/);
 assert.equal(flattenLatex({'main.tex':'\\begin{document}\\input{../secret.macro}\\end{document}','../secret.macro':'private'}),'');
 assert.equal(flattenLatex({'main.tex':'\\begin{document}\\input{missing}\\end{document}'}),'');
 assert.equal(flattenLatex({'main.tex':'\\begin{document}\\input{../secret}\\end{document}'}),'');
 assert.equal(flattenLatex({'main.tex':'\\begin{document}\\input{main}\\end{document}'}),'');
 assert.equal(flattenLatex({'main.tex':'\\begin{document}truncated'}),'');
});

test('LaTeX summaries separate captions, tables, footnotes and citations and omit appendix',()=>{
 const source=String.raw`\documentclass{article}\begin{document}
\section{Method} Self-attention \cite{vaswani} has benefits.\footnote{A note.}
\begin{figure}\includegraphics{secret.png}\caption{A {nested} caption}\end{figure}
\begin{table}\caption{Performance}\begin{tabular}{lr}A & 12.5\%\\\end{tabular}\end{table}
\begin{thebibliography}{9}\bibitem{vaswani} Reference one.\bibitem{other} Reference two.\end{thebibliography}
\appendix Some appendix material\end{document}`;
 const result=prepareLatex(source);
 assert.match(result,/nested.*caption/);assert.match(result,/12\.5/);assert.match(result,/A note/);assert.match(result,/vaswani/);assert.doesNotMatch(result,/secret\.png|Some appendix material|Reference two/);const details=JSON.parse(result.split('별도 자료 (LaTeX 원문):\n')[1]);assert.equal(details.references.items[0].value.key,'vaswani');
});

test('argument-free macros from the preamble are expanded before the source reaches the model',()=>{
  const source=String.raw`\documentclass{article}
\newcommand{\ours}{Muir\xspace}
\newcommand\tf{Transformer}
\def\gdn{\textsc{GDN}}
\newcommand{\both}{\ours and \gdn}
\newcommand{\vecof}[1]{\mathbf{#1}}
\begin{document}
\section{Intro}
\ours{} beats \tf and \gdn; \both. Keep \vecof{x} and \oursX as written.
\end{document}`;
  const {text,changed}=expandLatexMacros(source);
  assert.equal(changed,true);
  assert.match(text,/Muir beats Transformer and \\textsc\{GDN\}; Muir and \\textsc\{GDN\}\./);
  assert.match(text,/\\vecof\{x\} and \\oursX/);
  assert.doesNotMatch(prepareLatex(source),/\\ours(?![A-Za-z])|\\tf\b|\\gdn\b/);
  assert.equal(expandLatexMacros('\\begin{document}plain\\end{document}').changed,false);
});
