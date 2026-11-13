import {test} from 'node:test';
import assert from 'node:assert/strict';
import {relevantContext} from '../server/context.js';

test('local retrieval chooses matching passages within a bounded context',()=>{
 const paper='Overview '.repeat(300)+'\n'+'irrelevant '.repeat(1200)+'\nSpecific method uses zirconium catalysts for hydrogen production. '+'conclusion '.repeat(200);
 const result=relevantContext(paper,'How are zirconium catalysts used?',6500);
 assert.ok(result.length<=6500);assert.match(result,/zirconium catalysts/);assert.match(result,/Overview/);
});

import {expandLatexMacros,flattenLatex,latexCaptions,latexEquations,prepareLatex} from '../server/latex.js';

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

test('figure, table and algorithm captions are listed in order with the text before math or citations',()=>{
  const source=String.raw`\newcommand{\ours}{dNaViT}
\begin{document}
\begin{figure*}[t]\includegraphics{a.pdf}\caption{\textbf{Overview of \ours{}.} Codes condition a decoder~\cite{x}.}\end{figure*}
\begin{figure}\begin{subfigure}{.5\linewidth}\caption{Left part only}\end{subfigure}\caption{Two panels compared side by side.}\end{figure}
\begin{table}\caption[Short]{Results on ImageNet with $k=4$ groups.}\end{table}
% \begin{figure}\caption{Commented out figure caption}\end{figure}
\begin{algorithm}\caption{Training loop for the tokenizer}\end{algorithm}
\captionof{figure}{A figure placed outside a float.}
\begin{figure}\caption{$x$}\end{figure}
\end{document}`;
  assert.deepEqual(latexCaptions(source),[
    {kind:'figure',text:'Overview of dNaViT. Codes condition a decoder'},
    {kind:'figure',text:'Two panels compared side by side.'},
    {kind:'table',text:'Results on ImageNet with'},
    {kind:'algorithm',text:'Training loop for the tokenizer'},
    {kind:'figure',text:'A figure placed outside a float.'}]);
  assert.deepEqual(latexCaptions(''),[]);
});

test('display equations are listed with their numbers, TeX and the plain text around them',()=>{
  const source=String.raw`\begin{document}
The mean residuals after layer $\ell$ yield two unit directions and their combination,
\begin{equation}u_\ell = a - b \label{eq:u}\end{equation}
with $\beta=0.5$. The total objective sums both reconstruction terms:
\begin{align}
L &= L_{rec} + L_{sem} \\
  &= x \nonumber \\
M &= y \tag{A}
\end{align}
which is minimized jointly over all codes in the batch.
\[ z = w \]
Line breaks with spacing\\[2pt] are not equations.
\begin{figure}\begin{equation}q=r\end{equation}\caption{An equation inside a figure}\end{figure}
\begin{equation*} k = 1 \end{equation*}
\end{document}`;
  assert.deepEqual(latexEquations(source),[
    {numbers:['1'],tex:String.raw`u_\ell = a - b`,before:'yield two unit directions and their combination,',after:'',afterNext:'The total objective sums both reconstruction terms:',afterLead:'with'},
    {numbers:['2','A'],tex:String.raw`L &= L_{rec} + L_{sem} \\ &= x \\ M &= y`,before:'The total objective sums both reconstruction terms:',after:'which is minimized jointly over all codes in the batch.'},
    {numbers:[],tex:'z = w',before:'which is minimized jointly over all codes in the batch.',after:'Line breaks with spacing'},
    {numbers:[],tex:'k = 1',before:'are not equations.',after:''}]);
  // 번호 규칙을 바꾸는 문서는 번호를 추정하지 않는다(\tag만 남긴다).
  assert.deepEqual(latexEquations(String.raw`\numberwithin{equation}{section}\begin{document}\begin{align}a&=b\\c&=d\tag{B}\end{align}\end{document}`)[0].numbers,[null,'B']);
});

test('an equation followed by "where $x$ …" keeps the next plain words after the inline math and the leading word',()=>{
  const [eq]=latexEquations(String.raw`\begin{document}
gives this advantage to every token of $y^i$ in the clipped objective,
\begin{equation}L = x\end{equation}
where $\rho^i_j = \pi_\theta(y^i_j)$ is the importance ratio for token $j$. GRPO optionally adds a penalty.

\paragraph{Next.} More text follows here.
\end{document}`);
  assert.equal(eq.after,'');assert.equal(eq.afterNext,'is the importance ratio for token');assert.equal(eq.afterLead,'where');
});
